use std::time::Duration;

use bootvine_screen::boot_model::{
    UnitKind,
    boot_origin::{BootOrigin, OriginDetail},
};

use super::AndroidBootSynthesizer;
use crate::boot_report::{
    CaptureMode, NodeEntry, Snapshot, StageId, TimeConfidence, duration_to_ms, select_slow_tasks,
};

/// Upper bound for plausible boot-window uptime (matches the AOSP uptime cap).
const SANE_BOOT_UPTIME_MAX_MS: u64 = 300_000;

/// Milestones recorded while still in Stage 1 (init).
const STAGE_ONE_MILESTONE_IDS: [&str; 2] = ["post_fs_data", "zygote_preload"];

/// Clamps timestamps that leaked past the resolved boot end (uncalibrated clock jumps)
/// into `[0, total_ms]`; clamped spans are no longer trustworthy for slow-task ranking.
fn clamp_nodes_to_total(nodes: &mut [NodeEntry], total_ms: u64) {
    let mut any_clamped = false;
    for node in nodes.iter_mut() {
        if node.started_ms <= total_ms && node.finished_ms <= total_ms {
            continue;
        }
        any_clamped = true;
        node.started_ms = node.started_ms.min(total_ms);
        node.finished_ms = node.finished_ms.min(total_ms).max(node.started_ms);
        node.duration_ms = node
            .finished_ms
            .checked_sub(node.started_ms)
            .expect("finished_ms >= started_ms");
        node.confidence = TimeConfidence::Synthetic;
        node.evidence.push_str(" [clamped to boot window]");
    }
    if any_clamped {
        nodes.sort_by(|left, right| {
            left.started_ms
                .cmp(&right.started_ms)
                .then_with(|| left.finished_ms.cmp(&right.finished_ms))
                .then_with(|| left.unit.cmp(&right.unit))
        });
    }
}

impl AndroidBootSynthesizer {
    fn fallback_total_ms(&self) -> u64 {
        // Anomalous epoch-scale timestamps (uncalibrated clock jumps) must not poison
        // `total_ms` when plausible boot-window timestamps exist.
        let mut max_sane: Option<u64> = None;
        let mut max_any = 0_u64;
        let mut consider = |ms: u64| {
            max_any = max_any.max(ms);
            if ms <= SANE_BOOT_UPTIME_MAX_MS {
                max_sane = Some(max_sane.map_or(ms, |cur| cur.max(ms)));
            }
        };
        if let Some(end) = self.stage_one_end {
            consider(duration_to_ms(end));
        }
        if let Some(at) = self.last_event_at {
            consider(duration_to_ms(at));
        }
        for node in &self.telemetry_nodes {
            consider(node.finished_ms);
            consider(node.started_ms);
        }
        for ms in &self.telemetry_milestones {
            consider(ms.at_ms);
        }
        for fail in &self.telemetry_failures {
            consider(fail.at_ms);
        }
        for node in self.nodes.values() {
            if !node.finished
                && node.facts.kind != UnitKind::Target
                && let Some(started) = node.started_at
            {
                consider(duration_to_ms(started));
            }
        }
        max_sane.unwrap_or(max_any)
    }

    fn push_open_report_nodes(&self, total_ms: u64, nodes: &mut Vec<NodeEntry>) {
        let current_stage = self.current_stage_id();
        for node in self.nodes.values() {
            if node.finished || node.facts.kind == UnitKind::Target {
                continue;
            }
            let started_ms = node.started_at.map_or(total_ms, duration_to_ms);
            let finished_ms = total_ms.max(started_ms);
            let duration_ms = finished_ms
                .checked_sub(started_ms)
                .expect("finished_ms >= started_ms");
            nodes.push(NodeEntry {
                unit: node.facts.name.clone(),
                label: node.facts.short_name.clone(),
                stage: current_stage,
                parent: node.parent.clone(),
                is_root_module: node.is_root_module,
                failed: node.failure_reason.is_some(),
                started_ms,
                finished_ms,
                duration_ms,
                source: node.source,
                confidence: TimeConfidence::Inferred,
                failure_reason: node.failure_reason.clone(),
                evidence: node.evidence.clone(),
            });
        }
    }

    fn resolve_stage_durations(&self, total_ms: u64, nodes: &[NodeEntry]) -> (u64, u64, bool) {
        let raw_stage1_ms = self.stage_one_end.map_or(total_ms, duration_to_ms);
        let (stage1_ms, clamped) = if raw_stage1_ms <= total_ms {
            (raw_stage1_ms, false)
        } else {
            let node_fallback = nodes
                .iter()
                .filter(|node| node.stage == StageId::Stage1 && node.finished_ms <= total_ms)
                .map(|node| node.finished_ms);
            let milestone_fallback = self
                .telemetry_milestones
                .iter()
                .filter(|ms| STAGE_ONE_MILESTONE_IDS.contains(&ms.id) && ms.at_ms <= total_ms)
                .map(|ms| ms.at_ms);
            let fallback = node_fallback
                .chain(milestone_fallback)
                .max()
                .unwrap_or(total_ms);
            (fallback, true)
        };
        let stage2_ms = total_ms
            .checked_sub(stage1_ms)
            .expect("stage1_ms is bounded by total_ms");
        (stage1_ms, stage2_ms, clamped)
    }

    #[must_use]
    pub fn build_report(
        &self,
        origin: &BootOrigin,
        capture_mode: CaptureMode,
        boot_id: String,
        min_slow_duration: Duration,
    ) -> Snapshot {
        let total_dur = self
            .boot_end
            .unwrap_or_else(|| Duration::from_millis(self.fallback_total_ms()));
        let total_ms = duration_to_ms(total_dur);
        let mut nodes = self.telemetry_nodes.clone();
        self.push_open_report_nodes(total_ms, &mut nodes);
        nodes.sort_by(|left, right| {
            left.started_ms
                .cmp(&right.started_ms)
                .then_with(|| left.finished_ms.cmp(&right.finished_ms))
                .then_with(|| left.unit.cmp(&right.unit))
        });

        let (stage1_ms, stage2_ms, stage1_clamped) = self.resolve_stage_durations(total_ms, &nodes);
        clamp_nodes_to_total(&mut nodes, total_ms);

        let mut milestones = self.telemetry_milestones.clone();
        if stage1_clamped
            && let Some(switch_root) = milestones.iter_mut().find(|ms| ms.id == "switch_root")
        {
            switch_root.at_ms = stage1_ms;
        }
        for ms in &mut milestones {
            ms.at_ms = ms.at_ms.min(total_ms);
        }
        milestones.sort_by(|left, right| {
            left.at_ms
                .cmp(&right.at_ms)
                .then_with(|| left.id.cmp(right.id))
        });
        let first_failure = self
            .telemetry_failures
            .iter()
            .min_by_key(|fail| fail.at_ms)
            .cloned();

        let stage1_units = nodes.iter().filter(|n| n.stage == StageId::Stage1).count();
        let stage2_units = nodes.iter().filter(|n| n.stage == StageId::Stage2).count();
        let slow_tasks = select_slow_tasks(&nodes, duration_to_ms(min_slow_duration), 8);

        Snapshot {
            schema_version: 1,
            boot_id,
            capture_mode,
            host: origin.host.clone(),
            system: match &origin.system {
                OriginDetail::Known(sys) => sys.clone(),
                OriginDetail::Unknown => "Android".to_owned(),
            },
            kernel: origin.kernel.clone(),
            total_ms,
            stage1_ms,
            stage2_ms,
            stage1_units,
            stage2_units,
            milestones,
            first_failure,
            failure_count: self.telemetry_failures.len(),
            slow_tasks,
            nodes,
        }
    }
}
