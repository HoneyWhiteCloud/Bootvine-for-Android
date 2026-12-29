use super::{
    parse_grid_handshake, parse_init_environ_exports, parse_state_line, parse_zygote_rc_setenv,
    sanitize_preload_entries,
};

#[test]
fn parses_valid_grid_handshake_and_rejects_broken_pipe_lines() {
    assert_eq!(parse_grid_handshake("GRID 76 58 1\n"), Some((76, 58, true)));
    assert_eq!(parse_grid_handshake("GRID 30 12 0"), Some((40, 20, false)));
    assert_eq!(
        parse_grid_handshake("GRID 512 256 1"),
        Some((512, 256, true))
    );
    assert_eq!(
        parse_grid_handshake("GRID 256 512 0"),
        Some((256, 512, false))
    );
    assert_eq!(parse_grid_handshake("GRID 513 256 1"), None);
    assert_eq!(parse_grid_handshake("GRID 512 257 1"), None);
    assert_eq!(parse_grid_handshake("GRID 512 512 1"), None);
    assert_eq!(parse_grid_handshake("GRID 65535 65535 1"), None);
    assert_eq!(parse_grid_handshake("GRID 0 40 1"), None);
    assert_eq!(parse_grid_handshake("GRID 80 0 1"), None);
    assert_eq!(parse_grid_handshake("GRID 80 40 2"), None);
    assert_eq!(parse_grid_handshake("GRID 80 40 1 extra"), None);
    assert_eq!(parse_grid_handshake(""), None);
    assert_eq!(parse_grid_handshake("FATAL EXCEPTION"), None);
}

#[test]
fn parses_surface_state_lines_strictly() {
    assert_eq!(parse_state_line("STATE 0 0\n"), Some((false, false)));
    assert_eq!(parse_state_line("STATE 0 1"), Some((false, true)));
    assert_eq!(parse_state_line("STATE 1 1\r\n"), Some((true, true)));
    assert_eq!(parse_state_line("STATE 1 0"), Some((true, false)));
    assert_eq!(parse_state_line("STATE 2 0"), None);
    assert_eq!(parse_state_line("STATE 1"), None);
    assert_eq!(parse_state_line("STATE 1 1 extra"), None);
    assert_eq!(parse_state_line("GRID 68 40 1"), None);
}

#[test]
fn extracts_zygote_setenv_for_matching_architecture_only() {
    let rc = "\
service zygote /system/bin/app_process32 -Xzygote /system/bin --zygote --start-system-server
    setenv LD_PRELOAD /system/lib/libandvm_graphics_libc++.so:/system/lib/libandvm_graphics_compat.so

service zygote_secondary /system/bin/app_process64 -Xzygote /system/bin --zygote
    # comment inside service block
    setenv ANDROID_RUNTIME_ROOT /apex/com.android.runtime
    setenv LD_PRELOAD /system/lib64/libandvm_graphics_libc++.so:/system/lib64/libandvm_graphics_compat.so

on boot
    setenv IGNORED_OUTSIDE_SERVICE 1
";
    let pairs_64 = parse_zygote_rc_setenv(rc, true);
    assert_eq!(
        pairs_64,
        vec![
            (
                "ANDROID_RUNTIME_ROOT".to_owned(),
                "/apex/com.android.runtime".to_owned()
            ),
            (
                "LD_PRELOAD".to_owned(),
                "/system/lib64/libandvm_graphics_libc++.so:/system/lib64/libandvm_graphics_compat.so"
                    .to_owned()
            ),
        ]
    );

    let pairs_32 = parse_zygote_rc_setenv(rc, false);
    assert_eq!(
        pairs_32,
        vec![(
            "LD_PRELOAD".to_owned(),
            "/system/lib/libandvm_graphics_libc++.so:/system/lib/libandvm_graphics_compat.so"
                .to_owned()
        )]
    );
}

#[test]
fn sanitizes_preload_entries_filtering_missing_and_shell_hooks() {
    let raw = "/debug_ramdisk/.andvm-manager-shell-123/allocator-startup.so:/system/lib64/liba.so:/system/lib64/missing.so:/system/lib64/liba.so:/system/lib64/libb.so";
    let filtered = sanitize_preload_entries(raw, |p| p != "/system/lib64/missing.so");
    assert_eq!(
        filtered,
        vec![
            "/system/lib64/liba.so".to_owned(),
            "/system/lib64/libb.so".to_owned(),
        ]
    );
}

#[test]
fn parses_init_environ_exports() {
    let rc = "\
on early-init
export ANDROID_BOOTLOGO 1
export BOOTCLASSPATH /apex/com.android.runtime/javalib/core-oj.jar:/system/framework/framework.jar
";
    let exports = parse_init_environ_exports(rc);
    assert_eq!(
        exports,
        vec![
            ("ANDROID_BOOTLOGO".to_owned(), "1".to_owned()),
            (
                "BOOTCLASSPATH".to_owned(),
                "/apex/com.android.runtime/javalib/core-oj.jar:/system/framework/framework.jar"
                    .to_owned()
            ),
        ]
    );
}

#[test]
fn console_and_kmscon_styles_render_distinct_headers_markers_and_footers() {
    use std::time::Duration;

    use bootvine_android::{
        android_config::{DisplayStyle, FullAndroidConfig},
        android_vocabulary::android_vocabulary,
        boot_events::AndroidEvent,
        synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::{
        BootJobs, Phase,
        boot_origin::{BootOrigin, BootedGeneration, SystemName},
    };
    use ratatui_core::style::Color;

    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    for change in synth.ingest(AndroidEvent::NativeServiceStarting {
        at: Duration::from_millis(500),
        name: "ueventd".to_owned(),
    }) {
        state.update(change);
    }
    let origin = BootOrigin {
        host: "Phone".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
        kernel: "Linux 6.6".to_owned(),
    };
    let mut cfg = FullAndroidConfig::default();
    let colors = cfg.resolved_colors();
    let now = Duration::from_secs(2);

    cfg.display.style = DisplayStyle::Console;
    let console_glyphs = super::glyphs_for(cfg.display.style, true);
    let console_buf = super::render_frame_buffer(
        &state,
        &origin,
        &cfg,
        colors,
        &console_glyphs,
        now,
        (72, 24),
    );
    let console_lines: Vec<String> = (0..console_buf.area.height)
        .map(|row| {
            (0..console_buf.area.width)
                .map(|col| console_buf[(col, row)].symbol().to_owned())
                .collect::<String>()
        })
        .collect();
    let console_text = console_lines.join("\n");
    assert!(console_lines[0].contains("Phone │ Android 16 │ Linux 6.6"));
    assert_eq!(console_buf[(0, 0)].bg, Color::Reset);
    assert!(console_text.contains("[|]") || console_text.contains("[√]"));
    assert!(!console_text.contains('∑'));

    cfg.display.style = DisplayStyle::Kmscon;
    let kmscon_glyphs = super::glyphs_for(cfg.display.style, true);
    let kmscon_buf =
        super::render_frame_buffer(&state, &origin, &cfg, colors, &kmscon_glyphs, now, (72, 24));
    let kmscon_text: String = (0..kmscon_buf.area.height)
        .map(|row| {
            (0..kmscon_buf.area.width)
                .map(|col| kmscon_buf[(col, row)].symbol().to_owned())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert_ne!(kmscon_buf[(0, 0)].bg, Color::Reset);
    assert!(!kmscon_text.contains("[|]"));
    assert!(kmscon_text.contains('∑'));
}

#[test]
fn kmscon_uses_custom_slot_backgrounds_and_legacy_plain_headers() {
    use std::time::Duration;

    use bootvine_android::{
        android_config::{DisplayStyle, FullAndroidConfig},
        android_vocabulary::android_vocabulary,
        boot_events::extract_boot_origin,
    };
    use bootvine_screen::boot_model::{BootJobs, Phase};
    use ratatui_core::style::Color;

    let state = BootJobs::new(Phase::Initrd, &android_vocabulary());
    let origin = extract_boot_origin("[ro.product.model]: [Phone]", "6.6");
    let glyphs = super::glyphs_for(DisplayStyle::Kmscon, true);
    let render = |colors: &str| {
        let cfg = FullAndroidConfig::parse_toml_str(&format!(
            "[display]\nstyle='kmscon'\ntheme='custom'\n[colors.header]\n{colors}"
        ));
        super::render_frame_buffer(
            &state,
            &origin,
            &cfg,
            cfg.resolved_colors(),
            &glyphs,
            Duration::from_secs(1),
            (72, 24),
        )
    };
    let rich = render("host-background = 13\nsegment-text = '#274846'");
    assert_eq!(rich[(0, 0)].bg, Color::LightMagenta);
    assert_eq!(rich[(0, 0)].fg, Color::Rgb(0x27, 0x48, 0x46));
    let plain = render("origin = 'green'\nseparators = 'blue'");
    assert_eq!(plain[(0, 0)].bg, Color::Reset);
    assert_eq!(plain[(0, 0)].fg, Color::Blue);
    let host_initial = (0..plain.area.width)
        .find(|&col| plain[(col, 0)].symbol() == "P")
        .expect("host name follows the Nerd Font icon");
    assert_eq!(plain[(host_initial, 0)].fg, Color::Green);
}

#[test]
fn matches_running_zygote_by_exe_and_dual_zygote_argv0() {
    use std::path::Path;

    use super::is_matching_running_zygote;

    let exe64 = Path::new("/system/bin/app_process64");
    let exe32 = Path::new("/system/bin/app_process32");
    let exe64_del = Path::new("/system/bin/app_process64 (deleted)");

    assert!(is_matching_running_zygote(Some(exe64), &["zygote64"], true));
    assert!(!is_matching_running_zygote(
        Some(exe64),
        &["zygote64"],
        false
    ));
    assert!(is_matching_running_zygote(Some(exe64), &["zygote"], true));
    assert!(!is_matching_running_zygote(Some(exe64), &["zygote"], false));
    assert!(is_matching_running_zygote(
        Some(exe64_del),
        &["zygote"],
        true
    ));

    assert!(!is_matching_running_zygote(Some(exe32), &["zygote"], true));
    assert!(is_matching_running_zygote(Some(exe32), &["zygote"], false));

    // Fallback when /proc/<pid>/exe cannot be read:
    // bare "zygote" must NOT match 64-bit, only 32-bit.
    assert!(!is_matching_running_zygote(None, &["zygote"], true));
    assert!(is_matching_running_zygote(None, &["zygote"], false));
    assert!(is_matching_running_zygote(None, &["zygote64"], true));
    assert!(!is_matching_running_zygote(None, &["zygote64"], false));
    assert!(!is_matching_running_zygote(None, &["zygote32"], true));
    assert!(is_matching_running_zygote(None, &["zygote32"], false));

    // Non-zygote process must never match.
    assert!(!is_matching_running_zygote(
        Some(exe64),
        &["com.android.systemui"],
        true
    ));
}

#[test]
fn logcat_stream_survives_invalid_utf8_and_delivers_subsequent_events() {
    use std::{io::Cursor, sync::atomic::AtomicBool, time::Duration};

    use bootvine_android::boot_events::AndroidEvent;

    use super::{bounded_live_event_channel, read_logcat_stream_with_clock};

    let mut payload = Vec::new();
    payload.extend_from_slice(b"12.000 1000 100 100 I VendorTag: garbage \xff\xfe\xfd bytes\n");
    payload
        .extend_from_slice(b"13.250 1000 1234 1234 I SystemServiceManager: Starting phase 500\n");

    let (tx, rx) = bounded_live_event_channel(64);
    let stop = AtomicBool::new(false);
    let mut reader = Cursor::new(payload);
    let keep_going =
        read_logcat_stream_with_clock(&mut reader, &tx, true, &stop, || Duration::from_secs(20));
    assert!(keep_going);

    let mut events = Vec::new();
    while let Some(ev) = rx.try_recv() {
        events.push(ev);
    }
    assert_eq!(
        events,
        vec![AndroidEvent::BootPhase {
            at: Duration::from_millis(13_250),
            phase: 500,
        }]
    );
}

#[test]
fn live_logcat_stream_rebases_clock_jump_before_synthesizing_boot_report() {
    use std::{io::Cursor, sync::atomic::AtomicBool, time::Duration};

    use bootvine_android::{boot_report::CaptureMode, synthesizer::AndroidBootSynthesizer};
    use bootvine_screen::boot_model::boot_origin::{BootOrigin, BootedGeneration, SystemName};

    use super::{bounded_live_event_channel, read_logcat_stream_with_clock};

    // Simulates OnePlus 13 (CPH2653) cold boot where time_daemon steps CLOCK_REALTIME
    // mid-boot after logcat -v monotonic already cached its initial conversion offset.
    let stream = "\
     5.964  1000  1985  1985 I boot_progress_preload_start: 5964
     6.873  1000  1985  1985 I boot_progress_preload_end: 6873
1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices
1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig
1793960237.417  1000  3657  3657 D SystemServerTiming: StartPackageManagerService
1793960237.536  1000  3657  3657 I boot_progress_pms_system_scan_start: 10036
1793960238.704  1000  3657  3657 I boot_progress_pms_scan_end: 11204
1793960238.975  1000  3657  3657 V SystemServerTiming: StartPackageManagerService took to complete: 1558ms
1793960241.870  1000  3657  3657 I boot_progress_ams_ready: 14370
1793960245.073  1000  3657  3657 I sf_stop_bootanim: 17573
";
    let mut clock_ticks = [
        Duration::from_millis(9_440),
        Duration::from_millis(9_444),
        Duration::from_millis(9_919),
        Duration::from_millis(11_477),
    ]
    .into_iter();
    let (tx, rx) = bounded_live_event_channel(64);
    let stop = AtomicBool::new(false);
    let mut reader = Cursor::new(stream.as_bytes());
    let keep_going = read_logcat_stream_with_clock(&mut reader, &tx, true, &stop, || {
        clock_ticks.next().unwrap_or(Duration::from_secs(15))
    });
    assert!(keep_going);

    let mut synth = AndroidBootSynthesizer::new();
    let _ = synth.opening_changes();
    while let Some(event) = rx.try_recv() {
        let _ = synth.ingest(event);
    }

    let origin = BootOrigin {
        host: "OnePlus 13 (CPH2653)".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "ColorOS 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
        kernel: "Linux 6.6".to_owned(),
    };
    let report = synth.build_report(
        &origin,
        CaptureMode::LiveTmpfs,
        "boot-clock-jump".to_owned(),
        Duration::from_millis(250),
    );
    assert_eq!(report.total_ms, 17_573);
    assert_eq!(report.stage1_ms, 9_440);
    assert_eq!(report.stage2_ms, 17_573 - 9_440);
    let switch_root = report
        .milestones
        .iter()
        .find(|ms| ms.id == "switch_root")
        .expect("switch_root milestone present");
    assert_eq!(switch_root.at_ms, 9_440);
    let pms = report
        .nodes
        .iter()
        .find(|node| node.unit == "timing-StartPackageManagerService.service")
        .expect("rebased PMS timing node present");
    assert_eq!(pms.started_ms, 9_919);
    assert_eq!(pms.finished_ms, 11_477);
    assert_eq!(pms.duration_ms, 1_558);
}

#[test]
fn bounded_line_reader_and_event_queue_cap_memory_and_preserve_milestones() {
    use std::{io::Cursor, sync::atomic::AtomicBool, time::Duration};

    use bootvine_android::boot_events::AndroidEvent;

    use super::{
        MAX_STREAM_LINE_BYTES, bounded_live_event_channel, read_bounded_line,
        read_logcat_stream_with_clock,
    };

    // 1. Overlong 200 KiB line is capped at MAX_STREAM_LINE_BYTES and drains cleanly to '\n'.
    let mut overlong = vec![b'A'; 200 * 1024];
    overlong.push(b'\n');
    overlong
        .extend_from_slice(b"14.500 1000 1234 1234 I SystemServiceManager: Starting phase 600\n");
    let mut cursor = Cursor::new(overlong.as_slice());
    let mut line_buf = Vec::new();
    let consumed = read_bounded_line(&mut cursor, &mut line_buf, MAX_STREAM_LINE_BYTES)
        .expect("read overlong line");
    assert_eq!(consumed, 200 * 1024 + 1);
    assert_eq!(line_buf.len(), MAX_STREAM_LINE_BYTES);

    // 2. Full logcat reader survives the 200 KiB line and still parses the subsequent BootPhase.
    let (tx, rx) = bounded_live_event_channel(4);
    let stop = AtomicBool::new(false);
    let mut stream_reader = Cursor::new(overlong);
    assert!(read_logcat_stream_with_clock(
        &mut stream_reader,
        &tx,
        true,
        &stop,
        || Duration::from_secs(20),
    ));
    assert_eq!(
        rx.try_recv(),
        Some(AndroidEvent::BootPhase {
            at: Duration::from_millis(14_500),
            phase: 600,
        })
    );

    // 3. Flooding low-priority events never blocks, counts drops, and preserves high-priority events.
    let (flood_tx, flood_rx) = bounded_live_event_channel(4);
    for idx in 0_u64..20 {
        assert!(flood_tx.send_event(AndroidEvent::SystemTimingBegin {
            at: Duration::from_millis(idx),
            tag: format!("Spam{idx}"),
            tid: 1,
        }));
    }
    let milestone = AndroidEvent::BootPhase {
        at: Duration::from_secs(15),
        phase: 1000,
    };
    assert!(flood_tx.send_event(milestone.clone()));
    assert_eq!(flood_rx.take_dropped_count(), 16);

    let mut drained = Vec::new();
    while let Some(ev) = flood_rx.try_recv() {
        drained.push(ev);
    }
    assert_eq!(drained.len(), 5);
    assert_eq!(drained.last(), Some(&milestone));

    let ordinary = AndroidEvent::SystemTimingBegin {
        at: Duration::from_secs(16),
        tag: "AfterDrain".to_owned(),
        tid: 1,
    };
    for _ in 0..4 {
        assert!(flood_tx.send_event(ordinary.clone()));
    }
    assert_eq!(flood_rx.take_dropped_count(), 0);
    drop(flood_rx);
    assert!(!flood_tx.send_event(ordinary));
    assert!(!flood_tx.send_event(milestone));
}

#[test]
fn reserved_boot_completion_cannot_hide_an_earlier_queued_failure() {
    use std::time::Duration;

    use bootvine_android::{
        boot_events::AndroidEvent,
        boot_report::{CaptureMode, TimeSource},
        synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::boot_origin::BootOrigin;

    use super::bounded_live_event_channel;

    let (tx, rx) = bounded_live_event_channel(1);
    assert!(tx.send_event(AndroidEvent::SystemFailure {
        at: Duration::from_secs(11),
        unit: "com.android.server.EarlyService".to_owned(),
        reason: "startup failure".to_owned(),
        log_line: "failed to start".to_owned(),
    }));
    assert!(tx.send_event(AndroidEvent::BootCompleted {
        at: Duration::from_secs(20),
        source: TimeSource::EventLog,
    }));
    assert_eq!(rx.take_dropped_count(), 0);

    let mut synth = AndroidBootSynthesizer::new();
    let _ = synth.opening_changes();
    while let Some(event) = rx.try_recv() {
        let _ = synth.ingest(event);
    }
    let report = synth.build_report(
        &BootOrigin::default(),
        CaptureMode::LiveTmpfs,
        "queue-backpressure".to_owned(),
        Duration::ZERO,
    );
    assert_eq!(report.total_ms, 20_000);
    assert_eq!(report.failure_count, 1);
    assert_eq!(report.first_failure.expect("queued failure").at_ms, 11_000);
}

#[test]
fn persists_live_report_only_when_boot_completed() {
    use bootvine_screen::boot_model::BootProgress;

    use super::should_persist_live_report;

    assert!(!should_persist_live_report(BootProgress::InProgress, false));
    assert!(should_persist_live_report(BootProgress::InProgress, true));
    assert!(should_persist_live_report(BootProgress::Finished, false));
    assert!(should_persist_live_report(BootProgress::Finished, true));
}

#[test]
fn surface_handshake_enforces_timeout_and_skips_noise_lines() {
    use std::{
        io::ErrorKind,
        path::Path,
        process::{Command, Stdio},
        time::Duration,
    };

    use super::{SurfaceHostProcess, await_surface_handshake, spawn_surface_stdout_reader};

    if !Path::new("/bin/sh").exists() {
        return;
    }

    // Silent child must time out and be killed/reaped.
    let mut slow_child = Command::new("/bin/sh")
        .args(["-c", "sleep 5"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn sleep");
    let slow_stdout = slow_child.stdout.take().expect("stdout");
    let slow_stdin = slow_child.stdin.take();
    let mut slow_proc = SurfaceHostProcess {
        child: slow_child,
        stdin: slow_stdin,
        fade_out_ms: 0,
        exited: false,
    };
    let slow_rx = spawn_surface_stdout_reader(slow_stdout);
    let err = await_surface_handshake(&mut slow_proc, &slow_rx, Duration::from_millis(80), false)
        .expect_err("silent child should time out");
    assert_eq!(err.kind(), ErrorKind::TimedOut);
    assert!(slow_proc.exited);

    // Child emitting invalid UTF-8 noise before GRID handshake should succeed.
    let mut noisy_child = Command::new("/bin/sh")
        .args([
            "-c",
            "printf 'noise \\377\\376\\nGRID 72 44 1\\n'; cat >/dev/null",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn noisy handshake");
    let noisy_stdout = noisy_child.stdout.take().expect("stdout");
    let noisy_stdin = noisy_child.stdin.take();
    let mut noisy_proc = SurfaceHostProcess {
        child: noisy_child,
        stdin: noisy_stdin,
        fade_out_ms: 0,
        exited: false,
    };
    let noisy_rx = spawn_surface_stdout_reader(noisy_stdout);
    let grid = await_surface_handshake(&mut noisy_proc, &noisy_rx, Duration::from_secs(2), false)
        .expect("handshake should succeed after non-UTF-8 noise");
    assert_eq!(grid, (72, 44, true));
    noisy_proc.close_gracefully();
    assert!(noisy_proc.exited);
}

#[test]
fn surface_send_frame_times_out_and_kills_hung_child_when_pipe_fills() {
    use std::{
        io::ErrorKind,
        path::Path,
        process::{Command, Stdio},
        time::Duration,
    };

    use bootvine_android::monotonic_clock::monotonic_now;

    use super::{SurfaceHostProcess, set_fd_nonblocking};

    if !Path::new("/bin/sh").exists() {
        return;
    }

    let mut hung_child = Command::new("/bin/sh")
        .args(["-c", "exec sleep 30"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn hung child");
    let hung_stdin = hung_child.stdin.take().expect("stdin");
    set_fd_nonblocking(&hung_stdin).expect("set stdin nonblocking");
    let mut proc = SurfaceHostProcess {
        child: hung_child,
        stdin: Some(hung_stdin),
        fade_out_ms: 2000,
        exited: false,
    };

    let chunk = vec![0xAB_u8; 65_536];
    let started = monotonic_now();
    let mut timed_out_err = None;
    for _ in 0..32 {
        if let Err(err) = proc.send_frame_with_timeout(&chunk, Duration::from_millis(80)) {
            timed_out_err = Some(err);
            break;
        }
    }
    let elapsed = monotonic_now()
        .checked_sub(started)
        .unwrap_or(Duration::ZERO);

    let err = timed_out_err.expect("writing to unresponsive pipe must time out");
    assert_eq!(err.kind(), ErrorKind::TimedOut);
    assert!(
        elapsed < Duration::from_secs(2),
        "send_frame_with_timeout blocked too long: {elapsed:?}"
    );
    assert!(
        proc.exited,
        "hung SurfaceHost child must be killed and reaped"
    );

    // Subsequent graceful close must return immediately without waiting fade_out_ms + 800ms.
    let close_start = monotonic_now();
    proc.close_gracefully();
    let close_elapsed = monotonic_now()
        .checked_sub(close_start)
        .unwrap_or(Duration::ZERO);
    assert!(close_elapsed < Duration::from_millis(100));
}

#[test]
fn preview_distinguishes_broken_frame_pipe_from_normal_shutdown() {
    use std::{
        io::ErrorKind,
        path::Path,
        process::{Command, Stdio},
        time::Duration,
    };

    use bootvine_android::android_config::FullAndroidConfig;
    use bootvine_screen::boot_model::boot_origin::BootOrigin;

    use super::{replay::drive_preview, surface_host::SurfaceSession};

    if !Path::new("/bin/sh").exists() {
        return;
    }

    let cfg = FullAndroidConfig::parse_toml_str("[timing]\nkeep-final-frame-for = \"0ms\"\n");
    let run = |script: &str| {
        let child = Command::new("/bin/sh")
            .args(["-c", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("spawn mock SurfaceHost");
        let surface = SurfaceSession::from_child(child, &cfg, Duration::from_secs(2), false)
            .expect("mock SurfaceHost handshake");
        drive_preview(&cfg, &BootOrigin::default(), &[], Duration::ZERO, surface)
    };

    // Closing the read end before GRID makes the first write fail without a race.
    let err = run("exec 0<&-; printf 'GRID 68 24 1\n'; exec sleep 5")
        .expect_err("preview must propagate frame write failures");
    assert_eq!(err.kind(), ErrorKind::BrokenPipe);
    run("printf 'GRID 68 24 1\n'; exec cat >/dev/null").expect("normal preview shutdown");
}

#[test]
fn build_synth_options_allows_clearing_ignored_failures() {
    use bootvine_android::android_config::FullAndroidConfig;

    use super::build_synth_options;

    let default_opts = build_synth_options(&FullAndroidConfig::default());
    assert!(default_opts.ignored_failures.is_empty());

    let explicit_cfg = FullAndroidConfig::parse_toml_str(
        "[android]\nignored-failures = [\"wifisar\", \"catSuspendMode\"]\n",
    );
    let explicit_opts = build_synth_options(&explicit_cfg);
    assert!(explicit_opts.ignored_failures.contains("wifisar"));
    assert!(explicit_opts.ignored_failures.contains("catSuspendMode"));
    assert_eq!(explicit_opts.ignored_failures.len(), 2);

    let cleared_cfg = FullAndroidConfig::parse_toml_str("[android]\nignored-failures = []\n");
    let cleared_opts = build_synth_options(&cleared_cfg);
    assert!(cleared_opts.ignored_failures.is_empty());
}

#[test]
fn bulk_getprop_parsers_and_incremental_vendor_probe_cursor_work() {
    use std::{env, fs, io::Write as _, process::id as current_pid};

    use bootvine_android::boot_events::parse_phoenix_line;

    use super::{
        VendorProbeCursor, is_bootanim_started_or_finished_in_props,
        is_sys_boot_completed_in_props, is_zygote_running_in_props, poll_incremental_file,
    };

    let props = "\
[init.svc.zygote]: [running]
[init.svc.bootanim]: [stopped]
[dev.bootcomplete]: [1]
[service.bootanim.exit]: [1]
";
    assert!(is_zygote_running_in_props(props));
    assert!(is_bootanim_started_or_finished_in_props(props));
    assert!(is_sys_boot_completed_in_props(props));
    assert!(!is_sys_boot_completed_in_props(
        "[sys.boot_completed]: [0]\n"
    ));

    let base = env::temp_dir().join(format!("bootvine-probe-cursor-{}", current_pid()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).expect("create temp dir");

    let mut missing_cursor = VendorProbeCursor::default();
    assert!(
        poll_incremental_file(
            &base.join("nonexistent"),
            &mut missing_cursor,
            parse_phoenix_line
        )
        .is_empty()
    );
    assert!(missing_cursor.missing);

    let probe_file = base.join("phoenix");
    fs::write(
        &probe_file,
        b"bad \xff\xfe prefix\n1200.000000 : 1-init : STAGE_ANDROID_SYSTEMSERVER_INIT_START\n",
    )
    .expect("write initial phoenix");
    let mut cursor = VendorProbeCursor::default();
    let first = poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line);
    assert_eq!(first.len(), 1);
    assert!(cursor.byte_offset > 0);

    // Unchanged file yields zero events without re-parsing.
    assert!(poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line).is_empty());

    // Appended line yields only the new event.
    let mut handle = fs::OpenOptions::new()
        .append(true)
        .open(&probe_file)
        .expect("open append");
    handle
        .write_all(b"2400.000000 : 1-init : STAGE_ANDROID_PMS_SCAN_START\n")
        .expect("append second line");
    let second = poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line);
    assert_eq!(second.len(), 1);

    let _ = fs::remove_dir_all(&base);
}

#[test]
fn offline_root_prefix_preserves_slow_boot_lenient_logs_and_basic_stage_two() {
    use std::{env, fs, process::id as current_pid, time::Duration};

    use bootvine_android::android_config::FullAndroidConfig;

    use super::{build_reconstructed_report_json, collect_recorded_boot_events};

    let root = env::temp_dir().join(format!("bootvine-offline-root-{}", current_pid()));
    let _ = fs::remove_dir_all(&root);
    let ksu_log = root.join("data/adb/ksu/log");
    fs::create_dir_all(&ksu_log).expect("create offline fixture dir");
    fs::write(
        ksu_log.join("dmesg.log"),
        b"<6>[    1.000000] bad \xff\xfe bytes\n<6>[   55.000000] init: starting service 'surfaceflinger'...\n",
    )
    .expect("write lenient dmesg");

    let cfg = FullAndroidConfig::parse_toml_str("[android]\nmax-live-seconds = 120\n");
    let (origin, events, max_ts) = collect_recorded_boot_events(&root, &cfg);
    // Must not leak host kernel release or host props when files are missing.
    assert_eq!(origin.kernel, "Linux");
    assert!(max_ts >= Duration::from_secs(55));
    assert!(
        events
            .iter()
            .any(|ev| ev.timestamp() == Some(Duration::from_secs(55)))
    );

    let basic_cfg = FullAndroidConfig::parse_toml_str("[android]\nedition-mode = \"basic\"\n");
    let report_json = build_reconstructed_report_json(&root, &basic_cfg);
    assert!(report_json.contains("\"boot_id\": \"unknown\""));
    assert!(report_json.contains("basic-framework-services.service"));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn skips_unchanged_diff_packets_until_keepalive_interval() {
    use std::time::Duration;

    use bootvine_android::frame_protocol::FRAME_MAGIC;

    use super::should_send_frame_packet;

    let mut unchanged_diff = Vec::with_capacity(13);
    unchanged_diff.extend_from_slice(&FRAME_MAGIC);
    unchanged_diff.extend_from_slice(&68u16.to_be_bytes());
    unchanged_diff.extend_from_slice(&40u16.to_be_bytes());
    unchanged_diff.push(0); // full_clear = false
    unchanged_diff.extend_from_slice(&0u32.to_be_bytes()); // dirty_count = 0

    assert!(should_send_frame_packet(
        false,
        &unchanged_diff,
        Duration::from_millis(16),
        None
    ));
    assert!(!should_send_frame_packet(
        true,
        &unchanged_diff,
        Duration::from_millis(120),
        Some(Duration::from_millis(100))
    ));
    assert!(should_send_frame_packet(
        true,
        &unchanged_diff,
        Duration::from_millis(400),
        Some(Duration::from_millis(100))
    ));

    let mut dirty_pkt = unchanged_diff.clone();
    dirty_pkt.push(0); // > 13 bytes
    assert!(should_send_frame_packet(
        true,
        &dirty_pkt,
        Duration::from_millis(116),
        Some(Duration::from_millis(100))
    ));
}

#[test]
fn wait_for_display_manager_holds_until_bootanim_exits_or_timeout() {
    use std::time::Duration;

    use super::{is_bootanim_exited_in_props, should_exit_after_boot_finished};

    let keep_final = Duration::from_secs(2);
    let wait_dm = Duration::from_secs(5);

    // Must always hold at least keep_final_frame_for even if bootanim already exited.
    assert!(!should_exit_after_boot_finished(
        Duration::from_millis(1500),
        keep_final,
        wait_dm,
        true
    ));
    // Once bootanim exited and keep_final_frame_for elapsed, exit immediately.
    assert!(should_exit_after_boot_finished(
        Duration::from_secs(2),
        keep_final,
        wait_dm,
        true
    ));
    // If bootanim is still running, keep holding past keep_final_frame_for...
    assert!(!should_exit_after_boot_finished(
        Duration::from_secs(3),
        keep_final,
        wait_dm,
        false
    ));
    // ...until wait_for_display_manager expires.
    assert!(should_exit_after_boot_finished(
        Duration::from_secs(5),
        keep_final,
        wait_dm,
        false
    ));

    assert!(is_bootanim_exited_in_props(
        "[init.svc.bootanim]: [stopped]\n"
    ));
    assert!(is_bootanim_exited_in_props(
        "[service.bootanim.exit]: [1]\n"
    ));
    assert!(!is_bootanim_exited_in_props(
        "[init.svc.bootanim]: [running]\n"
    ));
}

#[test]
fn deadline_frame_pacing_and_cached_render_buffers_work() {
    use std::time::Duration;

    use bootvine_android::{
        android_config::FullAndroidConfig, android_vocabulary::android_vocabulary,
        boot_events::AndroidEvent, frame_protocol::decode_frame_packet,
        synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::{
        BootJobs, Phase,
        boot_origin::{BootOrigin, BootedGeneration, SystemName},
    };

    use super::{CachedRenderState, advance_frame_deadline};

    let interval = Duration::from_millis(16);
    let (sleep_on_time, next_on_time) = advance_frame_deadline(
        Duration::from_millis(116),
        Duration::from_millis(104),
        interval,
    );
    assert_eq!(sleep_on_time, Duration::from_millis(12));
    assert_eq!(next_on_time, Duration::from_millis(132));

    let (sleep_overrun, next_overrun) = advance_frame_deadline(
        Duration::from_millis(116),
        Duration::from_millis(140),
        interval,
    );
    assert_eq!(sleep_overrun, Duration::ZERO);
    assert_eq!(next_overrun, Duration::from_millis(156));

    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    let origin = BootOrigin {
        host: "Phone (ModelX)".to_owned(),
        system: SystemName::OsRelease {
            pretty_name: "Android 16".to_owned(),
        },
        generation: BootedGeneration::Unknown,
        kernel: "Linux 6.6".to_owned(),
    };
    let cfg = FullAndroidConfig::default();
    let colors = cfg.resolved_colors();
    let mut cache = CachedRenderState::new(&origin, cfg.display.style, 68, 24, true);

    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_secs(1), 1));
    let first_decoded = decode_frame_packet(cache.packet()).expect("valid first frame");
    assert!(first_decoded.full_clear);
    cache.commit_sent();

    // Same generation & same 100ms bucket short-circuits without running BootView::render.
    assert!(!cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(1050), 1));
    let short_circuited = decode_frame_packet(cache.packet()).expect("valid short-circuit frame");
    assert!(!short_circuited.full_clear);
    assert!(short_circuited.cells.is_empty());

    // Keepalive commit after a short-circuited frame must not corrupt previous_buffer;
    // advancing to the next 100ms bucket re-renders only the timer delta cells (1.0s -> 1.1s).
    cache.commit_sent();
    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(1120), 1));
    let next_bucket_decoded = decode_frame_packet(cache.packet()).expect("valid next bucket frame");
    assert!(!next_bucket_decoded.full_clear);
    assert!(!next_bucket_decoded.cells.is_empty());
    assert!(next_bucket_decoded.cells.len() < first_decoded.cells.len());
    cache.commit_sent();

    // Generation change triggers a real re-render even inside the same 100ms time bucket.
    for change in synth.ingest(AndroidEvent::NativeServiceStarting {
        at: Duration::from_millis(1120),
        name: "ueventd".to_owned(),
    }) {
        state.update(change);
    }
    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(1150), 2));
    let dirty_decoded = decode_frame_packet(cache.packet()).expect("valid generation diff");
    assert!(!dirty_decoded.full_clear);
    assert!(!dirty_decoded.cells.is_empty());
    cache.commit_sent();

    // A -> B -> A resize notifications coalesce to the original grid dimensions.
    cache.reset_for_grid(&origin, cfg.display.style, 68, 24, true);
    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(1150), 2));
    let restored = decode_frame_packet(cache.packet()).expect("valid restored grid");
    assert!(restored.full_clear);
    assert!(!restored.cells.is_empty());
    cache.commit_sent();

    cache.reset_diff();
    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_secs(1), 2));
    assert!(
        decode_frame_packet(cache.packet())
            .expect("valid reset frame")
            .full_clear
    );
}

#[test]
fn cached_and_offline_frames_follow_stage_handoff_ahead_of_the_clock() {
    use std::time::Duration;

    use bootvine_android::{
        android_config::FullAndroidConfig, android_vocabulary::android_vocabulary,
        boot_events::extract_boot_origin, synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::{BootJobs, Phase};
    use ratatui_core::buffer::Cell;

    let mut state = BootJobs::new(Phase::Initrd, &android_vocabulary());
    let mut synth = AndroidBootSynthesizer::new();
    let handoff = Duration::from_secs(8);
    for change in synth.opening_changes() {
        state.update(change);
    }
    for change in synth.advance_basic_stage_two(handoff) {
        state.update(change);
    }

    let origin = extract_boot_origin("[ro.product.model]: [Phone]", "6.6");
    let cfg = FullAndroidConfig::default();
    let colors = cfg.resolved_colors();
    let glyphs = super::glyphs_for(cfg.display.style, true);
    let render =
        |now| super::render_frame_buffer(&state, &origin, &cfg, colors, &glyphs, now, (72, 24));
    let early = Duration::from_secs(7);
    let buffer = render(early);
    assert_eq!(buffer, render(handoff));
    let text: String = buffer.content.iter().map(Cell::symbol).collect();
    assert!(text.contains("Android Framework"));

    let mut cache = super::CachedRenderState::new(&origin, cfg.display.style, 72, 24, true);
    assert!(cache.render_diff_for(&state, &cfg, colors, early, 1));
    cache.commit_sent();
    assert!(!cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(7500), 1));
    assert!(!cache.render_diff_for(&state, &cfg, colors, handoff, 1));
    assert!(cache.render_diff_for(&state, &cfg, colors, Duration::from_millis(8100), 1));
}

#[test]
fn build_surface_host_command_removes_ld_preload_when_sanitized_empty() {
    use std::{ffi::OsStr, path::Path};

    use bootvine_android::android_config::FullAndroidConfig;

    use super::{ZygoteRuntimeEnv, build_surface_host_command};

    let cfg = FullAndroidConfig::default();
    let empty_env = ZygoteRuntimeEnv {
        ld_preload: None,
        ld_library_path: None,
        fallback_vars: Vec::new(),
    };
    let cmd_cleared = build_surface_host_command(Path::new("/tmp/mod"), &cfg, &empty_env);
    let cleared_preload = cmd_cleared
        .get_envs()
        .find(|(k, _)| *k == OsStr::new("LD_PRELOAD"));
    assert_eq!(cleared_preload, Some((OsStr::new("LD_PRELOAD"), None)));

    let set_env = ZygoteRuntimeEnv {
        ld_preload: Some("/system/lib64/libtest.so".to_owned()),
        ld_library_path: None,
        fallback_vars: Vec::new(),
    };
    let cmd_set = build_surface_host_command(Path::new("/tmp/mod"), &cfg, &set_env);
    let set_preload = cmd_set
        .get_envs()
        .find(|(k, _)| *k == OsStr::new("LD_PRELOAD"));
    assert_eq!(
        set_preload,
        Some((
            OsStr::new("LD_PRELOAD"),
            Some(OsStr::new("/system/lib64/libtest.so"))
        ))
    );
}

#[test]
fn append_recorded_logcat_filters_events_beyond_max_window() {
    use std::{env, fs, process::id as current_pid, time::Duration};

    use bootvine_android::android_config::FullAndroidConfig;

    use super::collect_recorded_boot_events;

    let root = env::temp_dir().join(format!("bootvine-logcat-window-{}", current_pid()));
    let _ = fs::remove_dir_all(&root);
    let ksu_log = root.join("data/adb/ksu/log");
    fs::create_dir_all(&ksu_log).expect("create logcat fixture dir");
    fs::write(
        ksu_log.join("logcat.log"),
        "\
01-01 00:00:10.000  1000  1000 I boot_progress_start: 10000
01-01 00:00:15.000  1000  1000 I boot_progress_system_run: 15000
01-01 00:01:40.000  1000  1000 I boot_progress_ams_ready: 100000
",
    )
    .expect("write logcat fixture");

    let cfg = FullAndroidConfig::parse_toml_str("[android]\nmax-live-seconds = 30\n");
    let (_origin, events, max_ts) = collect_recorded_boot_events(&root, &cfg);
    let _ = fs::remove_dir_all(&root);

    assert!(
        events
            .iter()
            .any(|ev| ev.timestamp() == Some(Duration::from_secs(15))),
        "in-window logcat events must be preserved"
    );
    assert!(
        events.iter().all(|ev| ev
            .timestamp()
            .is_none_or(|ts| ts <= Duration::from_secs(30))),
        "all logcat events must be bounded by max_live_seconds"
    );
    assert!(max_ts <= Duration::from_secs(30));
}

#[test]
fn single_instance_guard_enforces_flock_and_cleans_only_own_pid() {
    use std::{env, fs, process::id as current_pid};

    use super::SingleInstanceGuard;

    let dir = env::temp_dir().join(format!("bootvine-flock-test-{}", current_pid()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create lock dir");
    let lock_path = dir.join(".bootvine.flock");
    let pid_path = dir.join("bootvine.pid");

    {
        let guard = SingleInstanceGuard::try_acquire(&lock_path, &pid_path).expect("acquire lock");
        assert_eq!(
            fs::read_to_string(&pid_path)
                .expect("pid written by SingleInstanceGuard")
                .trim(),
            current_pid().to_string()
        );
        assert!(
            SingleInstanceGuard::try_acquire(&lock_path, &pid_path).is_none(),
            "second non-blocking flock acquire must fail while held"
        );
        drop(guard);
    }
    assert!(
        !pid_path.exists(),
        "dropping guard must remove pid file matching own pid"
    );

    {
        let guard =
            SingleInstanceGuard::try_acquire(&lock_path, &pid_path).expect("reacquire lock");
        fs::write(&pid_path, "999999\n").expect("write foreign pid");
        drop(guard);
    }
    assert!(
        pid_path.exists(),
        "dropping guard must not remove pid file owned by another pid"
    );

    let missing_dir_lock = dir.join("missing-parent/.bootvine.flock");
    let fallback_guard = SingleInstanceGuard::try_acquire(&missing_dir_lock, &pid_path)
        .expect("unwritable lock directory should gracefully proceed without flock");
    assert_eq!(
        fs::read_to_string(&pid_path)
            .expect("foreign pid preserved")
            .trim(),
        "999999",
        "lockless fallback must not overwrite foreign pid file"
    );
    let second_fallback = SingleInstanceGuard::try_acquire(&missing_dir_lock, &pid_path)
        .expect("unwritable lock directory does not contend on flock");
    drop(second_fallback);
    drop(fallback_guard);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn live_loop_renders_finished_frame_before_zero_hold_exit_and_caps_preview() {
    use std::time::Duration;

    use bootvine_android::android_config::FullAndroidConfig;
    use bootvine_screen::boot_model::BootProgress;

    use super::{preview_wall_clock_limit, should_exit_live_loop_after_render};

    assert!(
        !should_exit_live_loop_after_render(
            BootProgress::Finished,
            false,
            Duration::ZERO,
            Duration::ZERO,
            Duration::ZERO,
            true,
        ),
        "must not exit before at least one Finished frame is rendered"
    );
    assert!(
        should_exit_live_loop_after_render(
            BootProgress::Finished,
            true,
            Duration::ZERO,
            Duration::ZERO,
            Duration::ZERO,
            true,
        ),
        "must exit immediately after rendering Finished frame when keep_final_frame_for is 0ms"
    );

    let max_cfg = FullAndroidConfig::parse_toml_str(
        "[android]\nmax-live-seconds = 300\n[timing]\nkeep-final-frame-for = \"60s\"\n",
    );
    assert_eq!(preview_wall_clock_limit(&max_cfg), Duration::from_secs(180));

    let short_cfg = FullAndroidConfig::parse_toml_str(
        "[android]\nmax-live-seconds = 40\n[timing]\nkeep-final-frame-for = \"5s\"\n",
    );
    assert_eq!(
        preview_wall_clock_limit(&short_cfg),
        Duration::from_secs(75)
    );
}

#[test]
fn wait_for_surfaceflinger_distinguishes_ready_boot_completed_and_timeout() {
    use std::{cell::Cell, time::Duration};

    use super::{SurfaceWait, wait_for_surfaceflinger_ready_with};

    let boot_done = wait_for_surfaceflinger_ready_with(
        Duration::from_secs(10),
        || Duration::from_secs(1),
        || "[sys.boot_completed]: [1]\n".to_owned(),
        || false,
        || false,
        |_| {},
    );
    assert_eq!(boot_done, SurfaceWait::BootCompleted);

    let ready = wait_for_surfaceflinger_ready_with(
        Duration::from_secs(10),
        || Duration::from_secs(1),
        || "[init.svc.surfaceflinger]: [running]\n[init.svc.bootanim]: [running]\n".to_owned(),
        || true,
        || panic!("sf_binder_registered should be skipped when bootanim is running"),
        |_| {},
    );
    assert_eq!(ready, SurfaceWait::Ready);

    let sf_clock = Cell::new(Duration::from_secs(0));
    let binder_calls = Cell::new(0_u32);
    let fallback_ready = wait_for_surfaceflinger_ready_with(
        Duration::from_secs(10),
        || sf_clock.get(),
        || "[init.svc.surfaceflinger]: [running]\n".to_owned(),
        || true,
        || {
            binder_calls.set(binder_calls.get() + 1);
            true
        },
        |d| sf_clock.set(sf_clock.get().checked_add(d).unwrap_or(Duration::MAX)),
    );
    assert_eq!(fallback_ready, SurfaceWait::Ready);
    assert_eq!(binder_calls.get(), 1);
    assert!(sf_clock.get() >= Duration::from_millis(2500));

    let clock = Cell::new(Duration::from_secs(0));
    let timed_out = wait_for_surfaceflinger_ready_with(
        Duration::from_secs(2),
        || clock.get(),
        || "[sys.boot_completed]: [0]\n".to_owned(),
        || false,
        || false,
        |d| clock.set(clock.get().checked_add(d).unwrap_or(Duration::MAX)),
    );
    assert_eq!(timed_out, SurfaceWait::TimedOut);
}

#[test]
fn stage_two_prop_poll_skips_getprop_when_surface_state_active() {
    use std::time::Duration;

    use super::{StageTwoPropPollMode, SurfaceBootState, decide_stage_two_prop_poll};

    let active_state = SurfaceBootState {
        boot_completed: false,
        bootanim_exited: false,
        received_any: true,
    };
    assert_eq!(
        decide_stage_two_prop_poll(
            Some((active_state, Duration::from_secs(5))),
            Duration::ZERO,
            Duration::from_secs(20),
        ),
        StageTwoPropPollMode::UseSurfaceState
    );

    let pending_state = SurfaceBootState::default();
    assert_eq!(
        decide_stage_two_prop_poll(
            Some((pending_state, Duration::from_secs(5))),
            Duration::ZERO,
            Duration::from_millis(6500),
        ),
        StageTwoPropPollMode::SkipWaitingForSurfaceState
    );
    assert_eq!(
        decide_stage_two_prop_poll(
            Some((pending_state, Duration::from_secs(5))),
            Duration::ZERO,
            Duration::from_secs(7),
        ),
        StageTwoPropPollMode::FallbackSingleKeyProps
    );
    assert_eq!(
        decide_stage_two_prop_poll(
            Some((pending_state, Duration::from_secs(5))),
            Duration::from_secs(7),
            Duration::from_millis(7500),
        ),
        StageTwoPropPollMode::SkipWaitingForSurfaceState
    );
    assert_eq!(
        decide_stage_two_prop_poll(None, Duration::ZERO, Duration::from_secs(5)),
        StageTwoPropPollMode::FallbackSingleKeyProps
    );
}

#[test]
fn read_recorded_log_text_ignores_empty_files_only_on_live_root() {
    use std::{env, fs, process::id as current_pid};

    use super::read_recorded_log_text;

    let path = env::temp_dir().join(format!("bootvine-empty-log-{}.log", current_pid()));
    fs::write(&path, b"   \n").expect("write empty log");

    assert_eq!(read_recorded_log_text(&path, true), None);
    assert_eq!(
        read_recorded_log_text(&path, false),
        Some("   \n".to_owned())
    );

    let _ = fs::remove_file(&path);
}

#[test]
fn surface_host_command_forwards_orientation_and_dump_text_adapts_landscape() {
    use std::path::Path;

    use bootvine_android::android_config::{DisplayOrientation, FullAndroidConfig};

    use super::{ZygoteRuntimeEnv, build_surface_host_command, resolve_dump_text_dimensions};

    let cfg =
        FullAndroidConfig::parse_toml_str("[display]\norientation = \"landscape\"\ncolumns = 68\n");
    assert_eq!(cfg.display.orientation, DisplayOrientation::Landscape);

    let cmd = build_surface_host_command(
        Path::new("/data/adb/modules/bootvine"),
        &cfg,
        &ZygoteRuntimeEnv::default(),
    );
    let args: Vec<&str> = cmd
        .get_args()
        .map(|a| a.to_str().expect("utf-8 arg"))
        .collect();
    let orient_pos = args
        .iter()
        .position(|&a| a == "--orientation")
        .expect("--orientation flag must be passed to SurfaceHost");
    assert_eq!(args.get(orient_pos + 1).copied(), Some("landscape"));

    let symbols = args
        .windows(2)
        .find(|pair| pair[0] == "--nerd-glyphs")
        .expect("SurfaceHost must check the entire glyph tier")[1];
    let decoded: Vec<_> = symbols
        .split(',')
        .map(|hex| u32::from_str_radix(hex, 16).expect("ASCII hex glyph"))
        .collect();
    assert!(decoded.windows(2).all(|pair| pair[0] < pair[1]));
    let nerd = cfg.display.style.glyphs(true);
    assert!(
        nerd.drawn_symbols()
            .all(|c| decoded.contains(&u32::from(c)))
    );

    assert_eq!(resolve_dump_text_dimensions(&cfg.display), (106, 34));
    let portrait_cfg =
        FullAndroidConfig::parse_toml_str("[display]\norientation = \"portrait\"\ncolumns = 68\n");
    assert_eq!(
        resolve_dump_text_dimensions(&portrait_cfg.display),
        (68, 40)
    );
}

#[test]
fn preview_jumping_past_boot_end_keeps_basic_stage_two_handoff_and_reports_real_exit_status() {
    use std::{
        path::Path,
        process::{Command, Stdio},
        thread,
        time::Duration,
    };

    use bootvine_android::{
        android_vocabulary::android_vocabulary,
        boot_events::AndroidEvent,
        boot_report::{CaptureMode, TimeSource},
        synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::{
        BootJobs, BootProgress, Phase,
        boot_origin::{BootOrigin, BootedGeneration, SystemName},
    };

    use super::{SurfaceHostProcess, pump_preview_events};

    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.update(change);
    }
    let end = Duration::from_secs(16);
    let events = vec![AndroidEvent::BootCompleted {
        at: end,
        source: TimeSource::Fallback,
    }];
    let mut cursor = 0;
    let mut state_generation = 0_u64;
    // A stalled frame jumps simulated time straight past the end of the recorded boot.
    pump_preview_events(
        &events,
        &mut cursor,
        Duration::from_secs(20),
        end,
        &mut synth,
        &mut state,
        &mut state_generation,
    );
    assert_eq!(cursor, 1);
    assert!(state_generation > 0);
    assert_eq!(state.progress(), BootProgress::Finished);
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
        "boot-preview-jump".to_owned(),
        Duration::from_millis(250),
    );
    assert_eq!(report.total_ms, 16_000);
    assert_eq!(report.stage1_ms, 8_000);
    assert_eq!(report.stage2_ms, 8_000);

    if !Path::new("/bin/sh").exists() {
        return;
    }
    let mut child = Command::new("/bin/sh")
        .args(["-c", "exit 3"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .expect("spawn short-lived child");
    let stdin = child.stdin.take();
    thread::sleep(Duration::from_millis(300));
    let mut proc = SurfaceHostProcess {
        child,
        stdin,
        fade_out_ms: 0,
        exited: false,
    };
    let note = proc.kill_and_reap();
    assert!(proc.exited);
    assert!(
        note.contains('3'),
        "already-dead child must report its real exit status, got {note:?}"
    );
}

#[test]
fn incremental_probe_poll_waits_for_split_lines_and_accepts_stable_unterminated_tail() {
    use std::{env, fs, io::Write as _, process::id as current_pid};

    use bootvine_android::boot_events::parse_phoenix_line;

    use super::{VendorProbeCursor, poll_incremental_file};

    let base = env::temp_dir().join(format!("bootvine-probe-split-{}", current_pid()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).expect("create temp dir");
    let probe_file = base.join("phoenix");

    fs::write(
        &probe_file,
        b"1200.000000 : 1-init : STAGE_ANDROID_SYSTEMSERVER_INIT_START\n2400.000000 : 1-init : STAGE_ANDROID_PMS_SC",
    )
    .expect("write partial phoenix");
    let mut cursor = VendorProbeCursor::default();
    let first = poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line);
    assert_eq!(first.len(), 1, "split trailing line must be held back");

    // The writer finishes the line: it is parsed exactly once, in full.
    let mut handle = fs::OpenOptions::new()
        .append(true)
        .open(&probe_file)
        .expect("open append");
    handle.write_all(b"AN_START\n").expect("finish line");
    let second = poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line);
    assert_eq!(second.len(), 1);
    assert!(poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line).is_empty());

    // A tail without any newline that stays unchanged is consumed on the next poll.
    handle
        .write_all(b"3600.000000 : 1-init : STAGE_ANDROID_AMS_READY")
        .expect("append unterminated line");
    assert!(poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line).is_empty());
    let stable = poll_incremental_file(&probe_file, &mut cursor, parse_phoenix_line);
    assert_eq!(stable.len(), 1);

    let _ = fs::remove_dir_all(&base);
}

mod auto_column_layout {
    use std::time::Duration;

    use bootvine_android::{
        android_config::{ColumnLayout, FullAndroidConfig},
        android_vocabulary::android_vocabulary,
        boot_events::{AndroidEvent, ProbeSource, VendorMilestone},
        synthesizer::AndroidBootSynthesizer,
    };
    use bootvine_screen::boot_model::{
        BootJobs, Phase,
        boot_origin::{BootOrigin, BootedGeneration, SystemName},
    };

    fn render_auto_layout_text(state: &BootJobs, now: Duration, dims: (u16, u16)) -> String {
        let cfg = FullAndroidConfig::default();
        assert_eq!(cfg.display.column_layout, ColumnLayout::Auto);
        let colors = cfg.resolved_colors();
        let glyphs = super::super::glyphs_for(cfg.display.style, true);
        let origin = BootOrigin {
            host: "OnePlus 13 (CPH2653)".to_owned(),
            system: SystemName::OsRelease {
                pretty_name: "ColorOS 16".to_owned(),
            },
            generation: BootedGeneration::Unknown,
            kernel: "Linux 6.6.144-android15".to_owned(),
        };
        let buf =
            super::super::render_frame_buffer(state, &origin, &cfg, colors, &glyphs, now, dims);
        (0..buf.area.height)
            .map(|row| {
                (0..buf.area.width)
                    .map(|col| buf[(col, row)].symbol().to_owned())
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn switches_at_92_cols_in_stage_one() {
        let vocabulary = android_vocabulary();
        let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.update(change);
        }
        for ev in [
            AndroidEvent::ModuleDiscovered {
                id: "droidspaces".to_owned(),
                name: "Droidspaces".to_owned(),
            },
            AndroidEvent::NativeServiceStarting {
                at: Duration::from_millis(1_000),
                name: "servicemanager".to_owned(),
            },
            AndroidEvent::NativeServiceStarting {
                at: Duration::from_millis(1_200),
                name: "surfaceflinger".to_owned(),
            },
            AndroidEvent::VendorProbe {
                at: Duration::from_millis(1_500),
                milestone: VendorMilestone::MountAllStart,
                source: ProbeSource::EventLog,
            },
            AndroidEvent::VendorProbe {
                at: Duration::from_millis(1_700),
                milestone: VendorMilestone::FsCheckStart,
                source: ProbeSource::EventLog,
            },
            AndroidEvent::KsudExec {
                at: Duration::from_millis(2_000),
                pid: 1751,
            },
        ] {
            for change in synth.ingest(ev) {
                state.update(change);
            }
        }

        let now = Duration::from_millis(2_400);
        for compact_width in [85_u16, 91_u16] {
            let compact = render_auto_layout_text(&state, now, (compact_width, 36));
            assert!(
                !compact.contains("Kind") && !compact.contains("Description"),
                "ColumnLayout::Auto at cols={compact_width} must stay compact 2-column:\n{compact}"
            );
        }

        let multi = render_auto_layout_text(&state, now, (92, 36));
        for expected in [
            "Kind",
            "Description",
            "\u{f1b2} Scope",
            "\u{f0e8} Slice",
            "\u{f1e6} Socket",
            "\u{f07b} Mount",
            "\u{f013} Service",
            "Filesystem integrity check",
            "KernelSU stage hook runner",
            "Enabled Root module script",
            "Android Binder IPC",
            "SurfaceFlinger display",
        ] {
            assert!(
                multi.contains(expected),
                "missing {expected:?} in:\n{multi}"
            );
        }
        assert!(
            !multi.contains("Target"),
            "stage headings must not render Target leaf tag:\n{multi}"
        );
    }

    #[test]
    fn switches_at_92_cols_in_full_and_basic_stage_two() {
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
                at: Duration::from_millis(9_300),
                tag: "StartPackageManagerService".to_owned(),
                tid: 3744,
            },
            AndroidEvent::SystemServiceStarting {
                at: Duration::from_millis(9_400),
                class_name: "com.android.server.am.ActivityManagerService$Lifecycle".to_owned(),
                tid: 3800,
            },
            AndroidEvent::VendorProbe {
                at: Duration::from_millis(9_500),
                milestone: VendorMilestone::PmsSystemScanStart,
                source: ProbeSource::EventLog,
            },
        ] {
            for change in synth.ingest(ev) {
                state.update(change);
            }
        }

        let stage2_now = Duration::from_secs(10);
        for compact_width in [85_u16, 91_u16] {
            let compact = render_auto_layout_text(&state, stage2_now, (compact_width, 36));
            assert!(!compact.contains("Kind") && !compact.contains("Description"));
        }
        let stage2_multi = render_auto_layout_text(&state, stage2_now, (92, 36));
        for expected in [
            "Kind",
            "Description",
            "\u{f1b2} Scope",
            "\u{f013} Service",
            "SystemServer timed startup",
            "Android system service",
            "System & user package",
        ] {
            assert!(
                stage2_multi.contains(expected),
                "missing {expected:?} in:\n{stage2_multi}"
            );
        }
        assert!(
            !stage2_multi.contains("Target"),
            "stage headings must not render Target leaf tag:\n{stage2_multi}"
        );

        let mut basic_state = BootJobs::new(Phase::Initrd, &vocabulary);
        let mut basic_synth = AndroidBootSynthesizer::new();
        for change in basic_synth.opening_changes() {
            basic_state.update(change);
        }
        for change in basic_synth.advance_basic_stage_two(Duration::from_secs(8)) {
            basic_state.update(change);
        }
        for compact_width in [85_u16, 91_u16] {
            let compact = render_auto_layout_text(&basic_state, stage2_now, (compact_width, 16));
            assert!(!compact.contains("Kind") && !compact.contains("Description"));
        }
        let basic_multi = render_auto_layout_text(&basic_state, stage2_now, (92, 16));
        for expected in [
            "Kind",
            "Description",
            "\u{f013} Service",
            "Android framework &",
        ] {
            assert!(
                basic_multi.contains(expected),
                "missing {expected:?} in:\n{basic_multi}"
            );
        }
    }
}
