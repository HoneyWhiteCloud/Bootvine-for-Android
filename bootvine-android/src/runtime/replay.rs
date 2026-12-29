use std::{
    cmp::Ordering,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use bootvine_android::{
    android_config::{
        DisplayConfig, DisplayOrientation, FullAndroidConfig, compute_effective_columns,
    },
    android_vocabulary::android_vocabulary,
    boot_events::{
        AndroidEvent, extract_boot_origin_with_options, parse_boot_kpi_line, parse_bootprof_line,
        parse_boottime_properties, parse_kmsg_or_dmesg_line, parse_monotonic_logcat_lines,
        parse_phoenix_line, parse_wallclock_logcat_lines, supplement_props_from_partitions,
    },
    boot_report::{CaptureMode, TimeSource, format_snapshot_json},
    monotonic_clock::monotonic_now,
    synthesizer::AndroidBootSynthesizer,
};
use bootvine_screen::boot_model::{BootJobs, BootProgress, Phase, boot_origin::BootOrigin};

use super::{
    INSTANCE_LOCK_PATH, INSTANCE_PID_PATH, LIVE_REPORT_PATH, apply_state_change, boot_event_window,
    build_synth_options, log_live_milestone, read_kernel_boot_id_for, read_recorded_log_text,
    read_text_lenient,
    renderer::{
        CachedRenderState, apply_polled_grid_resize, glyphs_for, render_frame_buffer,
        resolve_runtime_colors, should_send_frame_packet, sleep_until_next_frame,
    },
    run_command_stdout,
    surface_host::{SurfaceSession, discover_zygote_runtime_env},
    watchers::{SingleInstanceGuard, discover_enabled_ksu_modules},
};

const PREVIEW_WALL_CLOCK_CAP: Duration = Duration::from_secs(180);

pub(super) fn preview_wall_clock_limit(cfg: &FullAndroidConfig) -> Duration {
    Duration::from_secs(cfg.android.max_live_seconds)
        .checked_add(cfg.screen.timing.keep_final_frame_for)
        .and_then(|d| d.checked_add(Duration::from_secs(30)))
        .map_or(PREVIEW_WALL_CLOCK_CAP, |d| d.min(PREVIEW_WALL_CLOCK_CAP))
}

fn append_recorded_vendor_probes(
    joined: impl Fn(&str) -> PathBuf,
    max_window: Duration,
    timed_events: &mut Vec<AndroidEvent>,
) -> Duration {
    let mut system_server_anchor = Duration::from_millis(9400);
    if let Some(phoenix_text) = read_text_lenient(&joined("proc/phoenix")) {
        for line in phoenix_text.lines() {
            if let Some(event) = parse_phoenix_line(line) {
                if let AndroidEvent::PhoenixStage { at, ref stage, .. } = event
                    && stage == "STAGE_ANDROID_SYSTEMSERVER_INIT_START"
                {
                    system_server_anchor = at;
                }
                if event.timestamp().is_some_and(|ts| ts <= max_window) {
                    timed_events.push(event);
                }
            }
        }
    }
    for (rel_path, parser) in [
        (
            "proc/bootprof",
            parse_bootprof_line as fn(&str) -> Option<AndroidEvent>,
        ),
        ("sys/kernel/boot_kpi/kpi_values", parse_boot_kpi_line),
    ] {
        if let Some(text) = read_text_lenient(&joined(rel_path)) {
            for line in text.lines() {
                if let Some(event) = parser(line)
                    && event.timestamp().is_some_and(|ts| ts <= max_window)
                {
                    timed_events.push(event);
                }
            }
        }
    }
    system_server_anchor
}

fn append_recorded_logcat(
    root_prefix: &Path,
    joined: impl Fn(&str) -> PathBuf,
    cfg: &FullAndroidConfig,
    system_server_anchor: Duration,
    timed_events: &mut Vec<AndroidEvent>,
) {
    let sources = cfg.android.effective_sources();
    let max_window = boot_event_window(cfg);
    let is_live_root = root_prefix == Path::new("/");
    if let Some(logcat_text) =
        read_recorded_log_text(&joined("data/adb/ksu/log/logcat.log"), is_live_root)
    {
        let parsed = parse_wallclock_logcat_lines(&logcat_text, system_server_anchor);
        timed_events.extend(parsed.into_iter().filter(|ev| {
            (sources.enable_vendor_probe || !matches!(ev, AndroidEvent::VendorProbe { .. }))
                && ev.timestamp().is_none_or(|ts| ts <= max_window)
        }));
    } else if is_live_root {
        let buffers = if sources.enable_vendor_probe {
            "main,system,events,crash"
        } else {
            "main,system,crash"
        };
        let live_dump = run_command_stdout(
            "/system/bin/logcat",
            &["-d", "-v", "monotonic", "-v", "uid", "-b", buffers],
        );
        let parsed = parse_monotonic_logcat_lines(&live_dump, system_server_anchor, max_window);
        timed_events.extend(parsed.into_iter().filter(|ev| {
            sources.enable_vendor_probe || !matches!(ev, AndroidEvent::VendorProbe { .. })
        }));
    }
}

pub(super) fn collect_recorded_boot_events(
    root_prefix: &Path,
    cfg: &FullAndroidConfig,
) -> (BootOrigin, Vec<AndroidEvent>, Duration) {
    let is_live_root = root_prefix == Path::new("/");
    let joined = |rel: &str| {
        if is_live_root {
            PathBuf::from(format!("/{rel}"))
        } else {
            root_prefix.join(rel)
        }
    };
    let max_window = boot_event_window(cfg);
    let props_text = read_text_lenient(&joined("props.txt")).unwrap_or_else(|| {
        if is_live_root {
            let raw = run_command_stdout("/system/bin/getprop", &[]);
            supplement_props_from_partitions(&raw)
        } else {
            String::new()
        }
    });
    let uname_text = read_text_lenient(&joined("uname.txt")).unwrap_or_else(|| {
        if is_live_root {
            run_command_stdout("/system/bin/uname", &["-r"])
        } else {
            String::new()
        }
    });
    let origin =
        extract_boot_origin_with_options(&props_text, uname_text.trim(), &cfg.android.origin);

    let mut modules = if cfg.android.origin.show_root_modules {
        discover_enabled_ksu_modules(&joined("data/adb/modules"))
    } else {
        Vec::new()
    };
    let mut timed_events: Vec<AndroidEvent> = parse_boottime_properties(&props_text, max_window);

    let sources = cfg.android.effective_sources();
    if sources.enable_kmsg {
        let dmesg_text =
            read_recorded_log_text(&joined("data/adb/ksu/log/dmesg.log"), is_live_root)
                .unwrap_or_else(|| {
                    if is_live_root {
                        run_command_stdout("/system/bin/dmesg", &[])
                    } else {
                        String::new()
                    }
                });
        for line in dmesg_text.lines() {
            if let Some(event) = parse_kmsg_or_dmesg_line(line)
                && event.timestamp().is_some_and(|ts| ts <= max_window)
            {
                timed_events.push(event);
            }
        }
    }

    let system_server_anchor = if sources.enable_vendor_probe {
        append_recorded_vendor_probes(joined, max_window, &mut timed_events)
    } else {
        Duration::from_millis(9400)
    };

    if sources.enable_logcat {
        append_recorded_logcat(
            root_prefix,
            joined,
            cfg,
            system_server_anchor,
            &mut timed_events,
        );
    }

    timed_events.sort_by(|left, right| {
        left.timestamp()
            .unwrap_or(Duration::ZERO)
            .cmp(&right.timestamp().unwrap_or(Duration::ZERO))
            .then(Ordering::Equal)
    });

    let max_ts = timed_events
        .iter()
        .filter_map(AndroidEvent::timestamp)
        .max()
        .unwrap_or(Duration::from_secs(16))
        .max(Duration::from_secs(12));

    if !timed_events
        .iter()
        .any(|ev| matches!(ev, AndroidEvent::BootCompleted { .. }))
    {
        timed_events.push(AndroidEvent::BootCompleted {
            at: max_ts,
            source: TimeSource::Fallback,
        });
    }

    modules.extend(timed_events);
    (origin, modules, max_ts)
}

pub(super) fn pump_preview_events(
    events: &[AndroidEvent],
    cursor: &mut usize,
    simulated_now: Duration,
    end_boot_ts: Duration,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
    state_generation: &mut u64,
) {
    while *cursor < events.len() {
        let ev_ts = events[*cursor].timestamp().unwrap_or(Duration::ZERO);
        if ev_ts > simulated_now {
            break;
        }
        // Same Stage 1 -> Stage 2 handoff as `replay_recorded_events_to_completion`, so a
        // frame stall / high preview speed that jumps straight past the end of the boot
        // cannot collapse Stage 2 to zero length.
        if matches!(events[*cursor], AndroidEvent::BootCompleted { .. }) && synth.is_stage_one() {
            for change in synth.advance_basic_stage_two(end_boot_ts / 2) {
                apply_state_change(state, state_generation, change);
            }
        }
        for change in synth.ingest(events[*cursor].clone()) {
            apply_state_change(state, state_generation, change);
        }
        *cursor += 1;
    }

    if synth.is_stage_one() && simulated_now >= end_boot_ts / 2 {
        for change in synth.advance_basic_stage_two(simulated_now.min(end_boot_ts)) {
            apply_state_change(state, state_generation, change);
        }
    }

    if simulated_now >= end_boot_ts && state.progress() != BootProgress::Finished {
        for change in synth.finish_boot(end_boot_ts) {
            apply_state_change(state, state_generation, change);
        }
    }
}

pub(crate) fn run_preview(
    module_dir: &Path,
    root_prefix: &Path,
    cfg: &FullAndroidConfig,
) -> io::Result<()> {
    let Some(_instance_guard) = SingleInstanceGuard::try_acquire(
        Path::new(INSTANCE_LOCK_PATH),
        Path::new(INSTANCE_PID_PATH),
    ) else {
        log_live_milestone("another bootvine-android instance holds the flock; skipping preview");
        return Ok(());
    };
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let zygote_env = discover_zygote_runtime_env();
    let surface =
        SurfaceSession::spawn(module_dir, cfg, &zygote_env, Duration::from_secs(5), false)?;
    drive_preview(cfg, &origin, &events, end_boot_ts, surface)
}

pub(super) fn drive_preview(
    cfg: &FullAndroidConfig,
    origin: &BootOrigin,
    events: &[AndroidEvent],
    end_boot_ts: Duration,
    mut surface: SurfaceSession,
) -> io::Result<()> {
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.update(change);
    }

    let colors = resolve_runtime_colors(cfg, true);
    let mut render_state = CachedRenderState::new(
        origin,
        cfg.display.style,
        surface.cols,
        surface.rows,
        surface.nerd_icons,
    );
    let mut last_frame_sent: Option<Duration> = None;

    let mut cursor = 0usize;
    let mut state_generation = 0_u64;
    while cursor < events.len() && events[cursor].timestamp().is_none() {
        for change in synth.ingest(events[cursor].clone()) {
            apply_state_change(&mut state, &mut state_generation, change);
        }
        cursor += 1;
    }

    let (speed_num, speed_den) = cfg.android.preview_speed_ratio();
    let frame_interval = cfg.android.frame_interval();
    let preview_epoch = monotonic_now();
    let preview_hard_cap = preview_wall_clock_limit(cfg);
    let mut next_frame_at = preview_epoch
        .checked_add(frame_interval)
        .unwrap_or(Duration::MAX);
    let mut completed_real_clock: Option<Duration> = None;

    loop {
        let real_elapsed = monotonic_now()
            .checked_sub(preview_epoch)
            .unwrap_or(Duration::ZERO);
        if real_elapsed >= preview_hard_cap {
            log_live_milestone("preview reached hard wall-clock safety cap; exiting");
            break;
        }
        let simulated_now = real_elapsed
            .checked_mul(speed_num)
            .map_or(end_boot_ts, |scaled| scaled / speed_den);

        pump_preview_events(
            events,
            &mut cursor,
            simulated_now,
            end_boot_ts,
            &mut synth,
            &mut state,
            &mut state_generation,
        );

        let display_now = simulated_now.min(end_boot_ts);
        if apply_polled_grid_resize(
            &mut surface,
            &mut render_state,
            origin,
            &cfg.display,
            &mut last_frame_sent,
            false,
        ) {
            state_generation = state_generation.checked_add(1).unwrap_or(1);
        }
        render_state.render_diff_for(&state, cfg, colors, display_now, state_generation);
        let packet = render_state.packet();
        if should_send_frame_packet(
            render_state.has_previous,
            packet,
            real_elapsed,
            last_frame_sent,
        ) {
            surface.send_frame(packet)?;
            last_frame_sent = Some(real_elapsed);
            render_state.commit_sent();
        }

        if state.progress() == BootProgress::Finished {
            let mark = *completed_real_clock.get_or_insert(real_elapsed);
            if real_elapsed.checked_sub(mark).unwrap_or(Duration::ZERO)
                >= cfg.screen.timing.keep_final_frame_for
            {
                break;
            }
        }
        sleep_until_next_frame(&mut next_frame_at, frame_interval);
    }

    surface.close();
    Ok(())
}

fn replay_recorded_events_to_completion(
    events: Vec<AndroidEvent>,
    end_boot_ts: Duration,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
) {
    let basic_stage_two_mark = end_boot_ts / 2;
    for event in events {
        if matches!(event, AndroidEvent::BootCompleted { .. }) && synth.is_stage_one() {
            for change in synth.advance_basic_stage_two(basic_stage_two_mark) {
                state.update(change);
            }
        }
        for change in synth.ingest(event) {
            state.update(change);
        }
    }
    if synth.is_stage_one() {
        for change in synth.advance_basic_stage_two(basic_stage_two_mark) {
            state.update(change);
        }
    }
    if state.progress() != BootProgress::Finished {
        for change in synth.finish_boot(end_boot_ts) {
            state.update(change);
        }
    }
}

pub(super) fn resolve_dump_text_dimensions(display: &DisplayConfig) -> (u16, u16) {
    let base_cols = display.columns.max(48);
    if display.orientation == DisplayOrientation::Landscape {
        (compute_effective_columns(2560, 1600, base_cols), 34)
    } else {
        (base_cols, 40)
    }
}

pub(crate) fn dump_text_snapshot(root_prefix: &Path, cfg: &FullAndroidConfig) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.update(change);
    }
    replay_recorded_events_to_completion(events, end_boot_ts, &mut synth, &mut state);
    let colors = resolve_runtime_colors(cfg, root_prefix == Path::new("/"));
    let glyphs = glyphs_for(cfg.display.style, cfg.display.nerd_icons.resolve(false));
    let buffer = render_frame_buffer(
        &state,
        &origin,
        cfg,
        colors,
        &glyphs,
        end_boot_ts,
        resolve_dump_text_dimensions(&cfg.display),
    );
    let mut stdout = io::stdout();
    for row in 0..buffer.area.height {
        let mut line = String::new();
        for col in 0..buffer.area.width {
            if let Some(cell) = buffer.cell((col, row)) {
                line.push_str(cell.symbol());
            }
        }
        writeln!(stdout, "{}", line.trim_end())?;
    }
    Ok(())
}

pub(super) fn build_reconstructed_report_json(
    root_prefix: &Path,
    cfg: &FullAndroidConfig,
) -> String {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.update(change);
    }
    replay_recorded_events_to_completion(events, end_boot_ts, &mut synth, &mut state);
    let snap = synth.build_report(
        &origin,
        CaptureMode::Reconstructed,
        read_kernel_boot_id_for(root_prefix),
        cfg.screen.timing.hide_runs_shorter_than,
    );
    format_snapshot_json(&snap)
}

pub(crate) fn emit_boot_report_json(
    root_prefix: &Path,
    cfg: &FullAndroidConfig,
    force_reconstruct: bool,
) -> io::Result<()> {
    let mut stdout = io::stdout();
    if !force_reconstruct
        && root_prefix == Path::new("/")
        && let Ok(raw) = fs::read_to_string(LIVE_REPORT_PATH)
    {
        let trimmed = raw.trim();
        let boot_id = read_kernel_boot_id_for(Path::new("/"));
        let id_matches =
            boot_id == "unknown" || trimmed.contains(&format!("\"boot_id\": \"{boot_id}\""));
        if trimmed.starts_with('{') && id_matches {
            stdout.write_all(raw.as_bytes())?;
            stdout.flush()?;
            return Ok(());
        }
    }
    let json = build_reconstructed_report_json(root_prefix, cfg);
    stdout.write_all(json.as_bytes())?;
    stdout.flush()
}
