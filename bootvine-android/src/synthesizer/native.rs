use std::time::Duration;

use bootvine_screen::boot_model::{
    ActiveState, Activity, BootChange, FailureCause, JobKind, JobResult, JournalExcerpt,
    JournalLine, LineSeverity, TransitionTime,
};

use super::{
    AndroidBootSynthesizer, ExactSpan, NativeExitFailure, NodeMeta, SynthStage, UnitAnnotation,
    failure_description,
};
use crate::{
    android_vocabulary::{
        EARLY_MOUNT_TARGET, KSU_MODULES_TARGET, NATIVE_CORE_TARGET, POST_FS_DATA_TARGET,
        target_for_boot_phase,
    },
    boot_report::{FailureEntry, NodeEntry, TimeConfidence, TimeSource, duration_to_ms},
};

impl AndroidBootSynthesizer {
    pub(super) fn handle_init_action(&mut self, action: &str, at: Duration) -> Vec<BootChange> {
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

    fn native_daemon_annotation(name: &str) -> UnitAnnotation<'static> {
        match name {
            "servicemanager" | "hwservicemanager" | "vndservicemanager" => {
                UnitAnnotation::socket("Android Binder IPC context manager")
            }
            "ueventd" => UnitAnnotation::service("Kernel uevent & /dev device nodes"),
            "apexd-bootstrap" | "apexd" => {
                UnitAnnotation::service("APEX package activation daemon")
            }
            "vendor.modprobe" => UnitAnnotation::service("Vendor kernel module loader"),
            "vold" => UnitAnnotation::service("Storage & encryption manager"),
            "keystore2" | "vendor.qseecomd" => {
                UnitAnnotation::service("Hardware keystore & TEE daemon")
            }
            "artd" | "odsign" => UnitAnnotation::service("ART boot image verification"),
            "surfaceflinger" => UnitAnnotation::service("SurfaceFlinger display compositor"),
            "zygote" | "zygote64" | "zygote32" | "zygote_secondary" => {
                UnitAnnotation::service("Android runtime app zygote")
            }
            "ged_srv" => UnitAnnotation::service("Hardware display composer HAL"),
            "bootanim" => UnitAnnotation::service("Android boot animation service"),
            other if other.contains("modprobe") => {
                UnitAnnotation::service("Vendor kernel module loader")
            }
            other if other.contains("keymint") || other.contains("qseecomd") => {
                UnitAnnotation::service("Hardware keystore & TEE daemon")
            }
            other if other.contains("composer") || other.contains(".pq") => {
                UnitAnnotation::service("Hardware display composer HAL")
            }
            _ => UnitAnnotation::service("Android native init daemon"),
        }
    }

    pub(super) fn handle_native_starting(&mut self, name: &str, at: Duration) -> Vec<BootChange> {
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
            Self::native_daemon_annotation(name),
            Self::native_parent_target(name),
            at,
            NodeMeta::new(TimeSource::Kmsg, format!("kmsg: init starting '{name}'")),
        )
    }

    pub(super) fn update_telemetry_node_exact(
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

    pub(super) fn handle_native_started(&mut self, name: &str, at: Duration) -> Vec<BootChange> {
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
            Self::native_daemon_annotation(name),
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

    pub(super) fn handle_native_exited(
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
            return self.record_instant_unit(
                &unit,
                name,
                Self::native_daemon_annotation(name),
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
                    journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                        &fail.log_line,
                        LineSeverity::Other,
                    )]),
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
            UnitAnnotation::service(failure_description(&unit, name, &reason)),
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
                journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                    &log_line,
                    LineSeverity::Other,
                )]),
            },
        });
        changes
    }

    pub(super) fn handle_ksud_exec(&mut self, at: Duration) -> Vec<BootChange> {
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
                    UnitAnnotation::slice("KernelSU stage hook runner"),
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
                            UnitAnnotation::slice("Enabled Root module script"),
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
                changes.extend(self.record_instant_unit(
                    "ksud-services.service",
                    "ksud late-start services",
                    UnitAnnotation::slice("KernelSU stage hook runner"),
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

    pub(super) fn handle_boottime_property(
        &mut self,
        service: &str,
        started_at: Duration,
    ) -> Vec<BootChange> {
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
        self.record_instant_unit(
            &unit,
            service,
            Self::native_daemon_annotation(service),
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
}
