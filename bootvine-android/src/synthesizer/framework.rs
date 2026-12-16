use std::time::Duration;

use bootvine_screen::boot_model::{
    ActiveState, Activity, BootChange, FailureCause, JobResult, JournalExcerpt, JournalLine,
    LineSeverity, TransitionTime, UnitDescription, UnitFacts, UnitKind, UnitTimeouts,
};

use super::{
    AndroidBootSynthesizer, ExactSpan, MAX_TID_STEP_STACK, NodeMeta, OpenStepKind, OpenTimingStep,
    SYSTEM_SERVER_RESTART_MIN_GAP, SynthStage, UMBRELLA_TIMING_TAGS, UnitAnnotation,
    failure_description,
};
use crate::{
    android_vocabulary::{
        PHASE_100_TARGET, PHASE_200_TARGET, PHASE_500_TARGET, PHASE_550_TARGET, PHASE_600_TARGET,
        PHASE_1000_TARGET, STAGE_TWO_MILESTONES, clean_android_service_label,
        target_for_boot_phase,
    },
    boot_report::{FailureEntry, StageId, TimeConfidence, TimeSource, duration_to_ms},
};

impl AndroidBootSynthesizer {
    pub(super) fn stage_two_unit_name(&self, base_unit: &str) -> String {
        if self.system_server_restarts == 0 {
            return base_unit.to_owned();
        }
        let restart = self.system_server_restarts;
        if let Some(stem) = base_unit.strip_suffix(".service") {
            format!("{stem}-r{restart}.service")
        } else {
            format!("{base_unit}-r{restart}")
        }
    }

    fn unique_failure_unit_name(&self, base_unit: &str) -> String {
        if !self.nodes.contains_key(base_unit) {
            return base_unit.to_owned();
        }
        let stem = base_unit.strip_suffix(".service");
        let mut suffix = 2_u32;
        loop {
            let candidate = if let Some(prefix) = stem {
                format!("{prefix}-{suffix}.service")
            } else {
                format!("{base_unit}-{suffix}")
            };
            if !self.nodes.contains_key(&candidate) {
                return candidate;
            }
            suffix = suffix
                .checked_add(1)
                .expect("failure unit suffix count fits in u32");
        }
    }

    pub(super) fn is_genuine_system_server_restart(&self, at: Duration) -> bool {
        let after_highest_phase = self
            .highest_boot_phase_at
            .is_some_and(|highest_at| at > highest_at);
        let after_last_start = self.last_system_server_start_at.is_some_and(|start_at| {
            at.checked_sub(start_at)
                .is_some_and(|gap| gap >= SYSTEM_SERVER_RESTART_MIN_GAP)
        });
        after_highest_phase && after_last_start
    }

    pub(super) fn advance_boot_phase_watermark(&mut self, phase: u32, at: Duration) {
        if phase > self.current_boot_phase {
            self.current_boot_phase = phase;
            self.highest_boot_phase_at =
                Some(self.highest_boot_phase_at.map_or(at, |prev| prev.max(at)));
        } else if phase == self.current_boot_phase && phase > 100 {
            self.highest_boot_phase_at =
                Some(self.highest_boot_phase_at.map_or(at, |prev| prev.max(at)));
        }
    }

    pub(super) fn pms_parent_unit(&self) -> String {
        let timing_pms = self.stage_two_unit_name("timing-StartPackageManagerService.service");
        if self
            .nodes
            .get(&timing_pms)
            .is_some_and(|node| !node.finished)
        {
            return timing_pms;
        }
        let ssm_pms = self.stage_two_unit_name("ssm-PackageManagerService.service");
        if self.nodes.get(&ssm_pms).is_some_and(|node| !node.finished) {
            return ssm_pms;
        }
        target_for_boot_phase(self.current_boot_phase.max(100)).to_owned()
    }

    pub(super) fn handle_system_server_restart(
        &mut self,
        at: Duration,
        source: TimeSource,
        trigger_note: &str,
    ) -> Vec<BootChange> {
        self.system_server_restarts = self
            .system_server_restarts
            .checked_add(1)
            .expect("system_server restart count fits in u32");
        let restart_num = self.system_server_restarts;
        let mut changes = Vec::new();
        let mut active_tids: Vec<u32> = self.open_tid_steps.keys().copied().collect();
        active_tids.sort_unstable();
        let close_reason = format!(
            "{}: closed on system_server restart #{restart_num}",
            source.as_str()
        );
        for tid in active_tids {
            changes.extend(self.close_all_steps_on_tid(tid, at, &close_reason));
        }
        let mut open_non_targets: Vec<String> = self
            .nodes
            .iter()
            .filter(|(_, node)| !node.finished && node.facts.kind != UnitKind::Target)
            .map(|(name, _)| name.clone())
            .collect();
        open_non_targets.sort();
        for unit_name in open_non_targets {
            changes.extend(self.complete_unit_with(
                &unit_name,
                JobResult::Done,
                at,
                TimeConfidence::Inferred,
                Some(&close_reason),
            ));
        }

        let fail_unit = format!("system_server-restart-{restart_num}.service");
        let fail_label = format!("system_server (restart #{restart_num})");
        let parent = target_for_boot_phase(self.current_boot_phase.max(100));
        let reason = format!("system_server restarted mid-boot (attempt #{restart_num})");
        let log_line = format!("{}: {trigger_note}", source.as_str());
        #[expect(
            clippy::disallowed_methods,
            reason = "failure start offset clamps at zero on early timestamps"
        )]
        let started_at = at.saturating_sub(Duration::from_millis(50));
        self.telemetry_failures.push(FailureEntry {
            unit: fail_unit.clone(),
            label: fail_label.clone(),
            stage: StageId::Stage2,
            at_ms: duration_to_ms(at),
            reason: reason.clone(),
            log_line: log_line.clone(),
        });
        changes.extend(self.start_child_unit(
            &fail_unit,
            &fail_label,
            UnitAnnotation::service(failure_description(&fail_unit, &fail_label, &reason)),
            parent,
            started_at,
            NodeMeta::new(source, log_line.clone()),
        ));
        if let Some(node) = self.nodes.get_mut(&fail_unit) {
            node.failure_reason = Some(reason.clone());
        }
        changes.extend(self.complete_unit_with(
            &fail_unit,
            JobResult::Failed,
            at,
            TimeConfidence::Synthetic,
            None,
        ));
        changes.push(BootChange::ExplainFailure {
            unit: fail_unit,
            cause: FailureCause {
                reason,
                journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                    &log_line,
                    LineSeverity::Other,
                )]),
            },
        });
        self.current_boot_phase = 100;
        self.last_system_server_start_at = Some(at);
        self.highest_boot_phase_at = Some(at);
        changes
    }

    pub(super) fn ensure_stage_two(&mut self, at: Duration, source: TimeSource) -> Vec<BootChange> {
        if self.stage == SynthStage::StageOneInit {
            self.enter_stage_two(at, source)
        } else {
            Vec::new()
        }
    }

    pub(super) fn enter_stage_two(&mut self, at: Duration, source: TimeSource) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit {
            return Vec::new();
        }
        self.stage_one_end = Some(at);
        self.record_milestone("switch_root", at, source);
        let mut changes = self.emit_fallback_modules_if_needed(at);
        let mut pending_names: Vec<String> = self
            .nodes
            .iter()
            .filter(|(_, node)| !node.finished)
            .map(|(name, _)| name.clone())
            .collect();
        pending_names.sort();
        for name in pending_names {
            changes.extend(self.complete_unit_with(
                &name,
                JobResult::Done,
                at,
                TimeConfidence::Synthetic,
                Some("closed at stage 1 -> stage 2 transition"),
            ));
        }
        changes.push(BootChange::SwitchRoot { at });
        self.nodes.clear();
        self.open_tid_steps.clear();
        self.stage = SynthStage::StageTwoFramework;
        self.current_boot_phase = 100;
        self.last_system_server_start_at = Some(at);

        // Track surfaceflinger.service as Active with Progress::Untouched so
        // BootState::started_display_manager() resolves even in Basic/fallback mode
        // without affecting tally(), waiting_tree, or telemetry_nodes.
        let sf_activity = Activity {
            state: ActiveState::Active,
            active_enter: TransitionTime::At(at),
            ..Activity::default()
        };
        changes.push(BootChange::TrackUnit {
            facts: UnitFacts {
                name: "surfaceflinger.service".to_owned(),
                short_name: "surfaceflinger".to_owned(),
                kind: UnitKind::Service,
                description: UnitDescription::Text("SurfaceFlinger display compositor".to_owned()),
                after: Vec::new(),
                before: Vec::new(),
                timeouts: UnitTimeouts::default(),
            },
            activity: sf_activity,
        });
        changes.push(BootChange::UpdateActivity {
            unit: "surfaceflinger.service".to_owned(),
            activity: sf_activity,
        });
        changes.push(BootChange::SetRoot(PHASE_1000_TARGET.to_owned()));

        let mut previous_targets: Vec<String> = Vec::new();
        for (target_name, description) in STAGE_TWO_MILESTONES {
            let facts = UnitFacts {
                name: target_name.to_owned(),
                short_name: target_name.to_owned(),
                kind: UnitKind::Target,
                description: UnitDescription::Text(description.to_owned()),
                after: previous_targets.clone(),
                before: Vec::new(),
                timeouts: UnitTimeouts::default(),
            };
            previous_targets.push(target_name.to_owned());
            changes.extend(self.register_and_queue(
                facts,
                at,
                false,
                "",
                NodeMeta::new(source, "stage 2 milestone"),
            ));
        }
        changes
    }

    pub(super) fn push_tid_step(&mut self, tid: u32, step: OpenTimingStep) {
        let stack = self.open_tid_steps.entry(tid).or_default();
        while stack.len() >= MAX_TID_STEP_STACK {
            let remove_idx = stack
                .iter()
                .position(|item| {
                    self.nodes
                        .get(&item.unit_name)
                        .is_none_or(|node| node.finished)
                })
                .unwrap_or(0);
            stack.remove(remove_idx);
        }
        stack.push(step);
    }

    fn close_all_steps_on_tid(&mut self, tid: u32, at: Duration, reason: &str) -> Vec<BootChange> {
        let Some(mut stack) = self.open_tid_steps.remove(&tid) else {
            return Vec::new();
        };
        let mut changes = Vec::new();
        while let Some(open) = stack.pop() {
            changes.extend(self.complete_unit_with(
                &open.unit_name,
                JobResult::Done,
                at,
                TimeConfidence::Inferred,
                Some(reason),
            ));
        }
        changes
    }

    fn close_top_service_manager_on_tid(
        &mut self,
        tid: u32,
        at: Duration,
        reason: &str,
    ) -> Vec<BootChange> {
        let unit_to_close = self.open_tid_steps.get_mut(&tid).and_then(|stack| {
            let pos = stack
                .iter()
                .rposition(|step| step.kind == OpenStepKind::ServiceManager)?;
            Some(stack.remove(pos).unit_name)
        });
        let Some(unit_name) = unit_to_close else {
            return Vec::new();
        };
        self.complete_unit_with(
            &unit_name,
            JobResult::Done,
            at,
            TimeConfidence::Inferred,
            Some(reason),
        )
    }

    fn infer_close_top_step_on_tid(
        &mut self,
        tid: u32,
        at: Duration,
        reason: &str,
    ) -> Vec<BootChange> {
        let mut units_to_close = Vec::new();
        if let Some(stack) = self.open_tid_steps.get_mut(&tid) {
            if let Some(last) = stack.last() {
                if last.kind == OpenStepKind::ServiceManager {
                    if let Some(ssm_step) = stack.pop() {
                        units_to_close.push(ssm_step.unit_name);
                    }
                    if let Some(under) = stack.last()
                        && under.kind == OpenStepKind::Timing
                    {
                        units_to_close.push(under.unit_name.clone());
                    }
                } else {
                    units_to_close.push(last.unit_name.clone());
                }
            }
            if stack.is_empty() {
                self.open_tid_steps.remove(&tid);
            }
        }
        let mut changes = Vec::new();
        for unit_name in units_to_close {
            changes.extend(self.complete_unit_with(
                &unit_name,
                JobResult::Done,
                at,
                TimeConfidence::Inferred,
                Some(reason),
            ));
        }
        changes
    }

    fn pop_matching_tid_step(&mut self, tid: u32, unit: &str, at: Duration) -> Vec<BootChange> {
        let mut inner_to_close = Vec::new();
        if let Some(stack) = self.open_tid_steps.get_mut(&tid)
            && let Some(pos) = stack.iter().rposition(|step| step.unit_name == unit)
        {
            while stack.len() > pos + 1 {
                if let Some(inner) = stack.pop() {
                    inner_to_close.push(inner.unit_name);
                }
            }
            let _ = stack.pop();
            if stack.is_empty() {
                self.open_tid_steps.remove(&tid);
            }
        }
        let mut changes = Vec::new();
        for inner_unit in inner_to_close {
            changes.extend(self.complete_unit_with(
                &inner_unit,
                JobResult::Done,
                at,
                TimeConfidence::Inferred,
                Some("logcat: closed by outer timing step completion"),
            ));
        }
        changes
    }

    pub(super) fn complete_milestones_through(
        &mut self,
        reached_target: &str,
        at: Duration,
    ) -> Vec<BootChange> {
        let mut changes = Vec::new();
        for (target_name, _) in STAGE_TWO_MILESTONES {
            changes.extend(self.complete_target(target_name, at));
            if target_name == reached_target {
                break;
            }
        }
        changes
    }

    pub(super) fn handle_boot_phase(&mut self, phase: u32, at: Duration) -> Vec<BootChange> {
        let mut changes = if self.stage == SynthStage::StageTwoFramework
            && self.current_boot_phase > 100
            && phase <= 100
        {
            if !self.is_genuine_system_server_restart(at) {
                return Vec::new();
            }
            self.handle_system_server_restart(
                at,
                TimeSource::Logcat,
                &format!("BootPhase regressed to {phase}"),
            )
        } else {
            self.ensure_stage_two(at, TimeSource::Logcat)
        };
        let mut active_tids: Vec<u32> = self.open_tid_steps.keys().copied().collect();
        active_tids.sort_unstable();
        let close_reason = format!("logcat: closed at BootPhase {phase} transition");
        for tid in active_tids {
            changes.extend(self.close_all_steps_on_tid(tid, at, &close_reason));
        }
        self.advance_boot_phase_watermark(phase, at);
        match phase {
            200..=479 => {
                changes.extend(self.complete_milestones_through(PHASE_100_TARGET, at));
            }
            480..=549 => {
                changes.extend(self.complete_milestones_through(PHASE_200_TARGET, at));
            }
            550..=599 => {
                self.record_milestone("ams_ready", at, TimeSource::Logcat);
                changes.extend(self.complete_milestones_through(PHASE_500_TARGET, at));
            }
            600..=999 => {
                changes.extend(self.complete_milestones_through(PHASE_550_TARGET, at));
            }
            1000.. => {
                changes.extend(self.complete_milestones_through(PHASE_600_TARGET, at));
            }
            _ => {}
        }
        changes
    }

    pub(super) fn handle_system_service_starting(
        &mut self,
        class_name: &str,
        tid: u32,
        at: Duration,
    ) -> Vec<BootChange> {
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        changes.extend(self.close_top_service_manager_on_tid(
            tid,
            at,
            "logcat: closed by next service on same thread",
        ));
        let label = clean_android_service_label(class_name);
        let unit = self.stage_two_unit_name(&format!("ssm-{label}.service"));
        let parent = target_for_boot_phase(self.current_boot_phase.max(100));
        changes.extend(self.start_child_unit(
            &unit,
            &label,
            UnitAnnotation::service("Android system service lifecycle"),
            parent,
            at,
            NodeMeta::new(
                TimeSource::Logcat,
                format!("logcat: SystemServiceManager starting {class_name}"),
            ),
        ));
        self.push_tid_step(
            tid,
            OpenTimingStep {
                unit_name: unit,
                kind: OpenStepKind::ServiceManager,
            },
        );
        changes
    }

    pub(super) fn handle_system_timing_begin(
        &mut self,
        tag: &str,
        tid: u32,
        at: Duration,
    ) -> Vec<BootChange> {
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        if tag.starts_with("OnBootPhase_") {
            return changes;
        }
        changes.extend(self.infer_close_top_step_on_tid(
            tid,
            at,
            "logcat: closed by next timing step on same thread",
        ));
        if UMBRELLA_TIMING_TAGS.contains(&tag) {
            return changes;
        }
        let label = clean_android_service_label(tag);
        let unit = self.stage_two_unit_name(&format!("timing-{tag}.service"));
        let parent = target_for_boot_phase(self.current_boot_phase.max(100));
        changes.extend(self.start_child_unit(
            &unit,
            &label,
            UnitAnnotation::scope("SystemServer timed startup step"),
            parent,
            at,
            NodeMeta::new(
                TimeSource::Logcat,
                format!("logcat: SystemServerTiming {tag}"),
            ),
        ));
        self.push_tid_step(
            tid,
            OpenTimingStep {
                unit_name: unit,
                kind: OpenStepKind::Timing,
            },
        );
        changes
    }

    fn upgrade_finished_timing_node(&mut self, unit: &str, span: ExactSpan) {
        if let Some(node_mut) = self.nodes.get_mut(unit) {
            if !matches!(
                node_mut.finished_confidence,
                Some(TimeConfidence::Inferred | TimeConfidence::Synthetic)
            ) {
                return;
            }
            node_mut.finished_confidence = Some(TimeConfidence::Exact);
            node_mut.evidence.clone_from(&span.evidence);
        }
        self.update_telemetry_node_exact(unit, span, false);
    }

    pub(super) fn handle_system_timing_complete(
        &mut self,
        tag: &str,
        took: Duration,
        tid: u32,
        at: Duration,
    ) -> Vec<BootChange> {
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        if UMBRELLA_TIMING_TAGS.contains(&tag) || tag.starts_with("OnBootPhase_") {
            return changes;
        }
        let unit = self.stage_two_unit_name(&format!("timing-{tag}.service"));
        changes.extend(self.pop_matching_tid_step(tid, &unit, at));
        let duration_ms = duration_to_ms(took);
        let finished_ms = duration_to_ms(at);
        #[expect(
            clippy::disallowed_methods,
            reason = "duration exceeding monotonic uptime clamps start to boot origin"
        )]
        let started_ms = finished_ms.saturating_sub(duration_ms);
        let exact_evidence = format!("logcat: SystemServerTiming {tag} took {duration_ms}ms");
        let span = ExactSpan {
            started_ms,
            finished_ms,
            duration_ms,
            source: TimeSource::Logcat,
            evidence: exact_evidence.clone(),
        };
        if let Some(node) = self.nodes.get(&unit) {
            if node.finished {
                self.upgrade_finished_timing_node(&unit, span);
                return changes;
            }
            changes.extend(self.complete_unit_with(
                &unit,
                JobResult::Done,
                at,
                TimeConfidence::Exact,
                Some(&exact_evidence),
            ));
            self.update_telemetry_node_exact(&unit, span, true);
            return changes;
        }
        if self.update_telemetry_node_exact(&unit, span, false) {
            return changes;
        }
        if took >= Duration::from_millis(100) {
            #[expect(
                clippy::disallowed_methods,
                reason = "a reported timing span longer than monotonic uptime clamps to boot origin"
            )]
            let started_at = at.saturating_sub(took);
            let label = clean_android_service_label(tag);
            let parent = target_for_boot_phase(self.current_boot_phase.max(100));
            changes.extend(self.record_instant_unit(
                &unit,
                &label,
                UnitAnnotation::scope("SystemServer timed startup step"),
                parent,
                started_at,
                at,
                NodeMeta::new(TimeSource::Logcat, exact_evidence.clone()),
                TimeConfidence::Exact,
            ));
            self.update_telemetry_node_exact(
                &unit,
                ExactSpan {
                    started_ms,
                    finished_ms,
                    duration_ms,
                    source: TimeSource::Logcat,
                    evidence: exact_evidence,
                },
                true,
            );
        }
        changes
    }

    pub(super) fn handle_system_failure(
        &mut self,
        raw_unit: &str,
        reason: &str,
        log_line: &str,
        at: Duration,
    ) -> Vec<BootChange> {
        let label = clean_android_service_label(raw_unit);
        if self.is_ignored_failure(&label) || self.is_ignored_failure(raw_unit) {
            return Vec::new();
        }
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        let base_unit = self.stage_two_unit_name(&format!("fail-{label}.service"));
        let unit = self.unique_failure_unit_name(&base_unit);
        let parent = target_for_boot_phase(self.current_boot_phase.max(100));
        #[expect(
            clippy::disallowed_methods,
            reason = "failure start offset clamps at zero on early timestamps"
        )]
        let started_at = at.saturating_sub(Duration::from_millis(50));
        self.telemetry_failures.push(FailureEntry {
            unit: unit.clone(),
            label: label.clone(),
            stage: self.current_stage_id(),
            at_ms: duration_to_ms(at),
            reason: reason.to_owned(),
            log_line: log_line.to_owned(),
        });
        changes.extend(self.start_child_unit(
            &unit,
            &label,
            UnitAnnotation::service(failure_description(&unit, &label, reason)),
            parent,
            started_at,
            NodeMeta::new(TimeSource::Logcat, log_line.to_owned()),
        ));
        if let Some(node) = self.nodes.get_mut(&unit) {
            node.failure_reason = Some(reason.to_owned());
        }
        changes.extend(self.complete_unit_with(
            &unit,
            JobResult::Failed,
            at,
            TimeConfidence::Synthetic,
            None,
        ));
        let trimmed_log = log_line.trim();
        let journal_excerpt = if trimmed_log.is_empty() {
            JournalExcerpt::Lines(Vec::new())
        } else {
            JournalExcerpt::Lines(vec![JournalLine::classified(
                trimmed_log,
                LineSeverity::Other,
            )])
        };
        changes.push(BootChange::ExplainFailure {
            unit,
            cause: FailureCause {
                reason: reason.to_owned(),
                journal_excerpt,
            },
        });
        changes
    }
}
