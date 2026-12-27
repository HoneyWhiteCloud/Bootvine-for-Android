use bootvine_screen::boot_model::{
    BootJobs, BootProgress, BootTreeNode, Phase, Root, UnitSummary,
    boot_origin::{BootOrigin, BootedGeneration, SystemName},
};

use super::*;
use crate::{
    android_vocabulary::{PHASE_500_TARGET, PHASE_1000_TARGET, android_vocabulary},
    boot_events::{
        VendorMilestone, parse_bootprof_line, parse_kmsg_or_dmesg_line,
        parse_monotonic_logcat_line, parse_phoenix_line,
    },
    boot_report::CaptureMode,
};

fn apply_parsed_lines(
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
    lines: &[&str],
    parser: fn(&str) -> Option<AndroidEvent>,
) {
    for line in lines {
        let event = parser(line).expect("valid fixture line");
        for change in synth.ingest(event) {
            state.update(change);
        }
    }
}

fn feed_oneplus_stage_one(synth: &mut AndroidBootSynthesizer, state: &mut BootJobs) {
    for change in synth.ingest(AndroidEvent::ModuleDiscovered {
        id: "droidspaces".to_owned(),
        name: "Droidspaces".to_owned(),
    }) {
        state.update(change);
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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

    let forest = state.waiting_forest(Duration::from_secs(10));
    let pms = forest
        .iter()
        .flat_map(BootTreeNode::child_nodes)
        .find(|node| node.summary().display_label == "PackageManagerService")
        .expect("PackageManagerService is nested under its stage");
    assert!(
        pms.child_nodes()
            .iter()
            .any(|node| node.summary().display_label == "APK & APEX Package Scan"),
        "the scan must be nested under the running package manager"
    );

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
            .any(|run| run.label == "PackageManagerService" && run.finished_at > run.started_at),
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
        system: SystemName::OsRelease {
            pretty_name: "ColorOS 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    for change in synth.ingest(AndroidEvent::ModuleDiscovered {
        id: "zygisksu".to_owned(),
        name: "Zygisk Next".to_owned(),
    }) {
        state.update(change);
    }

    for line in [
        "   2100.000000 : INIT:Mount_START",
        "   3100.000000 : INIT:Mount_END",
        "   6200.000000 : Zygote:Preload Start",
        "   7100.000000 : Zygote:Preload End",
    ] {
        let ev = parse_bootprof_line(line).expect("bootprof event");
        for change in synth.ingest(ev) {
            state.update(change);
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
            state.update(change);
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    let broken = parse_kmsg_or_dmesg_line(
        "<11>[    5.120000] init: Service 'broken_hal' (pid 2200) exited with status 127 oneshot service took 0.120000 seconds in background",
    )
    .expect("broken hal exit");
    for change in synth.ingest(broken) {
        state.update(change);
    }
    assert!(state.failed.iter().any(|f| f.unit == "broken_hal.service"));
    assert_eq!(state.failed.len(), 1);
}

#[test]
fn native_exit_upgrades_synthetic_nodes_and_surfaces_crashes_after_boottime_or_started() {
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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
            state.update(change);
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
        state.update(change);
    }

    // Non-zero crash of already-finished keystore2 must appear in BOTH BootJobs and BootReport.
    for change in synth.ingest(AndroidEvent::NativeServiceExited {
        at: Duration::from_millis(3_800),
        name: "keystore2".to_owned(),
        pid: 1200,
        status: 139,
        signal: None,
        oneshot: false,
        took: Some(Duration::from_millis(750)),
    }) {
        state.update(change);
    }

    assert!(
        state
            .failed
            .iter()
            .any(|failed| failed.unit == "keystore2.service"),
        "crashed notable daemon after init started must be recorded in BootJobs.failed"
    );
    let origin = BootOrigin {
        host: "TestDevice".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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
            state.update(change);
        }
    }
    for change in synth.finish_boot(Duration::from_secs(15)) {
        state.update(change);
    }

    let origin = BootOrigin {
        host: "TestDevice".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    assert_eq!(state.started_display_manager(), None);

    for change in synth.advance_basic_stage_two(Duration::from_secs(8)) {
        state.update(change);
    }

    assert_eq!(
        state.started_display_manager(),
        Some("surfaceflinger.service")
    );
    let rows = state.waiting_forest(Duration::from_secs(8));
    assert!(
        !BootTreeNode::depth_first(&rows)
            .any(|node| node.summary().display_label == "surfaceflinger"),
        "untouched surfaceflinger handoff marker must not appear in waiting_tree"
    );
    let origin = BootOrigin {
        host: "TestDevice".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    assert_eq!(state.root, Root::Queued(NATIVE_CORE_TARGET.to_owned()));

    for change in synth.advance_basic_stage_two(Duration::from_secs(8)) {
        state.update(change);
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
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
            .any(|node| node.unit == "fail-system_server.service" && node.label == "system_server"),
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
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    assert!(!report.nodes.iter().any(
        |node| node.unit == "kernelsu-init.service" || node.unit == "init-second-stage.service"
    ));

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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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
        "system_server restart recorded as failure in BootJobs"
    );
    let origin = BootOrigin {
        host: "TestDevice".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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
    let forest = state.waiting_forest(Duration::from_secs(12));
    let new_parent = forest
        .iter()
        .find(|node| node.summary().display_label == PHASE_500_TARGET)
        .expect("the current stage is visible");
    assert!(
        new_parent
            .child_nodes()
            .iter()
            .any(|node| node.summary().display_label == "APK & APEX Package Scan"),
        "pms-scan remains nested under the active stage"
    );

    let origin = BootOrigin {
        host: "TestDevice".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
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
            UnitAnnotation::scope("SystemServer timed startup step"),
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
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
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }

    // Native service killed by SIGSEGV in Stage 1 (H5).
    let sig_event = parse_kmsg_or_dmesg_line(
        "<11>[    4.200000] init: Service 'vold' (pid 890) received signal 11",
    )
    .expect("signal crash parsed");
    for change in synth.ingest(sig_event) {
        state.update(change);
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
            state.update(change);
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

#[test]
fn build_report_clamps_anomalous_stage_one_end_exceeding_total_boot_time() {
    let mut synth = AndroidBootSynthesizer::new();
    let _ = synth.opening_changes();

    for ev in [
        AndroidEvent::BoottimeProperty {
            service: "artd".to_owned(),
            started_at: Duration::from_millis(7_022),
        },
        // Simulate an uncalibrated epoch-scale Stage 2 event injected directly into synthesizer.
        AndroidEvent::SystemTimingBegin {
            at: Duration::from_millis(1_793_960_236_938),
            tag: "ReadingSystemConfig".to_owned(),
            tid: 3657,
        },
        AndroidEvent::BootCompleted {
            at: Duration::from_millis(17_573),
            source: TimeSource::EventLog,
        },
    ] {
        let _ = synth.ingest(ev);
    }

    let report = synth.build_report(
        &test_origin(),
        CaptureMode::LiveTmpfs,
        "boot-clamped-stage1".to_owned(),
        Duration::from_millis(250),
    );
    assert_eq!(report.total_ms, 17_573);
    assert_eq!(report.stage1_ms, 7_342);
    assert_eq!(report.stage2_ms, 17_573 - 7_342);
    let switch_root = report
        .milestones
        .iter()
        .find(|ms| ms.id == "switch_root")
        .expect("switch_root milestone present");
    assert_eq!(switch_root.at_ms, 7_342);
}

#[test]
fn build_report_without_boot_end_ignores_epoch_scale_timestamps_for_total_and_clamps_nodes() {
    let mut synth = AndroidBootSynthesizer::new();
    let _ = synth.opening_changes();

    for ev in [
        AndroidEvent::BoottimeProperty {
            service: "artd".to_owned(),
            started_at: Duration::from_millis(7_022),
        },
        // Uncalibrated epoch-scale Stage 2 event; the boot never completes (timeout).
        AndroidEvent::SystemTimingBegin {
            at: Duration::from_millis(1_793_960_236_938),
            tag: "ReadingSystemConfig".to_owned(),
            tid: 3657,
        },
    ] {
        let _ = synth.ingest(ev);
    }

    let report = synth.build_report(
        &test_origin(),
        CaptureMode::LiveTmpfs,
        "boot-timeout-epoch".to_owned(),
        Duration::from_millis(250),
    );
    assert_eq!(report.total_ms, 7_342);
    assert_eq!(report.stage1_ms, 7_342);
    assert_eq!(report.stage2_ms, 0);
    assert!(
        report
            .nodes
            .iter()
            .all(|node| node.started_ms <= report.total_ms && node.finished_ms <= report.total_ms),
        "no node may extend past total_ms"
    );
    assert!(
        report
            .milestones
            .iter()
            .all(|ms| ms.at_ms <= report.total_ms)
    );
    let clamped = report
        .nodes
        .iter()
        .find(|node| node.unit == "timing-ReadingSystemConfig.service")
        .expect("open epoch-scale node still reported");
    assert_eq!(clamped.duration_ms, 0);
    assert_eq!(clamped.confidence, TimeConfidence::Synthetic);
    assert!(
        !report
            .slow_tasks
            .iter()
            .any(|task| task.unit == "timing-ReadingSystemConfig.service")
    );
}

#[test]
fn build_report_clamped_stage_one_falls_back_to_stage_one_milestones_when_no_node_fits() {
    let mut synth = AndroidBootSynthesizer::new();
    let _ = synth.opening_changes();

    for ev in [
        AndroidEvent::InitAction {
            at: Duration::from_millis(3_000),
            action: "post-fs-data".to_owned(),
        },
        AndroidEvent::SystemTimingBegin {
            at: Duration::from_millis(1_793_960_236_938),
            tag: "ReadingSystemConfig".to_owned(),
            tid: 3657,
        },
        AndroidEvent::BootCompleted {
            at: Duration::from_secs(17),
            source: TimeSource::EventLog,
        },
    ] {
        let _ = synth.ingest(ev);
    }

    let report = synth.build_report(
        &test_origin(),
        CaptureMode::LiveTmpfs,
        "boot-milestone-only".to_owned(),
        Duration::from_millis(250),
    );
    assert_eq!(report.total_ms, 17_000);
    assert_eq!(report.stage1_ms, 3_000);
    assert_eq!(report.stage2_ms, 14_000);
    let switch_root = report
        .milestones
        .iter()
        .find(|ms| ms.id == "switch_root")
        .expect("switch_root milestone present");
    assert_eq!(switch_root.at_ms, 3_000);
    assert!(
        report
            .milestones
            .iter()
            .all(|ms| ms.at_ms <= report.total_ms)
    );
}

fn find_unit<'a>(forest: &'a [BootTreeNode], label: &str) -> &'a UnitSummary {
    BootTreeNode::depth_first(forest)
        .map(BootTreeNode::summary)
        .find(|unit| unit.display_label == label)
        .unwrap_or_else(|| panic!("expected row {label:?} in tree"))
}

fn assert_row_annotation(
    rows: &[BootTreeNode],
    label: &str,
    expected_kind: UnitKind,
    expected_desc: &str,
) {
    let row = find_unit(rows, label);
    assert_eq!(row.unit_kind, expected_kind, "kind mismatch for {label}");
    assert_eq!(
        row.unit_description,
        UnitDescription::Text(expected_desc.to_owned()),
        "description mismatch for {label}"
    );
}

fn seed_annotated_stage_one(synth: &mut AndroidBootSynthesizer, state: &mut BootJobs) {
    let ms = Duration::from_millis;
    for ev in [
        AndroidEvent::ModuleDiscovered {
            id: "droidspaces".to_owned(),
            name: "Droidspaces".to_owned(),
        },
        AndroidEvent::KernelSuReady {
            at: ms(350),
            version: "35285".to_owned(),
        },
        AndroidEvent::InitStage {
            at: ms(410),
            stage: "first".to_owned(),
            source: TimeSource::Kmsg,
        },
        AndroidEvent::NativeServiceStarting {
            at: ms(900),
            name: "ueventd".to_owned(),
        },
        AndroidEvent::NativeServiceStarting {
            at: ms(1_200),
            name: "servicemanager".to_owned(),
        },
        AndroidEvent::NativeServiceStarting {
            at: ms(1_500),
            name: "surfaceflinger".to_owned(),
        },
        AndroidEvent::KsudExec {
            at: ms(3_200),
            pid: 1751,
        },
    ] {
        for change in synth.ingest(ev) {
            state.update(change);
        }
    }
    for (at_ms, milestone) in [
        (2_000, VendorMilestone::MountAllStart),
        (2_200, VendorMilestone::FsCheckStart),
        (2_800, VendorMilestone::RestoreconDataStart),
        (4_000, VendorMilestone::ZygotePreloadStart),
        (4_300, VendorMilestone::ZygoteGcInitStart),
    ] {
        for change in synth.ingest(AndroidEvent::VendorProbe {
            at: ms(at_ms),
            milestone,
            source: ProbeSource::EventLog,
        }) {
            state.update(change);
        }
    }
}

#[test]
fn stage_one_synthesized_units_carry_semantic_kinds_and_descriptions() {
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    seed_annotated_stage_one(&mut synth, &mut state);

    let rows = state.waiting_forest(Duration::ZERO);
    assert!(BootTreeNode::depth_first(&rows).all(|node| !matches!(
        node.summary().unit_kind,
        UnitKind::Device | UnitKind::Swap | UnitKind::Automount
    )));
    assert_eq!(
        BootTreeNode::depth_first(&rows)
            .filter(|node| node.summary().unit_kind == UnitKind::Mount)
            .count(),
        1
    );
    assert_eq!(
        find_unit(&rows, "Mount Partitions (fstab)").unit_kind,
        UnitKind::Mount
    );

    assert_row_annotation(
        &rows,
        "KernelSU (35285)",
        UnitKind::Scope,
        "KernelSU kernel driver init",
    );
    assert_row_annotation(
        &rows,
        "init first stage",
        UnitKind::Scope,
        "Android init early boot stage",
    );
    assert_row_annotation(
        &rows,
        "servicemanager",
        UnitKind::Socket,
        "Android Binder IPC context manager",
    );
    assert_row_annotation(
        &rows,
        "ueventd",
        UnitKind::Service,
        "Kernel uevent & /dev device nodes",
    );
    assert_row_annotation(
        &rows,
        "surfaceflinger",
        UnitKind::Service,
        "SurfaceFlinger display compositor",
    );
    assert_row_annotation(
        &rows,
        "Filesystem Check (vold)",
        UnitKind::Scope,
        "Filesystem integrity check",
    );
    assert_row_annotation(
        &rows,
        "SELinux restorecon /data",
        UnitKind::Scope,
        "SELinux /data context relabel",
    );
    assert_row_annotation(
        &rows,
        "ksud post-fs-data",
        UnitKind::Slice,
        "KernelSU stage hook runner",
    );
    assert_row_annotation(
        &rows,
        "mod:Droidspaces",
        UnitKind::Slice,
        "Enabled Root module script",
    );
    assert_row_annotation(
        &rows,
        "Zygote Class Preload",
        UnitKind::Scope,
        "Boot classpath & resource preload",
    );
    assert_row_annotation(
        &rows,
        "ART Zygote GC Init",
        UnitKind::Scope,
        "ART runtime heap & GC setup",
    );
}

#[test]
fn stage_two_and_basic_units_carry_semantic_kinds_and_descriptions() {
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    for ev in [
        AndroidEvent::VendorProbe {
            at: Duration::from_secs(9),
            milestone: VendorMilestone::SystemServerStart,
            source: ProbeSource::EventLog,
        },
        AndroidEvent::SystemTimingBegin {
            at: Duration::from_millis(9_500),
            tag: "StartPackageManagerService".to_owned(),
            tid: 3744,
        },
        AndroidEvent::SystemServiceStarting {
            at: Duration::from_millis(9_600),
            class_name: "com.android.server.am.ActivityManagerService$Lifecycle".to_owned(),
            tid: 3800,
        },
        AndroidEvent::VendorProbe {
            at: Duration::from_millis(9_700),
            milestone: VendorMilestone::PmsSystemScanStart,
            source: ProbeSource::EventLog,
        },
        AndroidEvent::SystemFailure {
            at: Duration::from_millis(9_800),
            unit: "com.android.server.CrashService".to_owned(),
            reason: "binder transaction failed".to_owned(),
            log_line: "E SystemServer: CrashService failed".to_owned(),
        },
    ] {
        for change in synth.ingest(ev) {
            state.update(change);
        }
    }

    let rows = state.waiting_forest(Duration::from_secs(9));
    for (label, expected_kind, expected_desc) in [
        (
            "PackageManagerService",
            UnitKind::Scope,
            "SystemServer timed startup step",
        ),
        (
            "ActivityManagerService",
            UnitKind::Service,
            "Android system service lifecycle",
        ),
        (
            "APK & APEX Package Scan",
            UnitKind::Scope,
            "System & user package scanner",
        ),
        (
            "CrashService",
            UnitKind::Service,
            "binder transaction failed",
        ),
    ] {
        let row = find_unit(&rows, label);
        assert_eq!(row.unit_kind, expected_kind, "kind mismatch for {label}");
        assert_eq!(
            row.unit_description,
            UnitDescription::Text(expected_desc.to_owned()),
            "description mismatch for {label}"
        );
    }

    let mut basic_state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut basic_synth = AndroidBootSynthesizer::new();
    for change in basic_synth.opening_changes() {
        basic_state.update(change);
    }
    for change in basic_synth.advance_basic_stage_two(Duration::from_secs(8)) {
        basic_state.update(change);
    }
    let basic_rows = basic_state.waiting_forest(Duration::from_secs(8));
    let basic_row = find_unit(&basic_rows, "Android Framework & Launcher");
    assert_eq!(basic_row.unit_kind, UnitKind::Service);
    assert_eq!(
        basic_row.unit_description,
        UnitDescription::Text("Android framework & launcher phase".to_owned())
    );
}

#[test]
fn failure_explanations_strip_severity_prefixes_and_keep_clean_sentences() {
    use bootvine_screen::boot_model::{
        FailureCause, FailureExplanation, JournalExcerpt, JournalLine, LineSeverity,
    };

    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    for ev in [
        AndroidEvent::SystemFailure {
            at: Duration::from_millis(9_400),
            unit: "com.android.server.WarnService".to_owned(),
            reason: "watchdog timeout".to_owned(),
            log_line: "[WARN] retrying binder call".to_owned(),
        },
        AndroidEvent::SystemFailure {
            at: Duration::from_millis(9_500),
            unit: "com.android.server.ErrService".to_owned(),
            reason: "status 1".to_owned(),
            log_line: "ERROR! binder transaction failed".to_owned(),
        },
        AndroidEvent::SystemFailure {
            at: Duration::from_millis(9_600),
            unit: "com.android.server.PlainService".to_owned(),
            reason: "status 2".to_owned(),
            log_line: "error reading /data/system/config.xml".to_owned(),
        },
    ] {
        for change in synth.ingest(ev) {
            state.update(change);
        }
    }

    assert_eq!(
        state.failed[0].explanation,
        FailureExplanation::Explained(FailureCause {
            reason: "watchdog timeout".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine {
                severity: LineSeverity::Warning,
                text: "retrying binder call".to_owned(),
            }]),
        })
    );
    assert_eq!(
        state.failed[1].explanation,
        FailureExplanation::Explained(FailureCause {
            reason: "status 1".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine {
                severity: LineSeverity::Error,
                text: "binder transaction failed".to_owned(),
            }]),
        })
    );
    assert_eq!(
        state.failed[2].explanation,
        FailureExplanation::Explained(FailureCause {
            reason: "status 2".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine {
                severity: LineSeverity::Other,
                text: "error reading /data/system/config.xml".to_owned(),
            }]),
        })
    );
}
