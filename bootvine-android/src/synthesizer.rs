use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use bootvine_screen::boot_model::{
    ActiveState, Activity, BootChange, FailureCause, JobKind, JobResult, TransitionTime,
    UnitDescription, UnitFacts, UnitKind, UnitTimeouts,
    boot_origin::{BootOrigin, OriginDetail},
};

use crate::{
    android_vocabulary::{
        EARLY_MOUNT_TARGET, KSU_MODULES_TARGET, NATIVE_CORE_TARGET, PHASE_100_TARGET,
        PHASE_200_TARGET, PHASE_500_TARGET, PHASE_550_TARGET, PHASE_600_TARGET, PHASE_1000_TARGET,
        POST_FS_DATA_TARGET, STAGE_ONE_MILESTONES, STAGE_TWO_MILESTONES,
        clean_android_service_label, target_for_boot_phase,
    },
    boot_events::{AndroidEvent, ProbeSource, VendorMilestone},
    boot_report::{
        CaptureMode, FailureEntry, MilestoneEntry, NodeEntry, Snapshot, StageId, TimeConfidence,
        TimeSource, duration_to_ms, select_slow_tasks,
    },
};

const NOTABLE_NATIVE_DAEMONS: [&str; 24] = [
    "ueventd",
    "apexd-bootstrap",
    "vendor.modprobe",
    "vold",
    "servicemanager",
    "hwservicemanager",
    "vndservicemanager",
    "keystore2",
    "vendor.keymint-default",
    "vendor.keymint-qti",
    "vendor.samsung.hardware.keymint-service",
    "vendor.qseecomd",
    "apexd",
    "artd",
    "odsign",
    "surfaceflinger",
    "zygote",
    "vendor.qti.hardware.display.composer",
    "vendor.hwcomposer-2-3",
    "vendor.hwcomposer-3",
    "vendor.composer-3",
    "vendor.mediatek.hardware.pq-aidl-default",
    "ged_srv",
    "bootanim",
];

const UMBRELLA_TIMING_TAGS: [&str; 8] = [
    "InitBeforeStartServices",
    "StartServices",
    "startBootstrapServices",
    "startCoreServices",
    "startOtherServices",
    "PhaseActivityManagerReady",
    "PhaseThirdPartyAppsCanStart",
    "TotalBootTime",
];

#[derive(Clone, Debug)]
pub struct SynthesizerOptions {
    pub show_root_modules: bool,
    pub extra_daemons: HashSet<String>,
    pub ignored_failures: HashSet<String>,
}

impl Default for SynthesizerOptions {
    fn default() -> Self {
        Self {
            show_root_modules: true,
            extra_daemons: HashSet::new(),
            ignored_failures: ["wifisar", "catSuspendMode", "dump_mem_info"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SynthStage {
    StageOneInit,
    StageTwoFramework,
    Completed,
}

#[derive(Clone, Debug)]
struct NodeMeta {
    source: TimeSource,
    is_root_module: bool,
    evidence: String,
}

impl NodeMeta {
    fn new(source: TimeSource, evidence: impl Into<String>) -> Self {
        Self {
            source,
            is_root_module: false,
            evidence: evidence.into(),
        }
    }

    fn root_module(source: TimeSource, evidence: impl Into<String>) -> Self {
        Self {
            source,
            is_root_module: true,
            evidence: evidence.into(),
        }
    }
}

const MAX_TID_STEP_STACK: usize = 32;
const SYSTEM_SERVER_RESTART_MIN_GAP: Duration = Duration::from_millis(500);

#[derive(Clone, Debug)]
struct TrackedNode {
    facts: UnitFacts,
    after_set: HashSet<String>,
    job_id: Option<u32>,
    started_at: Option<Duration>,
    finished: bool,
    finished_confidence: Option<TimeConfidence>,
    parent: String,
    is_root_module: bool,
    source: TimeSource,
    evidence: String,
    failure_reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OpenStepKind {
    ServiceManager,
    Timing,
}

#[derive(Clone, Debug)]
struct OpenTimingStep {
    unit_name: String,
    kind: OpenStepKind,
}

struct ExactSpan {
    started_ms: u64,
    finished_ms: u64,
    duration_ms: u64,
    source: TimeSource,
    evidence: String,
}

struct NativeExitFailure<'a> {
    unit: String,
    name: &'a str,
    parent: &'a str,
    started_at: Duration,
    took: Option<Duration>,
    at: Duration,
    reason: String,
    log_line: String,
}

pub struct AndroidBootSynthesizer {
    stage: SynthStage,
    options: SynthesizerOptions,
    next_job_id: u32,
    nodes: HashMap<String, TrackedNode>,
    current_boot_phase: u32,
    system_server_restarts: u32,
    last_system_server_start_at: Option<Duration>,
    highest_boot_phase_at: Option<Duration>,
    ksud_invocation_count: u32,
    modules_emitted: bool,
    discovered_modules: Vec<(String, String)>,
    open_tid_steps: HashMap<u32, Vec<OpenTimingStep>>,
    seen_boottime_services: HashSet<String>,
    telemetry_nodes: Vec<NodeEntry>,
    telemetry_milestones: Vec<MilestoneEntry>,
    telemetry_failures: Vec<FailureEntry>,
    stage_one_end: Option<Duration>,
    boot_end: Option<Duration>,
    last_event_at: Option<Duration>,
}

impl Default for AndroidBootSynthesizer {
    fn default() -> Self {
        Self::new()
    }
}

impl AndroidBootSynthesizer {
    #[must_use]
    pub fn new() -> Self {
        Self::with_options(SynthesizerOptions::default())
    }

    #[must_use]
    pub fn with_options(options: SynthesizerOptions) -> Self {
        Self {
            stage: SynthStage::StageOneInit,
            options,
            next_job_id: 1,
            nodes: HashMap::new(),
            current_boot_phase: 0,
            system_server_restarts: 0,
            last_system_server_start_at: None,
            highest_boot_phase_at: None,
            ksud_invocation_count: 0,
            modules_emitted: false,
            discovered_modules: Vec::new(),
            open_tid_steps: HashMap::new(),
            seen_boottime_services: HashSet::new(),
            telemetry_nodes: Vec::new(),
            telemetry_milestones: Vec::new(),
            telemetry_failures: Vec::new(),
            stage_one_end: None,
            boot_end: None,
            last_event_at: None,
        }
    }

    #[must_use]
    pub fn is_stage_one(&self) -> bool {
        self.stage == SynthStage::StageOneInit
    }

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

    fn current_stage_id(&self) -> StageId {
        match self.stage {
            SynthStage::StageOneInit => StageId::Stage1,
            SynthStage::StageTwoFramework | SynthStage::Completed => StageId::Stage2,
        }
    }

    fn record_milestone(&mut self, id: &'static str, at: Duration, source: TimeSource) {
        if !self.telemetry_milestones.iter().any(|ms| ms.id == id) {
            self.telemetry_milestones.push(MilestoneEntry {
                id,
                at_ms: duration_to_ms(at),
                source,
            });
        }
    }

    pub fn opening_changes(&mut self) -> Vec<BootChange> {
        let mut changes = vec![
            BootChange::SetOrigin(Duration::ZERO),
            BootChange::SetRoot(NATIVE_CORE_TARGET.to_owned()),
        ];
        let mut previous_targets: Vec<String> = Vec::new();
        for (target_name, description) in STAGE_ONE_MILESTONES {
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
                Duration::ZERO,
                false,
                "",
                NodeMeta::new(TimeSource::Fallback, "stage 1 milestone"),
            ));
        }
        changes
    }

    pub fn ingest(&mut self, event: AndroidEvent) -> Vec<BootChange> {
        if self.stage == SynthStage::Completed {
            return Vec::new();
        }
        if let Some(ts) = event.timestamp() {
            self.last_event_at = Some(self.last_event_at.map_or(ts, |prev| prev.max(ts)));
        }
        match event {
            AndroidEvent::ModuleDiscovered { id, name } => {
                if self.options.show_root_modules {
                    self.discovered_modules.push((id, name));
                }
                Vec::new()
            }
            AndroidEvent::KernelSuReady { at, version } => {
                if self.stage != SynthStage::StageOneInit {
                    return Vec::new();
                }
                self.record_instant_service(
                    "kernelsu-init.service",
                    &format!("KernelSU ({version})"),
                    EARLY_MOUNT_TARGET,
                    Duration::ZERO,
                    at,
                    NodeMeta::new(
                        TimeSource::Kmsg,
                        format!("kmsg: KernelSU driver ({version})"),
                    ),
                    TimeConfidence::Synthetic,
                )
            }
            AndroidEvent::InitStage { at, stage, source } => {
                if self.stage != SynthStage::StageOneInit {
                    return Vec::new();
                }
                let unit = format!("init-{stage}-stage.service");
                let label = format!("init {stage} stage");
                let src_tag = source.as_str();
                self.record_instant_service(
                    &unit,
                    &label,
                    EARLY_MOUNT_TARGET,
                    at,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: init {stage} stage marker")),
                    TimeConfidence::Synthetic,
                )
            }
            AndroidEvent::InitAction { at, action } => self.handle_init_action(&action, at),
            AndroidEvent::NativeServiceStarting { at, name } => {
                self.handle_native_starting(&name, at)
            }
            AndroidEvent::NativeServiceStarted { at, name, .. } => {
                self.handle_native_started(&name, at)
            }
            AndroidEvent::NativeServiceExited {
                at,
                name,
                status,
                signal,
                oneshot,
                took,
                ..
            } => self.handle_native_exited(&name, status, signal, oneshot, took, at),
            AndroidEvent::KsudExec { at, .. } => self.handle_ksud_exec(at),
            AndroidEvent::BoottimeProperty {
                service,
                started_at,
            } => self.handle_boottime_property(&service, started_at),
            AndroidEvent::PhoenixStage { at, stage, .. } => self.handle_phoenix_stage(&stage, at),
            AndroidEvent::VendorProbe {
                at,
                milestone,
                source,
            } => self.handle_vendor_milestone(milestone, at, probe_to_time_source(source)),
            AndroidEvent::BootPhase { at, phase } => self.handle_boot_phase(phase, at),
            AndroidEvent::SystemServiceStarting {
                at,
                class_name,
                tid,
            } => self.handle_system_service_starting(&class_name, tid, at),
            AndroidEvent::SystemTimingBegin { at, tag, tid } => {
                self.handle_system_timing_begin(&tag, tid, at)
            }
            AndroidEvent::SystemTimingComplete { at, tag, took, tid } => {
                self.handle_system_timing_complete(&tag, took, tid, at)
            }
            AndroidEvent::SystemFailure {
                at,
                unit,
                reason,
                log_line,
            } => self.handle_system_failure(&unit, &reason, &log_line, at),
            AndroidEvent::BootCompleted { at, source } => self.finish_boot_with_source(at, source),
        }
    }

    pub fn advance_basic_stage_two(&mut self, at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit {
            return Vec::new();
        }
        let mut changes = self.enter_stage_two(at, TimeSource::Fallback);
        changes.extend(self.complete_milestones_through(PHASE_200_TARGET, at));
        changes.extend(self.start_child_unit(
            "basic-framework-services.service",
            "Android Framework & Launcher",
            UnitKind::Service,
            PHASE_600_TARGET,
            at,
            NodeMeta::new(
                TimeSource::Fallback,
                "fallback: Basic Edition framework phase",
            ),
        ));
        changes
    }

    fn is_notable_daemon(&self, name: &str) -> bool {
        NOTABLE_NATIVE_DAEMONS.contains(&name) || self.options.extra_daemons.contains(name)
    }

    fn is_ignored_failure(&self, name: &str) -> bool {
        self.options.ignored_failures.contains(name)
    }

    fn allocate_job_id(&mut self) -> u32 {
        let id = self.next_job_id;
        self.next_job_id = self
            .next_job_id
            .checked_add(1)
            .expect("boot job count fits in u32");
        id
    }

    fn register_and_queue(
        &mut self,
        facts: UnitFacts,
        at: Duration,
        activating: bool,
        parent_waiter: &str,
        meta: NodeMeta,
    ) -> Vec<BootChange> {
        let name = facts.name.clone();
        let job_id = self.allocate_job_id();
        let activity = if activating {
            Activity {
                state: ActiveState::Activating,
                inactive_exit: TransitionTime::At(at),
                ..Activity::default()
            }
        } else {
            Activity::default()
        };
        let after_set = facts.after.iter().cloned().collect();
        self.nodes.insert(
            name.clone(),
            TrackedNode {
                facts: facts.clone(),
                after_set,
                job_id: Some(job_id),
                started_at: activating.then_some(at),
                finished: false,
                finished_confidence: None,
                parent: parent_waiter.to_owned(),
                is_root_module: meta.is_root_module,
                source: meta.source,
                evidence: meta.evidence,
                failure_reason: None,
            },
        );
        vec![
            BootChange::TrackUnit { facts, activity },
            BootChange::QueueJob {
                id: job_id,
                unit: name,
                kind: JobKind::BringsUp,
                at,
            },
        ]
    }

    fn attach_dependency(&mut self, waiter: &str, dependency: &str) -> Option<BootChange> {
        let node = self.nodes.get_mut(waiter)?;
        if node.after_set.insert(dependency.to_owned()) {
            node.facts.after.push(dependency.to_owned());
            return Some(BootChange::TrackUnit {
                facts: node.facts.clone(),
                activity: Activity::default(),
            });
        }
        None
    }

    fn start_child_unit(
        &mut self,
        unit: &str,
        short_label: &str,
        kind: UnitKind,
        parent_waiter: &str,
        at: Duration,
        meta: NodeMeta,
    ) -> Vec<BootChange> {
        if let Some(existing) = self.nodes.get_mut(unit) {
            if existing.finished || existing.started_at.is_some() {
                return Vec::new();
            }
            existing.started_at = Some(at);
            existing.source = meta.source;
            existing.is_root_module = meta.is_root_module;
            existing.evidence = meta.evidence;
            return vec![BootChange::UpdateActivity {
                unit: unit.to_owned(),
                activity: Activity {
                    state: ActiveState::Activating,
                    inactive_exit: TransitionTime::At(at),
                    ..Activity::default()
                },
            }];
        }
        let facts = UnitFacts {
            name: unit.to_owned(),
            short_name: short_label.to_owned(),
            kind,
            description: if kind == UnitKind::Mount {
                UnitDescription::Text(short_label.to_owned())
            } else {
                UnitDescription::Missing
            },
            after: Vec::new(),
            before: Vec::new(),
            timeouts: UnitTimeouts::default(),
        };
        let mut changes = self.register_and_queue(facts, at, true, parent_waiter, meta);
        if let Some(parent_update) = self.attach_dependency(parent_waiter, unit) {
            changes.push(parent_update);
        }
        changes
    }

    fn complete_unit_with(
        &mut self,
        unit: &str,
        result: JobResult,
        at: Duration,
        confidence: TimeConfidence,
        close_evidence: Option<&str>,
    ) -> Vec<BootChange> {
        let current_stage = self.current_stage_id();
        let Some(node) = self.nodes.get_mut(unit) else {
            return Vec::new();
        };
        if node.finished {
            return Vec::new();
        }
        node.finished = true;
        node.finished_confidence = Some(confidence);
        let Some(job_id) = node.job_id.take() else {
            return Vec::new();
        };
        let end_time = node
            .started_at
            .map_or(at, |started| if at < started { started } else { at });
        if node.facts.kind != UnitKind::Target {
            let started_ms = duration_to_ms(node.started_at.unwrap_or(end_time));
            let finished_ms = duration_to_ms(end_time);
            #[expect(
                clippy::disallowed_methods,
                reason = "duration clamps to zero when finish precedes start"
            )]
            let duration_ms = finished_ms.saturating_sub(started_ms);
            let evidence = close_evidence
                .filter(|s| !s.is_empty())
                .map_or_else(|| node.evidence.clone(), str::to_owned);
            self.telemetry_nodes.push(NodeEntry {
                unit: node.facts.name.clone(),
                label: node.facts.short_name.clone(),
                stage: current_stage,
                parent: node.parent.clone(),
                is_root_module: node.is_root_module,
                failed: result != JobResult::Done,
                started_ms,
                finished_ms,
                duration_ms,
                source: node.source,
                confidence,
                failure_reason: node.failure_reason.clone(),
                evidence,
            });
        }
        let state = if result == JobResult::Done {
            ActiveState::Active
        } else {
            ActiveState::Failed
        };
        vec![
            BootChange::UpdateActivity {
                unit: unit.to_owned(),
                activity: Activity {
                    state,
                    active_enter: if result == JobResult::Done {
                        TransitionTime::At(end_time)
                    } else {
                        TransitionTime::Unreported
                    },
                    ..Activity::default()
                },
            },
            BootChange::FinishJob {
                id: job_id,
                result,
                at: end_time,
            },
        ]
    }

    fn complete_target(&mut self, unit: &str, at: Duration) -> Vec<BootChange> {
        self.complete_unit_with(unit, JobResult::Done, at, TimeConfidence::Synthetic, None)
    }

    fn complete_exact(&mut self, unit: &str, at: Duration) -> Vec<BootChange> {
        self.complete_unit_with(unit, JobResult::Done, at, TimeConfidence::Exact, None)
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "records both start and completion telemetry for a bounded span"
    )]
    fn record_instant_service(
        &mut self,
        unit: &str,
        short_label: &str,
        parent: &str,
        started_at: Duration,
        finished_at: Duration,
        meta: NodeMeta,
        confidence: TimeConfidence,
    ) -> Vec<BootChange> {
        let mut changes = self.start_child_unit(
            unit,
            short_label,
            UnitKind::Service,
            parent,
            started_at,
            meta,
        );
        changes.extend(self.complete_unit_with(
            unit,
            JobResult::Done,
            finished_at,
            confidence,
            None,
        ));
        changes
    }

    fn emit_fallback_modules_if_needed(&mut self, at: Duration) -> Vec<BootChange> {
        if self.modules_emitted
            || !self.options.show_root_modules
            || self.discovered_modules.is_empty()
            || self.stage != SynthStage::StageOneInit
        {
            return Vec::new();
        }
        self.modules_emitted = true;
        #[expect(
            clippy::disallowed_methods,
            reason = "fallback module start window clamps to boot origin"
        )]
        let start_at = at.saturating_sub(Duration::from_millis(180));
        let done_at = at;
        let mut changes = self.start_child_unit(
            "root-modules-post-fs.service",
            "Root post-fs-data scripts",
            UnitKind::Service,
            KSU_MODULES_TARGET,
            start_at,
            NodeMeta::new(
                TimeSource::Fallback,
                "fallback: root modules stage wrapper (-180ms synthetic)",
            ),
        );
        for idx in 0..self.discovered_modules.len() {
            let mod_unit = format!("ksu-mod-{}.service", self.discovered_modules[idx].0);
            let mod_label = format!("mod:{}", self.discovered_modules[idx].1);
            changes.extend(self.record_instant_service(
                &mod_unit,
                &mod_label,
                "root-modules-post-fs.service",
                start_at,
                done_at,
                NodeMeta::root_module(
                    TimeSource::Fallback,
                    "fallback: only observed stage window; no per-module timing",
                ),
                TimeConfidence::SharedWindow,
            ));
        }
        changes.extend(self.complete_unit_with(
            "root-modules-post-fs.service",
            JobResult::Done,
            done_at,
            TimeConfidence::Synthetic,
            None,
        ));
        changes.extend(self.complete_target(KSU_MODULES_TARGET, done_at));
        changes
    }

    fn handle_init_action(&mut self, action: &str, at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit {
            return Vec::new();
        }
        match action {
            "post-fs-data" => {
                self.record_milestone("post_fs_data", at, TimeSource::Kmsg);
                self.complete_target(EARLY_MOUNT_TARGET, at)
            }
            "boot" => {
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.complete_target(POST_FS_DATA_TARGET, at));
                changes.extend(self.emit_fallback_modules_if_needed(at));
                changes
            }
            _ => Vec::new(),
        }
    }

    fn native_parent_target(name: &str) -> &'static str {
        match name {
            "ueventd" | "apexd-bootstrap" | "vendor.modprobe" | "vold" => EARLY_MOUNT_TARGET,
            "apexd" | "odsign" | "keystore2" | "artd" => POST_FS_DATA_TARGET,
            _ => NATIVE_CORE_TARGET,
        }
    }

    fn handle_native_starting(&mut self, name: &str, at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit || !self.is_notable_daemon(name) {
            return Vec::new();
        }
        if name == "zygote" {
            self.record_milestone("zygote_preload", at, TimeSource::Kmsg);
        }
        let unit = format!("{name}.service");
        self.start_child_unit(
            &unit,
            name,
            UnitKind::Service,
            Self::native_parent_target(name),
            at,
            NodeMeta::new(TimeSource::Kmsg, format!("kmsg: init starting '{name}'")),
        )
    }

    fn update_telemetry_node_exact(
        &mut self,
        unit: &str,
        span: ExactSpan,
        allow_replace_exact: bool,
    ) -> bool {
        let Some(entry) = self
            .telemetry_nodes
            .iter_mut()
            .rev()
            .find(|entry| entry.unit == unit && !entry.failed)
        else {
            return false;
        };
        if !allow_replace_exact && entry.confidence == TimeConfidence::Exact {
            return false;
        }
        entry.started_ms = span.started_ms;
        entry.finished_ms = span.finished_ms;
        entry.duration_ms = span.duration_ms;
        entry.source = span.source;
        entry.confidence = TimeConfidence::Exact;
        entry.evidence = span.evidence;
        true
    }

    fn resolve_native_exit_timing(
        started_at: Option<Duration>,
        took: Option<Duration>,
        at: Duration,
    ) -> (u64, u64, u64) {
        let finished_ms = duration_to_ms(at);
        if let Some(duration) = took {
            let duration_ms = duration_to_ms(duration);
            #[expect(
                clippy::disallowed_methods,
                reason = "duration exceeding monotonic uptime clamps start to boot origin"
            )]
            let started_ms = finished_ms.saturating_sub(duration_ms);
            return (started_ms, finished_ms, duration_ms);
        }
        let started_ms = started_at.map_or(finished_ms, duration_to_ms);
        let clamped_finished = finished_ms.max(started_ms);
        let duration_ms = clamped_finished
            .checked_sub(started_ms)
            .expect("clamped_finished >= started_ms");
        (started_ms, clamped_finished, duration_ms)
    }

    fn upsert_failed_telemetry_node(&mut self, failed_node: NodeEntry) {
        if let Some(entry) = self
            .telemetry_nodes
            .iter_mut()
            .rev()
            .find(|entry| entry.unit == failed_node.unit && entry.stage == failed_node.stage)
        {
            entry.failed = true;
            entry.failure_reason = failed_node.failure_reason;
            entry.started_ms = failed_node.started_ms;
            entry.finished_ms = failed_node.finished_ms;
            entry.duration_ms = failed_node.duration_ms;
            entry.source = failed_node.source;
            entry.confidence = failed_node.confidence;
            entry.evidence = failed_node.evidence;
        } else {
            self.telemetry_nodes.push(failed_node);
        }
    }

    fn handle_native_started(&mut self, name: &str, at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit || !self.is_notable_daemon(name) {
            return Vec::new();
        }
        if name == "zygote" {
            self.record_milestone("zygote_preload", at, TimeSource::Kmsg);
        }
        let is_oneshot_like = matches!(
            name,
            "apexd-bootstrap" | "vendor.modprobe" | "odsign" | "artd"
        );
        if is_oneshot_like {
            return Vec::new();
        }
        let unit = format!("{name}.service");
        let mut changes = self.start_child_unit(
            &unit,
            name,
            UnitKind::Service,
            Self::native_parent_target(name),
            at,
            NodeMeta::new(
                TimeSource::Kmsg,
                format!("kmsg: init started '{name}' (+120ms marker)"),
            ),
        );
        let ready_at = at.checked_add(Duration::from_millis(120)).unwrap_or(at);
        changes.extend(self.complete_unit_with(
            &unit,
            JobResult::Done,
            ready_at,
            TimeConfidence::Synthetic,
            None,
        ));
        changes
    }

    fn handle_native_exited(
        &mut self,
        name: &str,
        status: i32,
        signal: Option<i32>,
        oneshot: bool,
        took: Option<Duration>,
        at: Duration,
    ) -> Vec<BootChange> {
        if signal.is_none() && status == 0 {
            self.handle_native_exit_ok(name, oneshot, took, at)
        } else {
            self.handle_native_exit_failed(name, status, signal, took, at)
        }
    }

    fn format_native_exit_ok_evidence(name: &str, took: Option<Duration>) -> String {
        took.map_or_else(
            || format!("kmsg: service '{name}' exited 0"),
            |d| {
                format!(
                    "kmsg: service '{name}' exited 0 (took {}ms)",
                    duration_to_ms(d)
                )
            },
        )
    }

    fn try_upgrade_synthetic_native_exit(
        &mut self,
        unit: &str,
        name: &str,
        oneshot: bool,
        took: Option<Duration>,
        at: Duration,
    ) -> bool {
        if took.is_none() && !(oneshot && self.stage == SynthStage::StageOneInit) {
            return false;
        }
        let started_at = if let Some(node) = self.nodes.get(unit) {
            if !node.finished {
                return false;
            }
            if node.finished_confidence != Some(TimeConfidence::Synthetic) {
                return true;
            }
            node.started_at
        } else {
            let Some(existing_started_ms) = self
                .telemetry_nodes
                .iter()
                .rev()
                .find(|entry| {
                    entry.unit == unit
                        && !entry.failed
                        && entry.confidence == TimeConfidence::Synthetic
                })
                .map(|entry| entry.started_ms)
            else {
                return false;
            };
            Some(Duration::from_millis(existing_started_ms))
        };
        let (started_ms, finished_ms, duration_ms) =
            Self::resolve_native_exit_timing(started_at, took, at);
        let evidence = Self::format_native_exit_ok_evidence(name, took);
        if let Some(node_mut) = self.nodes.get_mut(unit) {
            node_mut.finished_confidence = Some(TimeConfidence::Exact);
            node_mut.source = TimeSource::Kmsg;
            node_mut.evidence.clone_from(&evidence);
        }
        self.update_telemetry_node_exact(
            unit,
            ExactSpan {
                started_ms,
                finished_ms,
                duration_ms,
                source: TimeSource::Kmsg,
                evidence,
            },
            false,
        );
        true
    }

    fn handle_native_exit_ok(
        &mut self,
        name: &str,
        oneshot: bool,
        took: Option<Duration>,
        at: Duration,
    ) -> Vec<BootChange> {
        let unit = format!("{name}.service");
        if self.try_upgrade_synthetic_native_exit(&unit, name, oneshot, took, at) {
            return Vec::new();
        }
        let ev = took.map(|d| {
            format!(
                "kmsg: service '{name}' exited 0 (took {}ms)",
                duration_to_ms(d)
            )
        });
        if !self.nodes.contains_key(&unit)
            && let Some(duration) = took
            && duration >= Duration::from_millis(250)
            && self.stage == SynthStage::StageOneInit
        {
            #[expect(
                clippy::disallowed_methods,
                reason = "a service duration longer than monotonic uptime clamps to boot origin"
            )]
            let started_at = at.saturating_sub(duration);
            return self.record_instant_service(
                &unit,
                name,
                Self::native_parent_target(name),
                started_at,
                at,
                NodeMeta::new(
                    TimeSource::Kmsg,
                    format!(
                        "kmsg: service '{name}' exited 0 (took {}ms)",
                        duration_to_ms(duration)
                    ),
                ),
                TimeConfidence::Exact,
            );
        }
        let conf = if took.is_some() || self.nodes.contains_key(&unit) {
            TimeConfidence::Exact
        } else {
            TimeConfidence::Synthetic
        };
        let changes = self.complete_unit_with(&unit, JobResult::Done, at, conf, ev.as_deref());
        if let Some(duration) = took
            && !changes.is_empty()
        {
            let finished_ms = duration_to_ms(at);
            let duration_ms = duration_to_ms(duration);
            #[expect(
                clippy::disallowed_methods,
                reason = "duration exceeding monotonic uptime clamps start to boot origin"
            )]
            let started_ms = finished_ms.saturating_sub(duration_ms);
            let evidence = ev.unwrap_or_else(|| {
                format!("kmsg: service '{name}' exited 0 (took {duration_ms}ms)")
            });
            self.update_telemetry_node_exact(
                &unit,
                ExactSpan {
                    started_ms,
                    finished_ms,
                    duration_ms,
                    source: TimeSource::Kmsg,
                    evidence,
                },
                true,
            );
        }
        changes
    }

    fn fail_already_finished_native_unit(
        &mut self,
        fail: NativeExitFailure<'_>,
    ) -> Vec<BootChange> {
        let current_stage = self.current_stage_id();
        let conf = if fail.took.is_some() {
            TimeConfidence::Exact
        } else {
            TimeConfidence::Synthetic
        };
        let job_id = self.allocate_job_id();
        let (started_ms, finished_ms, duration_ms) =
            Self::resolve_native_exit_timing(Some(fail.started_at), fail.took, fail.at);
        let (label, node_parent, is_root_module) =
            if let Some(node) = self.nodes.get_mut(&fail.unit) {
                node.finished_confidence = Some(conf);
                node.source = TimeSource::Kmsg;
                node.failure_reason = Some(fail.reason.clone());
                node.evidence.clone_from(&fail.log_line);
                (
                    node.facts.short_name.clone(),
                    node.parent.clone(),
                    node.is_root_module,
                )
            } else {
                (fail.name.to_owned(), fail.parent.to_owned(), false)
            };
        self.upsert_failed_telemetry_node(NodeEntry {
            unit: fail.unit.clone(),
            label,
            stage: current_stage,
            parent: node_parent,
            is_root_module,
            failed: true,
            started_ms,
            finished_ms,
            duration_ms,
            source: TimeSource::Kmsg,
            confidence: conf,
            failure_reason: Some(fail.reason.clone()),
            evidence: fail.log_line.clone(),
        });
        vec![
            BootChange::QueueJob {
                id: job_id,
                unit: fail.unit.clone(),
                kind: JobKind::BringsUp,
                at: fail.started_at,
            },
            BootChange::UpdateActivity {
                unit: fail.unit.clone(),
                activity: Activity {
                    state: ActiveState::Failed,
                    inactive_exit: TransitionTime::At(fail.started_at),
                    ..Activity::default()
                },
            },
            BootChange::FinishJob {
                id: job_id,
                result: JobResult::Failed,
                at: fail.at,
            },
            BootChange::ExplainFailure {
                unit: fail.unit,
                cause: FailureCause {
                    reason: fail.reason,
                    log_lines: vec![fail.log_line],
                },
            },
        ]
    }

    fn handle_native_exit_failed(
        &mut self,
        name: &str,
        status: i32,
        signal: Option<i32>,
        took: Option<Duration>,
        at: Duration,
    ) -> Vec<BootChange> {
        if self.is_ignored_failure(name) {
            return Vec::new();
        }
        let unit = format!("{name}.service");
        let current_stage = self.current_stage_id();
        let parent = if self.stage == SynthStage::StageOneInit {
            NATIVE_CORE_TARGET
        } else {
            target_for_boot_phase(self.current_boot_phase.max(100))
        };
        #[expect(
            clippy::disallowed_methods,
            reason = "a service duration longer than monotonic uptime clamps to boot origin"
        )]
        let started_at = at.saturating_sub(took.unwrap_or(Duration::from_millis(50)));
        let (reason, log_line) = if let Some(sig) = signal {
            (
                format!("killed by signal {sig}"),
                format!("init: Service '{name}' received signal {sig}"),
            )
        } else {
            (
                format!("exited with status {status}"),
                format!("init: Service '{name}' exited with status {status}"),
            )
        };
        let conf = if took.is_some() {
            TimeConfidence::Exact
        } else {
            TimeConfidence::Synthetic
        };
        self.telemetry_failures.push(FailureEntry {
            unit: unit.clone(),
            label: name.to_owned(),
            stage: current_stage,
            at_ms: duration_to_ms(at),
            reason: reason.clone(),
            log_line: log_line.clone(),
        });
        if self.nodes.get(&unit).is_some_and(|node| node.finished) {
            return self.fail_already_finished_native_unit(NativeExitFailure {
                unit,
                name,
                parent,
                started_at,
                took,
                at,
                reason,
                log_line,
            });
        }
        let mut changes = self.start_child_unit(
            &unit,
            name,
            UnitKind::Service,
            parent,
            started_at,
            NodeMeta::new(TimeSource::Kmsg, log_line.clone()),
        );
        if let Some(node) = self.nodes.get_mut(&unit) {
            node.failure_reason = Some(reason.clone());
        }
        changes.extend(self.complete_unit_with(&unit, JobResult::Failed, at, conf, None));
        changes.push(BootChange::ExplainFailure {
            unit,
            cause: FailureCause {
                reason,
                log_lines: vec![log_line],
            },
        });
        changes
    }

    fn handle_ksud_exec(&mut self, at: Duration) -> Vec<BootChange> {
        self.ksud_invocation_count = self
            .ksud_invocation_count
            .checked_add(1)
            .expect("ksud invocation count fits in u32");
        self.modules_emitted = true;
        match self.ksud_invocation_count {
            1 if self.stage == SynthStage::StageOneInit => {
                self.record_milestone("post_fs_data", at, TimeSource::KsudHook);
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.complete_target(POST_FS_DATA_TARGET, at));
                changes.extend(self.start_child_unit(
                    "ksud-post-fs-data.service",
                    "ksud post-fs-data",
                    UnitKind::Service,
                    KSU_MODULES_TARGET,
                    at,
                    NodeMeta::new(
                        TimeSource::KsudHook,
                        "kmsg: KernelSU ksud exec #1 -> #2 batch window",
                    ),
                ));
                if self.options.show_root_modules {
                    for idx in 0..self.discovered_modules.len() {
                        let mod_unit =
                            format!("ksu-mod-{}.service", self.discovered_modules[idx].0);
                        let mod_label = format!("mod:{}", self.discovered_modules[idx].1);
                        changes.extend(self.start_child_unit(
                            &mod_unit,
                            &mod_label,
                            UnitKind::Service,
                            "ksud-post-fs-data.service",
                            at,
                            NodeMeta::root_module(
                                TimeSource::KsudHook,
                                "kmsg: shared ksud post-fs-data batch window (per-module duration not isolated)",
                            ),
                        ));
                    }
                }
                changes
            }
            2 if self.stage == SynthStage::StageOneInit => {
                let mut changes = Vec::new();
                if self.options.show_root_modules {
                    for idx in 0..self.discovered_modules.len() {
                        let mod_unit =
                            format!("ksu-mod-{}.service", self.discovered_modules[idx].0);
                        changes.extend(self.complete_unit_with(
                            &mod_unit,
                            JobResult::Done,
                            at,
                            TimeConfidence::SharedWindow,
                            None,
                        ));
                    }
                }
                changes.extend(self.complete_unit_with(
                    "ksud-post-fs-data.service",
                    JobResult::Done,
                    at,
                    TimeConfidence::Exact,
                    Some("kmsg: ksud exec #1 -> #2 post-fs-data stage"),
                ));
                let done_at = at.checked_add(Duration::from_millis(80)).unwrap_or(at);
                changes.extend(self.record_instant_service(
                    "ksud-services.service",
                    "ksud late-start services",
                    KSU_MODULES_TARGET,
                    at,
                    done_at,
                    NodeMeta::new(
                        TimeSource::KsudHook,
                        "kmsg: ksud exec #2 (+80ms synthetic tail)",
                    ),
                    TimeConfidence::Synthetic,
                ));
                changes.extend(self.complete_target(KSU_MODULES_TARGET, done_at));
                changes
            }
            _ => Vec::new(),
        }
    }

    fn handle_boottime_property(&mut self, service: &str, started_at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit
            || !self.is_notable_daemon(service)
            || !self.seen_boottime_services.insert(service.to_owned())
        {
            return Vec::new();
        }
        let unit = format!("{service}.service");
        let finished_at = started_at
            .checked_add(Duration::from_millis(320))
            .unwrap_or(started_at);
        self.record_instant_service(
            &unit,
            service,
            Self::native_parent_target(service),
            started_at,
            finished_at,
            NodeMeta::new(
                TimeSource::BoottimeProp,
                format!("getprop: ro.boottime.{service} (+320ms synthetic)"),
            ),
            TimeConfidence::Synthetic,
        )
    }

    fn handle_phoenix_stage(&mut self, stage: &str, at: Duration) -> Vec<BootChange> {
        let mapped = match stage {
            "STAGE_NATIVE_INIT_DO_MOUNTALL_START" => Some(VendorMilestone::MountAllStart),
            "STAGE_NATIVE_INIT_DO_MOUNTALL_END" => Some(VendorMilestone::MountAllEnd),
            "STAGE_NATIVE_FSMGR_CHECKFS_START" => Some(VendorMilestone::FsCheckStart),
            "STAGE_NATIVE_FSMGR_CHECKFS_END" => Some(VendorMilestone::FsCheckEnd),
            "STAGE_NATIVE_INIT_COMMAND_RESTORECON_DATA_START" => {
                Some(VendorMilestone::RestoreconDataStart)
            }
            "STAGE_NATIVE_INIT_COMMAND_RESTORECON_DATA_END" => {
                Some(VendorMilestone::RestoreconDataEnd)
            }
            "STAGE_NATIVE_INIT_TRIGGER_POST_FS_DATA" => Some(VendorMilestone::PostFsDataTriggered),
            "STAGE_ANDROID_ZYGOTE_PRELOAD_START" => Some(VendorMilestone::ZygotePreloadStart),
            "STAGE_ANDROID_ZYGOTE_PRELOAD_END" => Some(VendorMilestone::ZygotePreloadEnd),
            "STAGE_ANDROID_ZYGOTE_GC_INIT_START" => Some(VendorMilestone::ZygoteGcInitStart),
            "STAGE_ANDROID_ZYGOTE_GC_INIT_END" => Some(VendorMilestone::ZygoteGcInitEnd),
            "STAGE_ANDROID_SYSTEMSERVER_INIT_START" => Some(VendorMilestone::SystemServerStart),
            "STAGE_ANDROID_PMS_SCAN_START" => Some(VendorMilestone::PmsSystemScanStart),
            "STAGE_ANDROID_PMS_SCAN_END" | "STAGE_ANDROID_PMS_READY" => {
                Some(VendorMilestone::PmsScanEnd)
            }
            "STAGE_ANDROID_AMS_READY" => Some(VendorMilestone::AmsReady),
            "STAGE_ANDROID_AMS_ENABLE_SCREEN" => Some(VendorMilestone::EnableScreen),
            _ => None,
        };
        mapped.map_or_else(Vec::new, |milestone| {
            self.handle_vendor_milestone(milestone, at, TimeSource::Phoenix)
        })
    }

    fn handle_vendor_milestone(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Vec<BootChange> {
        if let Some(stage_one_changes) = self.handle_vendor_stage_one(milestone, at, source) {
            return stage_one_changes;
        }
        self.handle_vendor_stage_two(milestone, at, source)
    }

    fn handle_vendor_stage_one(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Option<Vec<BootChange>> {
        if self.stage != SynthStage::StageOneInit {
            return None;
        }
        let src_tag = source.as_str();
        match milestone {
            VendorMilestone::MountAllStart => Some(self.start_child_unit(
                "fstab-mountall.mount",
                "Mount Partitions (fstab)",
                UnitKind::Mount,
                EARLY_MOUNT_TARGET,
                at,
                NodeMeta::new(source, format!("{src_tag}: mount_all start -> end")),
            )),
            VendorMilestone::MountAllEnd => Some(self.complete_exact("fstab-mountall.mount", at)),
            VendorMilestone::FsCheckStart => {
                let parent = if self.nodes.contains_key("fstab-mountall.mount") {
                    "fstab-mountall.mount"
                } else {
                    EARLY_MOUNT_TARGET
                };
                Some(self.start_child_unit(
                    "vold-checkfs.service",
                    "Filesystem Check (vold)",
                    UnitKind::Service,
                    parent,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: fsck start -> end")),
                ))
            }
            VendorMilestone::FsCheckEnd => Some(self.complete_exact("vold-checkfs.service", at)),
            VendorMilestone::RestoreconDataStart => {
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.start_child_unit(
                    "restorecon-data.service",
                    "SELinux restorecon /data",
                    UnitKind::Service,
                    POST_FS_DATA_TARGET,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: restorecon start -> end")),
                ));
                Some(changes)
            }
            VendorMilestone::RestoreconDataEnd => {
                Some(self.complete_exact("restorecon-data.service", at))
            }
            VendorMilestone::PostFsDataTriggered => {
                self.record_milestone("post_fs_data", at, source);
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.complete_target(POST_FS_DATA_TARGET, at));
                Some(changes)
            }
            VendorMilestone::ZygotePreloadStart => {
                self.record_milestone("zygote_preload", at, source);
                let mut changes = self.emit_fallback_modules_if_needed(at);
                changes.extend(self.start_child_unit(
                    "zygote-preload.service",
                    "Zygote Class Preload",
                    UnitKind::Service,
                    NATIVE_CORE_TARGET,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: zygote preload start -> end")),
                ));
                Some(changes)
            }
            VendorMilestone::ZygotePreloadEnd => {
                Some(self.complete_exact("zygote-preload.service", at))
            }
            VendorMilestone::ZygoteGcInitStart => Some(self.start_child_unit(
                "zygote-gc.service",
                "ART Zygote GC Init",
                UnitKind::Service,
                NATIVE_CORE_TARGET,
                at,
                NodeMeta::new(source, format!("{src_tag}: zygote gc start -> end")),
            )),
            VendorMilestone::ZygoteGcInitEnd => Some(self.complete_exact("zygote-gc.service", at)),
            _ => None,
        }
    }

    fn stage_two_unit_name(&self, base_unit: &str) -> String {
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

    fn is_genuine_system_server_restart(&self, at: Duration) -> bool {
        let after_highest_phase = self
            .highest_boot_phase_at
            .is_some_and(|highest_at| at > highest_at);
        let after_last_start = self.last_system_server_start_at.is_some_and(|start_at| {
            at.checked_sub(start_at)
                .is_some_and(|gap| gap >= SYSTEM_SERVER_RESTART_MIN_GAP)
        });
        after_highest_phase && after_last_start
    }

    fn advance_boot_phase_watermark(&mut self, phase: u32, at: Duration) {
        if phase > self.current_boot_phase {
            self.current_boot_phase = phase;
            self.highest_boot_phase_at =
                Some(self.highest_boot_phase_at.map_or(at, |prev| prev.max(at)));
        } else if phase == self.current_boot_phase && phase > 100 {
            self.highest_boot_phase_at =
                Some(self.highest_boot_phase_at.map_or(at, |prev| prev.max(at)));
        }
    }

    fn pms_parent_unit(&self) -> String {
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

    fn handle_system_server_restart(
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
            UnitKind::Service,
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
                log_lines: vec![log_line],
            },
        });
        self.current_boot_phase = 100;
        self.last_system_server_start_at = Some(at);
        self.highest_boot_phase_at = Some(at);
        changes
    }

    fn handle_vendor_stage_two(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Vec<BootChange> {
        let src_tag = source.as_str();
        match milestone {
            VendorMilestone::SystemServerStart => {
                if self.stage == SynthStage::StageTwoFramework {
                    if self.current_boot_phase > 100 && self.is_genuine_system_server_restart(at) {
                        self.handle_system_server_restart(
                            at,
                            source,
                            "system_server init started again",
                        )
                    } else {
                        Vec::new()
                    }
                } else {
                    self.enter_stage_two(at, source)
                }
            }
            VendorMilestone::PmsStart => {
                let mut changes = self.ensure_stage_two(at, source);
                let timing_pms =
                    self.stage_two_unit_name("timing-StartPackageManagerService.service");
                let ssm_pms = self.stage_two_unit_name("ssm-PackageManagerService.service");
                if !self.nodes.contains_key(&timing_pms) && !self.nodes.contains_key(&ssm_pms) {
                    changes.extend(self.start_child_unit(
                        &timing_pms,
                        "PackageManagerService",
                        UnitKind::Service,
                        PHASE_100_TARGET,
                        at,
                        NodeMeta::new(source, format!("{src_tag}: pms start probe")),
                    ));
                }
                changes
            }
            VendorMilestone::PmsSystemScanStart | VendorMilestone::PmsDataScanStart => {
                let mut changes = self.ensure_stage_two(at, source);
                let parent = self.pms_parent_unit();
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                changes.extend(self.start_child_unit(
                    &scan_unit,
                    "APK & APEX Package Scan",
                    UnitKind::Service,
                    &parent,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: pms scan start -> end")),
                ));
                changes
            }
            VendorMilestone::PmsScanEnd => {
                self.record_milestone("pms_scan_end", at, source);
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                self.complete_unit_with(
                    &scan_unit,
                    JobResult::Done,
                    at,
                    TimeConfidence::Exact,
                    None,
                )
            }
            VendorMilestone::AmsReady => {
                self.record_milestone("ams_ready", at, source);
                let mut changes = self.ensure_stage_two(at, source);
                let inferred_note = format!("{src_tag}: closed at AMS ready milestone");
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                let timing_pms =
                    self.stage_two_unit_name("timing-StartPackageManagerService.service");
                changes.extend(self.complete_unit_with(
                    &scan_unit,
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_unit_with(
                    &timing_pms,
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_milestones_through(PHASE_550_TARGET, at));
                self.advance_boot_phase_watermark(600, at);
                changes
            }
            VendorMilestone::EnableScreen => {
                let mut changes = self.ensure_stage_two(at, source);
                changes.extend(self.complete_milestones_through(PHASE_600_TARGET, at));
                self.advance_boot_phase_watermark(1000, at);
                changes
            }
            _ => Vec::new(),
        }
    }

    fn ensure_stage_two(&mut self, at: Duration, source: TimeSource) -> Vec<BootChange> {
        if self.stage == SynthStage::StageOneInit {
            self.enter_stage_two(at, source)
        } else {
            Vec::new()
        }
    }

    fn enter_stage_two(&mut self, at: Duration, source: TimeSource) -> Vec<BootChange> {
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
                description: UnitDescription::Missing,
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

    fn push_tid_step(&mut self, tid: u32, step: OpenTimingStep) {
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

    fn complete_milestones_through(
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

    fn handle_boot_phase(&mut self, phase: u32, at: Duration) -> Vec<BootChange> {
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

    fn handle_system_service_starting(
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
            UnitKind::Service,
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

    fn handle_system_timing_begin(&mut self, tag: &str, tid: u32, at: Duration) -> Vec<BootChange> {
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
            UnitKind::Service,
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

    fn handle_system_timing_complete(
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
            changes.extend(self.record_instant_service(
                &unit,
                &label,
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

    fn handle_system_failure(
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
            UnitKind::Service,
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
        changes.push(BootChange::ExplainFailure {
            unit,
            cause: FailureCause {
                reason: reason.to_owned(),
                log_lines: vec![log_line.to_owned()],
            },
        });
        changes
    }

    pub fn finish_boot(&mut self, at: Duration) -> Vec<BootChange> {
        self.finish_boot_with_source(at, TimeSource::Fallback)
    }

    fn finish_boot_with_source(&mut self, at: Duration, source: TimeSource) -> Vec<BootChange> {
        if self.stage == SynthStage::Completed {
            return Vec::new();
        }
        let mut changes = self.ensure_stage_two(at, source);
        self.boot_end = Some(at);
        self.record_milestone("boot_completed", at, source);
        let mut remaining: Vec<String> = self
            .nodes
            .iter()
            .filter(|(_, node)| !node.finished)
            .map(|(name, _)| name.clone())
            .collect();
        remaining.sort();
        for name in remaining {
            changes.extend(self.complete_unit_with(
                &name,
                JobResult::Done,
                at,
                TimeConfidence::Synthetic,
                Some("closed at boot_completed"),
            ));
        }
        changes.push(BootChange::BootFinished);
        self.stage = SynthStage::Completed;
        changes
    }
}

const fn probe_to_time_source(source: ProbeSource) -> TimeSource {
    match source {
        ProbeSource::Bootprof => TimeSource::Bootprof,
        ProbeSource::BootKpi => TimeSource::BootKpi,
        ProbeSource::EventLog => TimeSource::EventLog,
    }
}

#[cfg(test)]
mod tests {
    use bootvine_screen::boot_model::{BootProgress, BootState, Phase, Root, flatten_forest};

    use super::*;
    use crate::{
        android_vocabulary::android_vocabulary,
        boot_events::{
            parse_bootprof_line, parse_kmsg_or_dmesg_line, parse_monotonic_logcat_line,
            parse_phoenix_line,
        },
    };

    fn apply_parsed_lines(
        synth: &mut AndroidBootSynthesizer,
        state: &mut BootState,
        lines: &[&str],
        parser: fn(&str) -> Option<AndroidEvent>,
    ) {
        for line in lines {
            let event = parser(line).expect("valid fixture line");
            for change in synth.ingest(event) {
                state.apply(change);
            }
        }
    }

    fn feed_oneplus_stage_one(synth: &mut AndroidBootSynthesizer, state: &mut BootState) {
        for change in synth.ingest(AndroidEvent::ModuleDiscovered {
            id: "droidspaces".to_owned(),
            name: "Droidspaces".to_owned(),
        }) {
            state.apply(change);
        }
        apply_parsed_lines(
            synth,
            state,
            &[
                "<6>[    0.353057] KernelSU: Initialized with driver version: 35285, full_version: v4.2.0-rc3",
                "<14>[    0.408495] init: init first stage started!",
                "<14>[    0.917297] init: init second stage started!",
                "<6>[    4.527387] KernelSU: hook_manager: escape to root for init executing ksud: 1751",
                "<6>[    6.897086] KernelSU: hook_manager: escape to root for init executing ksud: 3418",
            ],
            parse_kmsg_or_dmesg_line,
        );
        apply_parsed_lines(
            synth,
            state,
            &[
                "      2204.421204 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_START",
                "      2808.373445 : 1246-Binder:vold     : STAGE_NATIVE_FSMGR_CHECKFS_START",
                "      3158.907457 : 1246-Binder:vold     : STAGE_NATIVE_FSMGR_CHECKFS_END",
                "      3596.155948 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_END",
                "      6380.585383 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_START",
                "      7344.591428 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_END",
                "      9395.615341 : 3744-system_server   : STAGE_ANDROID_SYSTEMSERVER_INIT_START",
            ],
            parse_phoenix_line,
        );
    }

    #[test]
    fn synthesizes_two_stage_oneplus_13_boot_with_nested_pms_and_timeline() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        feed_oneplus_stage_one(&mut synth, &mut state);

        assert_eq!(state.phase, Phase::Host);
        assert_eq!(state.finished_stages.len(), 1);
        assert!(state.finished_stages[0].finished_units >= 6);
        assert!(
            state
                .finished_runs
                .iter()
                .any(|run| run.label == "Filesystem Check (vold)"),
            "phoenix Binder:vold fsck stage emits vold-checkfs.service"
        );

        apply_parsed_lines(
            &mut synth,
            &mut state,
            &[
                "     9.985  1000  3744  3744 D SystemServerTiming: StartActivityManager",
                "    10.104  1000  3744  3744 I SystemServiceManager: Starting phase 100",
                "    10.131  1000  3744  3744 D SystemServerTiming: StartPackageManagerService",
            ],
            parse_monotonic_logcat_line,
        );
        apply_parsed_lines(
            &mut synth,
            &mut state,
            &["     10138.849405 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_START"],
            parse_phoenix_line,
        );

        let live_rows = flatten_forest(state.waiting_forest(Duration::from_secs(10)));
        let scan_row = live_rows
            .iter()
            .find(|row| row.label == "APK & APEX Package Scan")
            .expect("package scan is nested in the live tree");
        assert!(scan_row.depth >= 2);

        apply_parsed_lines(
            &mut synth,
            &mut state,
            &["     11589.797535 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_END"],
            parse_phoenix_line,
        );
        apply_parsed_lines(
            &mut synth,
            &mut state,
            &["    11.926  1000  3744  3744 D SystemServerTiming: DexUseManagerLocal"],
            parse_monotonic_logcat_line,
        );
        assert!(
            state
                .finished_runs
                .iter()
                .any(|run| run.label == "PackageManagerService"
                    && run.finished_at > run.started_at),
            "StartPackageManagerService implicitly closed and landed in finished_runs"
        );

        apply_parsed_lines(
            &mut synth,
            &mut state,
            &["     17927.054169 : 4426-android.display : STAGE_ANDROID_BOOT_COMPLETED"],
            parse_phoenix_line,
        );
        assert_eq!(state.progress(), BootProgress::Finished);
    }

    #[test]
    fn builds_boot_report_with_provenance_and_excludes_shared_modules() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();
        let _ = synth.ingest(AndroidEvent::ModuleDiscovered {
            id: "droidspaces".to_owned(),
            name: "Droidspaces".to_owned(),
        });
        for line in [
            "<6>[    4.527387] KernelSU: hook_manager: escape to root for init executing ksud: 1751",
            "<6>[    6.897086] KernelSU: hook_manager: escape to root for init executing ksud: 3418",
        ] {
            let _ = synth.ingest(parse_kmsg_or_dmesg_line(line).expect("dmesg"));
        }
        for line in [
            "      2204.421204 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_START",
            "      3596.155948 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_END",
            "      6380.585383 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_START",
            "      7344.591428 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_END",
            "      9395.615341 : 3744-system_server   : STAGE_ANDROID_SYSTEMSERVER_INIT_START",
            "     10138.849405 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_START",
            "     11589.797535 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_END",
        ] {
            let _ = synth.ingest(parse_phoenix_line(line).expect("phoenix"));
        }
        for line in [
            "    10.131  1000  3744  3744 D SystemServerTiming: StartPackageManagerService",
            "    11.926  1000  3744  3744 D SystemServerTiming: DexUseManagerLocal",
        ] {
            let _ = synth.ingest(parse_monotonic_logcat_line(line).expect("logcat"));
        }
        let _ = synth.ingest(
            parse_phoenix_line(
                "     17927.054169 : 4426-android.display : STAGE_ANDROID_BOOT_COMPLETED",
            )
            .expect("boot_completed"),
        );

        let origin = BootOrigin {
            host: "OnePlus 13 (CPH2653)".to_owned(),
            system: OriginDetail::Known("ColorOS 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6.144-android15".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::LiveTmpfs,
            "boot-oneplus".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(report.stage1_ms, 9395);
        assert_eq!(report.total_ms, 17927);
        assert_eq!(report.stage2_ms, 17927 - 9395);

        let slow_labels: Vec<&str> = report.slow_tasks.iter().map(|n| n.label.as_str()).collect();
        assert!(slow_labels.contains(&"ksud post-fs-data"));
        assert!(slow_labels.contains(&"PackageManagerService"));
        assert!(slow_labels.contains(&"APK & APEX Package Scan"));
        assert!(slow_labels.contains(&"Mount Partitions (fstab)"));
        assert!(slow_labels.contains(&"Zygote Class Preload"));
        assert!(!slow_labels.contains(&"mod:Droidspaces"));
        assert!(!slow_labels.contains(&"DexUseManagerLocal"));

        let mod_node = report
            .nodes
            .iter()
            .find(|n| n.label == "mod:Droidspaces")
            .expect("root module node recorded in telemetry");
        assert!(mod_node.is_root_module);
        assert_eq!(mod_node.confidence, TimeConfidence::SharedWindow);
        assert_eq!(mod_node.source, TimeSource::KsudHook);
    }

    #[test]
    fn synthesizes_non_oplus_device_via_bootprof_and_aosp_boot_progress() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        for change in synth.ingest(AndroidEvent::ModuleDiscovered {
            id: "zygisksu".to_owned(),
            name: "Zygisk Next".to_owned(),
        }) {
            state.apply(change);
        }

        for line in [
            "   2100.000000 : INIT:Mount_START",
            "   3100.000000 : INIT:Mount_END",
            "   6200.000000 : Zygote:Preload Start",
            "   7100.000000 : Zygote:Preload End",
        ] {
            let ev = parse_bootprof_line(line).expect("bootprof event");
            for change in synth.ingest(ev) {
                state.apply(change);
            }
        }

        for line in [
            "    9.200  1000  3200  3200 I boot_progress_system_run: 9200",
            "    9.850  1000  3200  3200 I boot_progress_pms_start: 9850",
            "    9.900  1000  3200  3200 I boot_progress_pms_system_scan_start: 9900",
            "   11.100  1000  3200  3200 I boot_progress_pms_scan_end: 11100",
            "   14.200  1000  3200  3200 I boot_progress_ams_ready: 14200",
            "   16.800  1000  1200  1200 I sf_stop_bootanim: 16800",
        ] {
            let ev = parse_monotonic_logcat_line(line).expect("aosp event");
            for change in synth.ingest(ev) {
                state.apply(change);
            }
        }

        assert_eq!(state.phase, Phase::Host);
        assert_eq!(state.progress(), BootProgress::Finished);
        assert!(
            state
                .finished_runs
                .iter()
                .any(|run| run.label == "APK & APEX Package Scan")
        );
    }

    #[test]
    fn non_zero_service_exit_populates_failure_panel() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        let broken = parse_kmsg_or_dmesg_line(
            "<11>[    5.120000] init: Service 'broken_hal' (pid 2200) exited with status 127 oneshot service took 0.120000 seconds in background",
        )
        .expect("broken hal exit");
        for change in synth.ingest(broken) {
            state.apply(change);
        }
        assert!(state.failed.iter().any(|f| f.unit == "broken_hal.service"));
        assert_eq!(state.failed.len(), 1);
    }

    #[test]
    fn native_exit_upgrades_synthetic_nodes_and_surfaces_crashes_after_boottime_or_started() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        // Seed artd and keystore2 with Synthetic ro.boottime.* and init started events.
        for ev in [
            AndroidEvent::BoottimeProperty {
                service: "artd".to_owned(),
                started_at: Duration::from_secs(2),
            },
            AndroidEvent::NativeServiceStarting {
                at: Duration::from_secs(3),
                name: "keystore2".to_owned(),
            },
            AndroidEvent::NativeServiceStarted {
                at: Duration::from_millis(3_050),
                name: "keystore2".to_owned(),
                pid: 1200,
            },
        ] {
            for change in synth.ingest(ev) {
                state.apply(change);
            }
        }

        // Exact 0 exit upgrades artd from Synthetic (+320ms) to Exact (2400ms).
        for change in synth.ingest(AndroidEvent::NativeServiceExited {
            at: Duration::from_millis(4_400),
            name: "artd".to_owned(),
            pid: 1100,
            status: 0,
            signal: None,
            oneshot: true,
            took: Some(Duration::from_millis(2_400)),
        }) {
            state.apply(change);
        }

        // Non-zero crash of already-finished keystore2 must appear in BOTH BootState and BootReport.
        for change in synth.ingest(AndroidEvent::NativeServiceExited {
            at: Duration::from_millis(3_800),
            name: "keystore2".to_owned(),
            pid: 1200,
            status: 139,
            signal: None,
            oneshot: false,
            took: Some(Duration::from_millis(750)),
        }) {
            state.apply(change);
        }

        assert!(
            state
                .failed
                .iter()
                .any(|failed| failed.unit == "keystore2.service"),
            "crashed notable daemon after init started must be recorded in BootState.failed"
        );
        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::LiveTmpfs,
            "boot-test".to_owned(),
            Duration::from_millis(250),
        );
        let artd = report
            .nodes
            .iter()
            .find(|node| node.unit == "artd.service")
            .expect("artd node present");
        assert_eq!(artd.confidence, TimeConfidence::Exact);
        assert_eq!(artd.duration_ms, 2_400);
        assert_eq!(artd.started_ms, 2_000);
        assert_eq!(artd.finished_ms, 4_400);

        let keystore = report
            .nodes
            .iter()
            .find(|node| node.unit == "keystore2.service")
            .expect("keystore2 node present");
        assert!(keystore.failed);
        assert_eq!(
            keystore.failure_reason.as_deref(),
            Some("exited with status 139")
        );
        assert_eq!(report.failure_count, 1);
    }

    #[test]
    fn nested_same_tid_timing_and_ssm_steps_preserve_exact_durations() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        let lines = [
            "     9.400  1000  3744  3744 I boot_progress_system_run: 9400",
            "    10.131  1000  3744  3744 D SystemServerTiming: StartPackageManagerService",
            "    10.150  1000  3744  3744 I SystemServiceManager: Starting com.android.server.pm.PackageManagerService$Lifecycle",
            "    10.200  1000  3744  3744 D SystemServerTiming: PackageManagerService.init",
            "    10.900  1000  3744  3744 V SystemServerTiming: PackageManagerService.init took to complete: 700ms",
            "    11.589  1000  3744  3744 V SystemServerTiming: StartPackageManagerService took to complete: 1458ms",
            "    12.000  1000  3744  3744 D SystemServerTiming: StartLateService",
            "    12.100  1000  3744  3744 I SystemServiceManager: Starting phase 200",
            "    12.900  1000  3744  3744 V SystemServerTiming: StartLateService took to complete: 900ms",
        ];
        for line in lines {
            let ev = parse_monotonic_logcat_line(line).expect("valid logcat line");
            for change in synth.ingest(ev) {
                state.apply(change);
            }
        }
        for change in synth.finish_boot(Duration::from_secs(15)) {
            state.apply(change);
        }

        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::Reconstructed,
            "boot-nested".to_owned(),
            Duration::from_millis(250),
        );

        let pms = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-StartPackageManagerService.service")
            .expect("outer PMS node");
        assert_eq!(pms.confidence, TimeConfidence::Exact);
        assert_eq!(pms.duration_ms, 1_458);
        assert_eq!(pms.started_ms, 10_131);
        assert_eq!(pms.finished_ms, 11_589);

        let inner = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-PackageManagerService.init.service")
            .expect("inner PMS.init node");
        assert_eq!(inner.confidence, TimeConfidence::Exact);
        assert_eq!(inner.duration_ms, 700);

        let late = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-StartLateService.service")
            .expect("late upgraded node");
        assert_eq!(late.confidence, TimeConfidence::Exact);
        assert_eq!(late.duration_ms, 900);
    }

    #[test]
    fn stage_two_handoff_tracks_surfaceflinger_without_polluting_tally_or_report() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        assert_eq!(state.started_display_manager(), None);

        for change in synth.advance_basic_stage_two(Duration::from_secs(8)) {
            state.apply(change);
        }

        assert_eq!(
            state.started_display_manager(),
            Some("surfaceflinger.service")
        );
        let rows = flatten_forest(state.waiting_forest(Duration::from_secs(8)));
        assert!(
            !rows.iter().any(|row| row.label == "surfaceflinger"),
            "untouched surfaceflinger handoff marker must not appear in waiting_tree"
        );
        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::LiveTmpfs,
            "boot-basic".to_owned(),
            Duration::from_millis(250),
        );
        assert!(
            !report
                .nodes
                .iter()
                .any(|node| node.unit == "surfaceflinger.service"),
            "handoff marker must not pollute telemetry_nodes"
        );
    }

    #[test]
    fn set_root_precedes_root_job_in_stage_one_and_stage_two() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        assert_eq!(state.root, Root::Queued(NATIVE_CORE_TARGET.to_owned()));

        for change in synth.advance_basic_stage_two(Duration::from_secs(8)) {
            state.apply(change);
        }
        assert_eq!(state.root, Root::Queued(PHASE_1000_TARGET.to_owned()));
    }

    #[test]
    fn build_report_includes_open_nodes_on_timeout_and_sorts_milestones_and_failures() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(9),
            milestone: VendorMilestone::SystemServerStart,
            source: ProbeSource::EventLog,
        });
        // Out-of-order failure timestamps: 18s arrives before 11s.
        let _ = synth.ingest(AndroidEvent::SystemFailure {
            at: Duration::from_secs(18),
            unit: "system_server.service".to_owned(),
            reason: "later failure".to_owned(),
            log_line: "late".to_owned(),
        });
        let _ = synth.ingest(AndroidEvent::SystemFailure {
            at: Duration::from_secs(11),
            unit: "com.android.server.EarlyService".to_owned(),
            reason: "earlier failure".to_owned(),
            log_line: "early".to_owned(),
        });
        // Open hung service with no finish_boot().
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(12),
            milestone: VendorMilestone::PmsSystemScanStart,
            source: ProbeSource::EventLog,
        });
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(20),
            milestone: VendorMilestone::EnableScreen,
            source: ProbeSource::EventLog,
        });

        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::LiveTmpfs,
            "boot-timeout".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(report.stage1_ms, 9_000);
        assert_eq!(report.total_ms, 20_000);
        assert_eq!(report.stage2_ms, 11_000);

        let hung_pms = report
            .nodes
            .iter()
            .find(|node| node.unit == "pms-scan.service")
            .expect("open hung node included in timeout report");
        assert_eq!(hung_pms.confidence, TimeConfidence::Inferred);
        assert_eq!(hung_pms.started_ms, 12_000);
        assert_eq!(hung_pms.finished_ms, 20_000);
        assert_eq!(hung_pms.duration_ms, 8_000);

        let first = report.first_failure.expect("earliest failure selected");
        assert_eq!(first.at_ms, 11_000);
        assert_eq!(first.label, "EarlyService");
        assert!(
            report
                .nodes
                .iter()
                .any(|node| node.unit == "fail-system_server.service"
                    && node.label == "system_server"),
            "system_server.service failure preserves clean label"
        );
        assert!(
            report
                .milestones
                .windows(2)
                .all(|pair| pair[0].at_ms <= pair[1].at_ms)
        );
    }

    #[test]
    fn stage_one_guards_and_fallback_modules_preserve_sources_and_switch_root_bounds() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();
        let _ = synth.ingest(AndroidEvent::ModuleDiscovered {
            id: "mod-a".to_owned(),
            name: "Mod A".to_owned(),
        });
        let _ = synth.ingest(AndroidEvent::InitStage {
            at: Duration::from_millis(450),
            stage: "first".to_owned(),
            source: TimeSource::BootKpi,
        });
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(9),
            milestone: VendorMilestone::SystemServerStart,
            source: ProbeSource::Bootprof,
        });
        // Late Stage 1 events after Stage 2 begins must be ignored.
        assert!(
            synth
                .ingest(AndroidEvent::KernelSuReady {
                    at: Duration::from_secs(10),
                    version: "12345".to_owned(),
                })
                .is_empty()
        );
        assert!(
            synth
                .ingest(AndroidEvent::InitStage {
                    at: Duration::from_secs(10),
                    stage: "second".to_owned(),
                    source: TimeSource::Kmsg,
                })
                .is_empty()
        );
        let _ = synth.ingest(AndroidEvent::BootCompleted {
            at: Duration::from_secs(16),
            source: TimeSource::Phoenix,
        });

        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::Reconstructed,
            "boot-sources".to_owned(),
            Duration::from_millis(250),
        );
        let init_first = report
            .nodes
            .iter()
            .find(|node| node.unit == "init-first-stage.service")
            .expect("init first stage present");
        assert_eq!(init_first.source, TimeSource::BootKpi);
        assert!(
            !report
                .nodes
                .iter()
                .any(|node| node.unit == "kernelsu-init.service"
                    || node.unit == "init-second-stage.service")
        );

        let fallback_mod = report
            .nodes
            .iter()
            .find(|node| node.unit == "ksu-mod-mod-a.service")
            .expect("fallback root module present");
        assert_eq!(fallback_mod.started_ms, 8_820);
        assert_eq!(fallback_mod.finished_ms, 9_000);
        assert!(fallback_mod.finished_ms <= report.stage1_ms);

        let done_ms = report
            .milestones
            .iter()
            .find(|ms| ms.id == "boot_completed")
            .expect("boot_completed milestone");
        assert_eq!(done_ms.source, TimeSource::Phoenix);
    }

    #[test]
    fn mid_boot_system_server_restart_records_failure_and_synthesizes_retry_services() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        let lines = [
            "     9.000  1000  3000  3000 I boot_progress_system_run: 9000",
            "     9.200  1000  3000  3000 D SystemServerTiming: StartPackageManagerService",
            "     9.800  1000  3000  3000 V SystemServerTiming: StartPackageManagerService took to complete: 600ms",
            "    11.000  1000  3000  3000 I SystemServiceManager: Starting phase 500",
            // Mid-boot system_server crash + restart!
            "    14.000  1000  4500  4500 I boot_progress_system_run: 14000",
            "    14.100  1000  4500  4500 I SystemServiceManager: Starting phase 100",
            "    14.200  1000  4500  4500 D SystemServerTiming: StartPackageManagerService",
            "    14.900  1000  4500  4500 V SystemServerTiming: StartPackageManagerService took to complete: 700ms",
            "    16.000  1000  4500  4500 I sf_stop_bootanim: 16000",
        ];
        apply_parsed_lines(&mut synth, &mut state, &lines, parse_monotonic_logcat_line);

        assert!(
            state
                .failed
                .iter()
                .any(|failed| failed.unit == "system_server-restart-1.service"),
            "system_server restart recorded as failure in BootState"
        );
        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::Reconstructed,
            "boot-restart".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(report.failure_count, 1);
        let retry_pms = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-StartPackageManagerService-r1.service")
            .expect("restarted PMS synthesized under retry namespace");
        assert_eq!(retry_pms.confidence, TimeConfidence::Exact);
        assert_eq!(retry_pms.duration_ms, 700);
    }

    #[test]
    fn pms_scan_attaches_to_active_stage_two_target_when_pms_start_already_finished() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        let lines = [
            "     9.000  1000  3000  3000 I boot_progress_system_run: 9000",
            "     9.200  1000  3000  3000 D SystemServerTiming: StartPackageManagerService",
            "     9.800  1000  3000  3000 V SystemServerTiming: StartPackageManagerService took to complete: 600ms",
            "    10.000  1000  3000  3000 I SystemServiceManager: Starting phase 480",
            "    10.200  1000  3000  3000 I boot_progress_pms_system_scan_start: 10200",
        ];
        apply_parsed_lines(&mut synth, &mut state, &lines, parse_monotonic_logcat_line);

        // Even after StartPackageManagerService ages out of keep_finished_units_for,
        // pms-scan.service must remain nested under the active Stage 2 target (depth >= 1).
        let live_rows = flatten_forest(state.waiting_forest(Duration::from_secs(12)));
        let scan_row = live_rows
            .iter()
            .find(|row| row.label == "APK & APEX Package Scan")
            .expect("pms-scan remains visible in waiting tree");
        assert!(scan_row.depth >= 1);

        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::Reconstructed,
            "boot-pms-parent".to_owned(),
            Duration::from_millis(250),
        );
        let scan_node = report
            .nodes
            .iter()
            .find(|node| node.unit == "pms-scan.service")
            .expect("pms-scan node recorded");
        assert_eq!(scan_node.parent, PHASE_500_TARGET);
    }

    #[test]
    fn vendor_ams_ready_and_enable_screen_advance_boot_phase_for_subsequent_units() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(9),
            milestone: VendorMilestone::SystemServerStart,
            source: ProbeSource::EventLog,
        });
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(12),
            milestone: VendorMilestone::AmsReady,
            source: ProbeSource::EventLog,
        });
        let _ = synth.ingest(AndroidEvent::SystemTimingBegin {
            at: Duration::from_secs(13),
            tag: "PostAmsService".to_owned(),
            tid: 3000,
        });
        let _ = synth.ingest(AndroidEvent::VendorProbe {
            at: Duration::from_secs(14),
            milestone: VendorMilestone::EnableScreen,
            source: ProbeSource::EventLog,
        });
        let _ = synth.ingest(AndroidEvent::SystemTimingBegin {
            at: Duration::from_secs(15),
            tag: "PostScreenService".to_owned(),
            tid: 3000,
        });
        let _ = synth.finish_boot(Duration::from_secs(16));

        let origin = BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let report = synth.build_report(
            &origin,
            CaptureMode::Reconstructed,
            "boot-phase-advance".to_owned(),
            Duration::from_millis(250),
        );
        let post_ams = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-PostAmsService.service")
            .expect("post-AMS service present");
        assert_eq!(post_ams.parent, PHASE_600_TARGET);

        let post_screen = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-PostScreenService.service")
            .expect("post-EnableScreen service present");
        assert_eq!(post_screen.parent, PHASE_1000_TARGET);
    }

    fn test_origin() -> BootOrigin {
        BootOrigin {
            host: "TestDevice".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        }
    }

    #[test]
    fn interleaved_timing_and_ssm_closes_underlying_timing_and_enforces_tid_stack_cap() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();

        // AOSP pattern without verbose completion lines: StartServiceA -> Starting ServiceA -> StartServiceB.
        for line in [
            "     9.400  1000  3744  3744 I boot_progress_system_run: 9400",
            "    10.100  1000  3744  3744 D SystemServerTiming: StartServiceA",
            "    10.105  1000  3744  3744 I SystemServiceManager: Starting com.example.ServiceA",
            "    10.150  1000  3744  3744 D SystemServerTiming: StartServiceB",
            "    14.000  1000  3744  3744 I SystemServiceManager: Starting phase 200",
        ] {
            let ev = parse_monotonic_logcat_line(line).expect("valid logcat line");
            let _ = synth.ingest(ev);
        }

        let report = synth.build_report(
            &test_origin(),
            CaptureMode::Reconstructed,
            "boot-interleaved".to_owned(),
            Duration::from_millis(250),
        );
        let service_a = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-StartServiceA.service")
            .expect("StartServiceA node present");
        assert_eq!(service_a.confidence, TimeConfidence::Inferred);
        assert_eq!(service_a.started_ms, 10_100);
        assert_eq!(service_a.finished_ms, 10_150);
        assert_eq!(service_a.duration_ms, 50);

        // Verify strict MAX_TID_STEP_STACK cap even when every entry on the stack is unfinished.
        for i in 0..(MAX_TID_STEP_STACK + 10) {
            let unit = format!("unfinished-{i}.service");
            let _ = synth.start_child_unit(
                &unit,
                &unit,
                UnitKind::Service,
                PHASE_200_TARGET,
                Duration::from_millis(14_100 + u64::try_from(i).expect("small index")),
                NodeMeta::new(TimeSource::Logcat, "test unfinished step"),
            );
            synth.push_tid_step(
                7777,
                OpenTimingStep {
                    unit_name: unit,
                    kind: OpenStepKind::Timing,
                },
            );
            assert!(
                synth.open_tid_steps[&7777].len() <= MAX_TID_STEP_STACK,
                "tid step stack must never exceed MAX_TID_STEP_STACK"
            );
        }
        assert_eq!(synth.open_tid_steps[&7777].len(), MAX_TID_STEP_STACK);
    }

    #[test]
    fn bootanim_stage_two_status_zero_exit_does_not_upgrade_stage_one_synthetic_node() {
        let mut synth = AndroidBootSynthesizer::new();
        let _ = synth.opening_changes();

        for ev in [
            AndroidEvent::NativeServiceStarting {
                at: Duration::from_millis(3_500),
                name: "bootanim".to_owned(),
            },
            AndroidEvent::NativeServiceStarted {
                at: Duration::from_millis(3_500),
                name: "bootanim".to_owned(),
                pid: 1500,
            },
            AndroidEvent::BoottimeProperty {
                service: "odsign".to_owned(),
                started_at: Duration::from_millis(4_000),
            },
            // Stage 1 oneshot status-0 exit without `took` still upgrades Synthetic -> Exact.
            AndroidEvent::NativeServiceExited {
                at: Duration::from_millis(4_900),
                name: "odsign".to_owned(),
                pid: 1600,
                status: 0,
                signal: None,
                oneshot: true,
                took: None,
            },
            AndroidEvent::VendorProbe {
                at: Duration::from_secs(9),
                milestone: VendorMilestone::SystemServerStart,
                source: ProbeSource::EventLog,
            },
            // Stage 2 normal stop of long-running bootanim (oneshot=false, took=None).
            AndroidEvent::NativeServiceExited {
                at: Duration::from_secs(17),
                name: "bootanim".to_owned(),
                pid: 1500,
                status: 0,
                signal: None,
                oneshot: false,
                took: None,
            },
            AndroidEvent::BootCompleted {
                at: Duration::from_millis(17_500),
                source: TimeSource::EventLog,
            },
        ] {
            let _ = synth.ingest(ev);
        }

        let report = synth.build_report(
            &test_origin(),
            CaptureMode::Reconstructed,
            "boot-bootanim".to_owned(),
            Duration::from_millis(250),
        );
        let bootanim = report
            .nodes
            .iter()
            .find(|node| node.unit == "bootanim.service")
            .expect("bootanim node present");
        assert_eq!(bootanim.confidence, TimeConfidence::Synthetic);
        assert_eq!(bootanim.duration_ms, 120);
        assert!(
            !report
                .slow_tasks
                .iter()
                .any(|task| task.unit == "bootanim.service")
        );

        let odsign = report
            .nodes
            .iter()
            .find(|node| node.unit == "odsign.service")
            .expect("odsign node present");
        assert_eq!(odsign.confidence, TimeConfidence::Exact);
        assert_eq!(odsign.duration_ms, 900);
    }

    #[test]
    fn replayed_early_system_server_markers_do_not_trigger_false_restart() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        let lines = [
            "     9.000  1000  3000  3000 I boot_progress_system_run: 9000",
            "    10.500  1000  3000  3000 I SystemServiceManager: Starting phase 200",
            "    10.600  1000  3000  3000 D SystemServerTiming: ActivePhase200Service",
            // Replayed/out-of-order early markers from async probe or logcat reconnect.
            "     9.050  1000  3000  3000 I boot_progress_system_run: 9050",
            "     9.100  1000  3000  3000 I SystemServiceManager: Starting phase 100",
            "    11.500  1000  3000  3000 V SystemServerTiming: ActivePhase200Service took to complete: 900ms",
            "    15.000  1000  3000  3000 I sf_stop_bootanim: 15000",
        ];
        apply_parsed_lines(&mut synth, &mut state, &lines, parse_monotonic_logcat_line);

        assert!(state.failed.is_empty());
        assert_eq!(synth.system_server_restarts, 0);
        let report = synth.build_report(
            &test_origin(),
            CaptureMode::LiveTmpfs,
            "boot-no-false-restart".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(report.failure_count, 0);
        let svc = report
            .nodes
            .iter()
            .find(|node| node.unit == "timing-ActivePhase200Service.service")
            .expect("service stayed in original namespace");
        assert_eq!(svc.confidence, TimeConfidence::Exact);
        assert_eq!(svc.duration_ms, 900);
    }

    #[test]
    fn native_signal_crash_duplicate_system_failures_and_stage_one_report_accounting() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }

        // Native service killed by SIGSEGV in Stage 1 (H5).
        let sig_event = parse_kmsg_or_dmesg_line(
            "<11>[    4.200000] init: Service 'vold' (pid 890) received signal 11",
        )
        .expect("signal crash parsed");
        for change in synth.ingest(sig_event) {
            state.apply(change);
        }

        // Report while still in Stage 1 assigns 100% of total_ms to stage1_ms (M10).
        let stage1_report = synth.build_report(
            &test_origin(),
            CaptureMode::LiveTmpfs,
            "boot-stage1-only".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(stage1_report.total_ms, 4_200);
        assert_eq!(stage1_report.stage1_ms, 4_200);
        assert_eq!(stage1_report.stage2_ms, 0);
        let vold = stage1_report
            .nodes
            .iter()
            .find(|node| node.unit == "vold.service")
            .expect("vold signal crash node present");
        assert!(vold.failed);
        assert_eq!(vold.failure_reason.as_deref(), Some("killed by signal 11"));
        assert!(state.failed.iter().any(|f| f.unit == "vold.service"));

        // Enter Stage 2 and emit duplicate SystemFailures for the same service (M9).
        for ev in [
            AndroidEvent::VendorProbe {
                at: Duration::from_secs(9),
                milestone: VendorMilestone::SystemServerStart,
                source: ProbeSource::EventLog,
            },
            AndroidEvent::SystemFailure {
                at: Duration::from_secs(10),
                unit: "com.android.server.CrashService".to_owned(),
                reason: "first crash reason".to_owned(),
                log_line: "crash #1".to_owned(),
            },
            AndroidEvent::SystemFailure {
                at: Duration::from_secs(11),
                unit: "com.android.server.CrashService".to_owned(),
                reason: "second crash reason".to_owned(),
                log_line: "crash #2".to_owned(),
            },
        ] {
            for change in synth.ingest(ev) {
                state.apply(change);
            }
        }

        let stage2_report = synth.build_report(
            &test_origin(),
            CaptureMode::LiveTmpfs,
            "boot-dup-fail".to_owned(),
            Duration::from_millis(250),
        );
        assert_eq!(stage2_report.failure_count, 3);
        let first_fail_node = stage2_report
            .nodes
            .iter()
            .find(|node| node.unit == "fail-CrashService.service")
            .expect("first CrashService failure node");
        assert_eq!(
            first_fail_node.failure_reason.as_deref(),
            Some("first crash reason")
        );
        let second_fail_node = stage2_report
            .nodes
            .iter()
            .find(|node| node.unit == "fail-CrashService-2.service")
            .expect("second CrashService failure node");
        assert_eq!(
            second_fail_node.failure_reason.as_deref(),
            Some("second crash reason")
        );
    }
}
