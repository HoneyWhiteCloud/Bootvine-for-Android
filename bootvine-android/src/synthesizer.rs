mod framework;
mod native;
mod report;
#[cfg(test)]
mod tests;
mod vendor;

use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use bootvine_screen::boot_model::{
    ActiveState, Activity, BootChange, JobKind, JobResult, TransitionTime, UnitDescription,
    UnitFacts, UnitKind, UnitTimeouts,
};

use crate::{
    android_vocabulary::{
        EARLY_MOUNT_TARGET, KSU_MODULES_TARGET, NATIVE_CORE_TARGET, PHASE_200_TARGET,
        PHASE_600_TARGET, STAGE_ONE_MILESTONES,
    },
    boot_events::{AndroidEvent, ProbeSource},
    boot_report::{
        FailureEntry, MilestoneEntry, NodeEntry, StageId, TimeConfidence, TimeSource,
        duration_to_ms,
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
            ignored_failures: HashSet::new(),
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

#[derive(Clone, Copy, Debug)]
struct UnitAnnotation<'a> {
    kind: UnitKind,
    description: &'a str,
}

impl<'a> UnitAnnotation<'a> {
    const fn service(description: &'a str) -> Self {
        Self {
            kind: UnitKind::Service,
            description,
        }
    }

    const fn scope(description: &'a str) -> Self {
        Self {
            kind: UnitKind::Scope,
            description,
        }
    }

    const fn slice(description: &'a str) -> Self {
        Self {
            kind: UnitKind::Slice,
            description,
        }
    }

    const fn socket(description: &'a str) -> Self {
        Self {
            kind: UnitKind::Socket,
            description,
        }
    }

    const fn mount() -> Self {
        Self {
            kind: UnitKind::Mount,
            description: "",
        }
    }
}

fn failure_description<'a>(unit: &str, short_label: &str, reason: &'a str) -> &'a str {
    let trimmed = reason.trim();
    if trimmed.is_empty() || trimmed == unit || trimmed.eq_ignore_ascii_case(short_label) {
        "Android service failure"
    } else {
        trimmed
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
                self.record_instant_unit(
                    "kernelsu-init.service",
                    &format!("KernelSU ({version})"),
                    UnitAnnotation::scope("KernelSU kernel driver init"),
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
                self.record_instant_unit(
                    &unit,
                    &label,
                    UnitAnnotation::scope("Android init early boot stage"),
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
            UnitAnnotation::service("Android framework & launcher phase"),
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
        annotation: UnitAnnotation<'_>,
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
        let description = if annotation.kind == UnitKind::Mount {
            UnitDescription::Text(short_label.to_owned())
        } else {
            let trimmed = annotation.description.trim();
            if trimmed.is_empty() || trimmed == unit || trimmed.eq_ignore_ascii_case(short_label) {
                UnitDescription::Text("Android boot unit".to_owned())
            } else {
                UnitDescription::Text(trimmed.to_owned())
            }
        };
        let facts = UnitFacts {
            name: unit.to_owned(),
            short_name: short_label.to_owned(),
            kind: annotation.kind,
            description,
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
    fn record_instant_unit(
        &mut self,
        unit: &str,
        short_label: &str,
        annotation: UnitAnnotation<'_>,
        parent: &str,
        started_at: Duration,
        finished_at: Duration,
        meta: NodeMeta,
        confidence: TimeConfidence,
    ) -> Vec<BootChange> {
        let mut changes =
            self.start_child_unit(unit, short_label, annotation, parent, started_at, meta);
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
            UnitAnnotation::slice("Root module post-fs-data batch"),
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
            changes.extend(self.record_instant_unit(
                &mod_unit,
                &mod_label,
                UnitAnnotation::slice("Enabled Root module script"),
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
