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

#[derive(Clone, Debug)]
struct TrackedNode {
    facts: UnitFacts,
    job_id: Option<u32>,
    started_at: Option<Duration>,
    finished: bool,
    parent: String,
    is_root_module: bool,
    source: TimeSource,
    evidence: String,
    failure_reason: Option<String>,
}

#[derive(Clone, Debug)]
struct OpenTimingStep {
    unit_name: String,
}

pub struct AndroidBootSynthesizer {
    stage: SynthStage,
    options: SynthesizerOptions,
    next_job_id: u32,
    nodes: HashMap<String, TrackedNode>,
    current_boot_phase: u32,
    ksud_invocation_count: u32,
    modules_emitted: bool,
    discovered_modules: Vec<(String, String)>,
    open_tid_steps: HashMap<u32, OpenTimingStep>,
    seen_boottime_services: HashSet<String>,
    telemetry_nodes: Vec<NodeEntry>,
    telemetry_milestones: Vec<MilestoneEntry>,
    telemetry_failures: Vec<FailureEntry>,
    stage_one_end: Option<Duration>,
    boot_end: Option<Duration>,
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
        }
    }

    #[must_use]
    pub fn is_stage_one(&self) -> bool {
        self.stage == SynthStage::StageOneInit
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
            .or(self.stage_one_end)
            .unwrap_or(Duration::ZERO);
        let total_ms = duration_to_ms(total_dur);
        let stage1_ms = duration_to_ms(self.stage_one_end.unwrap_or(Duration::ZERO));
        #[expect(
            clippy::disallowed_methods,
            reason = "stage2 duration clamps to zero if stage1 end exceeds total"
        )]
        let stage2_ms = total_ms.saturating_sub(stage1_ms);

        let mut nodes = self.telemetry_nodes.clone();
        nodes.sort_by(|left, right| {
            left.started_ms
                .cmp(&right.started_ms)
                .then_with(|| left.finished_ms.cmp(&right.finished_ms))
                .then_with(|| left.unit.cmp(&right.unit))
        });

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
            milestones: self.telemetry_milestones.clone(),
            first_failure: self.telemetry_failures.first().cloned(),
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
        let mut changes = vec![BootChange::SetOrigin(Duration::ZERO)];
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
        changes.push(BootChange::SetRoot(NATIVE_CORE_TARGET.to_owned()));
        changes
    }

    pub fn ingest(&mut self, event: AndroidEvent) -> Vec<BootChange> {
        if self.stage == SynthStage::Completed {
            return Vec::new();
        }
        match event {
            AndroidEvent::ModuleDiscovered { id, name } => {
                if self.options.show_root_modules {
                    self.discovered_modules.push((id, name));
                }
                Vec::new()
            }
            AndroidEvent::KernelSuReady { at, version } => self.record_instant_service(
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
            ),
            AndroidEvent::InitStage { at, stage } => {
                let unit = format!("init-{stage}-stage.service");
                let label = format!("init {stage} stage");
                self.record_instant_service(
                    &unit,
                    &label,
                    EARLY_MOUNT_TARGET,
                    at,
                    at,
                    NodeMeta::new(TimeSource::Kmsg, format!("kmsg: init {stage} stage marker")),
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
                oneshot,
                took,
                ..
            } => self.handle_native_exited(&name, status, oneshot, took, at),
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
            AndroidEvent::BootCompleted { at } => {
                let source = if self.stage == SynthStage::StageTwoFramework {
                    TimeSource::Logcat
                } else {
                    TimeSource::Fallback
                };
                self.finish_boot_with_source(at, source)
            }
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
        self.nodes.insert(
            name.clone(),
            TrackedNode {
                facts: facts.clone(),
                job_id: Some(job_id),
                started_at: activating.then_some(at),
                finished: false,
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
        if !node
            .facts
            .after
            .iter()
            .any(|existing| existing == dependency)
        {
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
        let done_at = at.checked_add(Duration::from_millis(180)).unwrap_or(at);
        let mut changes = self.start_child_unit(
            "root-modules-post-fs.service",
            "Root post-fs-data scripts",
            UnitKind::Service,
            KSU_MODULES_TARGET,
            at,
            NodeMeta::new(
                TimeSource::Fallback,
                "fallback: root modules stage wrapper (+180ms synthetic)",
            ),
        );
        let modules = self.discovered_modules.clone();
        for (id, label) in modules {
            let mod_unit = format!("ksu-mod-{id}.service");
            changes.extend(self.record_instant_service(
                &mod_unit,
                &format!("mod:{label}"),
                "root-modules-post-fs.service",
                at,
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

    fn handle_native_started(&mut self, name: &str, at: Duration) -> Vec<BootChange> {
        if self.stage != SynthStage::StageOneInit || !self.is_notable_daemon(name) {
            return Vec::new();
        }
        if name == "zygote" {
            self.record_milestone("zygote_preload", at, TimeSource::Kmsg);
        }
        let is_oneshot_like = matches!(name, "apexd-bootstrap" | "vendor.modprobe" | "odsign");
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
        oneshot: bool,
        took: Option<Duration>,
        at: Duration,
    ) -> Vec<BootChange> {
        let unit = format!("{name}.service");
        if status == 0 {
            if !self.nodes.contains_key(&unit)
                && took.is_some_and(|d| d >= Duration::from_millis(250))
                && self.stage == SynthStage::StageOneInit
            {
                let duration = took.unwrap_or(Duration::ZERO);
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
            let ev = took.map(|d| {
                format!(
                    "kmsg: service '{name}' exited 0 (took {}ms)",
                    duration_to_ms(d)
                )
            });
            return self.complete_unit_with(&unit, JobResult::Done, at, conf, ev.as_deref());
        }
        if oneshot && self.is_ignored_failure(name) {
            return Vec::new();
        }
        if self.is_ignored_failure(name) {
            return Vec::new();
        }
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
        let reason = format!("exited with status {status}");
        let log_line = format!("init: Service '{name}' exited with status {status}");
        self.telemetry_failures.push(FailureEntry {
            unit: unit.clone(),
            label: name.to_owned(),
            stage: self.current_stage_id(),
            at_ms: duration_to_ms(at),
            reason: reason.clone(),
            log_line: log_line.clone(),
        });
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
        let conf = if took.is_some() {
            TimeConfidence::Exact
        } else {
            TimeConfidence::Synthetic
        };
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
                    let modules = self.discovered_modules.clone();
                    for (id, label) in modules {
                        let mod_unit = format!("ksu-mod-{id}.service");
                        changes.extend(self.start_child_unit(
                            &mod_unit,
                            &format!("mod:{label}"),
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
                    let modules = self.discovered_modules.clone();
                    for (id, _) in modules {
                        let mod_unit = format!("ksu-mod-{id}.service");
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

    fn pms_parent_unit(&self) -> &'static str {
        if self
            .nodes
            .contains_key("timing-StartPackageManagerService.service")
        {
            "timing-StartPackageManagerService.service"
        } else if self.nodes.contains_key("ssm-PackageManagerService.service") {
            "ssm-PackageManagerService.service"
        } else {
            PHASE_100_TARGET
        }
    }

    fn handle_vendor_stage_two(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Vec<BootChange> {
        let src_tag = source.as_str();
        match milestone {
            VendorMilestone::SystemServerStart => self.enter_stage_two(at, source),
            VendorMilestone::PmsStart => {
                let mut changes = self.ensure_stage_two(at, source);
                if !self
                    .nodes
                    .contains_key("timing-StartPackageManagerService.service")
                    && !self.nodes.contains_key("ssm-PackageManagerService.service")
                {
                    changes.extend(self.start_child_unit(
                        "timing-StartPackageManagerService.service",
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
                changes.extend(self.start_child_unit(
                    "pms-scan.service",
                    "APK & APEX Package Scan",
                    UnitKind::Service,
                    parent,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: pms scan start -> end")),
                ));
                changes
            }
            VendorMilestone::PmsScanEnd => {
                self.record_milestone("pms_scan_end", at, source);
                self.complete_unit_with(
                    "pms-scan.service",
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
                changes.extend(self.complete_unit_with(
                    "pms-scan.service",
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_unit_with(
                    "timing-StartPackageManagerService.service",
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_milestones_through(PHASE_550_TARGET, at));
                changes
            }
            VendorMilestone::EnableScreen => {
                let mut changes = self.ensure_stage_two(at, source);
                changes.extend(self.complete_milestones_through(PHASE_600_TARGET, at));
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
        let pending_names: Vec<String> = self
            .nodes
            .iter()
            .filter(|(_, node)| !node.finished)
            .map(|(name, _)| name.clone())
            .collect();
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
        changes.push(BootChange::SetRoot(PHASE_1000_TARGET.to_owned()));
        changes
    }

    fn close_open_step_on_tid(&mut self, tid: u32, at: Duration, reason: &str) -> Vec<BootChange> {
        let Some(open) = self.open_tid_steps.remove(&tid) else {
            return Vec::new();
        };
        self.complete_unit_with(
            &open.unit_name,
            JobResult::Done,
            at,
            TimeConfidence::Inferred,
            Some(reason),
        )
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
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        let active_tids: Vec<u32> = self.open_tid_steps.keys().copied().collect();
        let close_reason = format!("logcat: closed at BootPhase {phase} transition");
        for tid in active_tids {
            changes.extend(self.close_open_step_on_tid(tid, at, &close_reason));
        }
        self.current_boot_phase = self.current_boot_phase.max(phase);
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
        changes.extend(self.close_open_step_on_tid(
            tid,
            at,
            "logcat: closed by next service on same thread",
        ));
        let label = clean_android_service_label(class_name);
        let unit = format!("ssm-{label}.service");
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
        self.open_tid_steps
            .insert(tid, OpenTimingStep { unit_name: unit });
        changes
    }

    fn handle_system_timing_begin(&mut self, tag: &str, tid: u32, at: Duration) -> Vec<BootChange> {
        let mut changes = self.ensure_stage_two(at, TimeSource::Logcat);
        if tag.starts_with("OnBootPhase_") {
            return changes;
        }
        changes.extend(self.close_open_step_on_tid(
            tid,
            at,
            "logcat: closed by next timing step on same thread",
        ));
        if UMBRELLA_TIMING_TAGS.contains(&tag) {
            return changes;
        }
        let label = clean_android_service_label(tag);
        let unit = format!("timing-{tag}.service");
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
        self.open_tid_steps
            .insert(tid, OpenTimingStep { unit_name: unit });
        changes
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
        let unit = format!("timing-{tag}.service");
        if self
            .open_tid_steps
            .get(&tid)
            .is_some_and(|open| open.unit_name == unit)
        {
            self.open_tid_steps.remove(&tid);
        }
        let exact_evidence = format!(
            "logcat: SystemServerTiming {tag} took {}ms",
            duration_to_ms(took)
        );
        if self.nodes.contains_key(&unit) {
            changes.extend(self.complete_unit_with(
                &unit,
                JobResult::Done,
                at,
                TimeConfidence::Exact,
                Some(&exact_evidence),
            ));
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
                NodeMeta::new(TimeSource::Logcat, exact_evidence),
                TimeConfidence::Exact,
            ));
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
        let unit = format!("fail-{label}.service");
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
        let remaining: Vec<String> = self
            .nodes
            .iter()
            .filter(|(_, node)| !node.finished)
            .map(|(name, _)| name.clone())
            .collect();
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
    use bootvine_screen::boot_model::{BootProgress, BootState, Phase, flatten_forest};

    use super::*;
    use crate::{
        android_vocabulary::android_vocabulary,
        boot_events::{
            parse_bootprof_line, parse_kmsg_or_dmesg_line, parse_monotonic_logcat_line,
            parse_phoenix_line,
        },
    };

    #[test]
    fn synthesizes_two_stage_oneplus_13_boot_with_nested_pms_and_timeline() {
        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        for change in synth.ingest(AndroidEvent::ModuleDiscovered {
            id: "droidspaces".to_owned(),
            name: "Droidspaces".to_owned(),
        }) {
            state.apply(change);
        }

        let dmesg_lines = [
            "<6>[    0.353057] KernelSU: Initialized with driver version: 35285, full_version: v4.2.0-rc3",
            "<14>[    0.408495] init: init first stage started!",
            "<14>[    0.917297] init: init second stage started!",
            "<6>[    4.527387] KernelSU: hook_manager: escape to root for init executing ksud: 1751",
            "<6>[    6.897086] KernelSU: hook_manager: escape to root for init executing ksud: 3418",
        ];
        for line in dmesg_lines {
            let event = parse_kmsg_or_dmesg_line(line).expect("dmesg event");
            for change in synth.ingest(event) {
                state.apply(change);
            }
        }

        let phoenix_stage_one = [
            "      2204.421204 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_START",
            "      2808.373445 : 1246-Binder:vold     : STAGE_NATIVE_FSMGR_CHECKFS_START",
            "      3158.907457 : 1246-Binder:vold     : STAGE_NATIVE_FSMGR_CHECKFS_END",
            "      3596.155948 :    1-init            : STAGE_NATIVE_INIT_DO_MOUNTALL_END",
            "      6380.585383 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_START",
            "      7344.591428 : 1998-main            : STAGE_ANDROID_ZYGOTE_PRELOAD_END",
            "      9395.615341 : 3744-system_server   : STAGE_ANDROID_SYSTEMSERVER_INIT_START",
        ];
        for line in phoenix_stage_one {
            let event = parse_phoenix_line(line).expect("phoenix event");
            for change in synth.ingest(event) {
                state.apply(change);
            }
        }

        assert_eq!(state.phase, Phase::Host);
        assert_eq!(state.finished_stages.len(), 1);
        assert!(state.finished_stages[0].finished_units >= 6);

        let logcat_lines = [
            "     9.985  1000  3744  3744 D SystemServerTiming: StartActivityManager",
            "    10.104  1000  3744  3744 I SystemServiceManager: Starting phase 100",
            "    10.131  1000  3744  3744 D SystemServerTiming: StartPackageManagerService",
        ];
        for line in logcat_lines {
            let event = parse_monotonic_logcat_line(line).expect("logcat event");
            for change in synth.ingest(event) {
                state.apply(change);
            }
        }

        let pms_scan_start = parse_phoenix_line(
            "     10138.849405 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_START",
        )
        .expect("pms scan start");
        for change in synth.ingest(pms_scan_start) {
            state.apply(change);
        }

        let live_rows = flatten_forest(state.waiting_forest(Duration::from_secs(10)));
        let scan_row = live_rows
            .iter()
            .find(|row| row.label == "APK & APEX Package Scan")
            .expect("package scan is nested in the live tree");
        assert!(scan_row.depth >= 2);

        let pms_scan_end = parse_phoenix_line(
            "     11589.797535 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_END",
        )
        .expect("pms scan end");
        for change in synth.ingest(pms_scan_end) {
            state.apply(change);
        }

        let after_pms = parse_monotonic_logcat_line(
            "    11.926  1000  3744  3744 D SystemServerTiming: DexUseManagerLocal",
        )
        .expect("dex use line");
        for change in synth.ingest(after_pms) {
            state.apply(change);
        }

        assert!(
            state
                .finished_runs
                .iter()
                .any(|run| run.label == "PackageManagerService"
                    && run.finished_at > run.started_at),
            "StartPackageManagerService implicitly closed and landed in finished_runs"
        );

        let boot_done = parse_phoenix_line(
            "     17927.054169 : 4426-android.display : STAGE_ANDROID_BOOT_COMPLETED",
        )
        .expect("boot completed");
        for change in synth.ingest(boot_done) {
            state.apply(change);
        }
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
}
