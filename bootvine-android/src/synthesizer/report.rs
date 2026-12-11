use std::time::Duration;

use bootvine_screen::boot_model::{
    UnitKind,
    boot_origin::{BootOrigin, OriginDetail},
};

use super::AndroidBootSynthesizer;
use crate::boot_report::{
    CaptureMode, NodeEntry, Snapshot, StageId, TimeConfidence, duration_to_ms, select_slow_tasks,
};

impl AndroidBootSynthesizer {
    fn fallback_total_ms(&self) -> u64 {
        let mut max_ms = self
            .stage_one_end
            .map_or(0, duration_to_ms)
            .max(self.last_event_at.map_or(0, duration_to_ms));
        for node in &self.telemetry_nodes {
            max_ms = max_ms.max(node.finished_ms).max(node.started_ms);
        }
        for ms in &self.telemetry_milestones {
            max_ms = max_ms.max(ms.at_ms);
        }
        for fail in &self.telemetry_failures {
            max_ms = max_ms.max(fail.at_ms);
        }
        for node in self.nodes.values() {
            if !node.finished
                && node.facts.kind != UnitKind::Target
                && let Some(started) = node.started_at
            {
                max_ms = max_ms.max(duration_to_ms(started));
            }
        }
        max_ms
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
        let stage1_ms = self.stage_one_end.map_or(total_ms, duration_to_ms);
        #[expect(
            clippy::disallowed_methods,
            reason = "stage2 duration clamps to zero if stage1 end exceeds total"
        )]
        let stage2_ms = total_ms.saturating_sub(stage1_ms);

        let mut nodes = self.telemetry_nodes.clone();
        self.push_open_report_nodes(total_ms, &mut nodes);
        nodes.sort_by(|left, right| {
            left.started_ms
                .cmp(&right.started_ms)
                .then_with(|| left.finished_ms.cmp(&right.finished_ms))
                .then_with(|| left.unit.cmp(&right.unit))
        });

        let mut milestones = self.telemetry_milestones.clone();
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
