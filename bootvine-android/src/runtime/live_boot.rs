use std::{fs, path::Path, thread, time::Duration};

use bootvine_android::{
    android_config::FullAndroidConfig,
    android_vocabulary::android_vocabulary,
    boot_events::parse_boottime_properties,
    boot_report::{CaptureMode, Snapshot, format_snapshot_json},
    monotonic_clock::monotonic_now,
    synthesizer::AndroidBootSynthesizer,
};
use bootvine_screen::{
    boot_model::{BootJobs, BootProgress, Phase, boot_origin::BootOrigin},
    screen_settings::color_scheme::Colors,
};
use rustix::fd::OwnedFd;

use super::{
    INSTANCE_LOCK_PATH, INSTANCE_PID_PATH, LIVE_REPORT_PATH, apply_state_change, boot_event_window,
    build_synth_options, is_sys_boot_completed, log_live_milestone, read_kernel_boot_id_for,
    read_origin_from_system,
    renderer::{
        CachedRenderState, apply_polled_grid_resize, resolve_runtime_colors,
        should_send_frame_packet, sleep_until_next_frame, sync_render_cache,
    },
    run_command_stdout,
    surface_host::{
        SurfaceBootState, SurfaceSession, ZygoteRuntimeEnv, discover_zygote_runtime_env,
    },
    watchers::{
        LiveEventReceiver, ProbeCursors, SingleInstanceGuard, discover_enabled_ksu_modules,
        drain_dev_kmsg_backlog, poll_new_vendor_probe_events, spawn_live_watchers,
    },
};

const SURFACEFLINGER_POLL: Duration = Duration::from_millis(80);
const SURFACEFLINGER_FALLBACK_SETTLE: Duration = Duration::from_millis(2500);
const SURFACE_RETRY_DELAY: Duration = Duration::from_millis(200);
const SURFACE_STATE_FALLBACK_TIMEOUT: Duration = Duration::from_secs(2);

const MAX_SURFACE_RETRIES: u32 = 15;

fn lookup_prop_in_dump<'a>(props_text: &'a str, key: &str) -> Option<&'a str> {
    for line in props_text.lines() {
        let trimmed = line.trim();
        let Some((raw_key, raw_val)) = trimmed.split_once("]: [") else {
            continue;
        };
        if raw_key.strip_prefix('[') == Some(key) {
            return raw_val.strip_suffix(']').map(str::trim);
        }
    }
    None
}

pub(crate) fn is_bootanim_started_or_finished_in_props(props_text: &str) -> bool {
    matches!(
        lookup_prop_in_dump(props_text, "init.svc.bootanim"),
        Some("running" | "stopped")
    ) || lookup_prop_in_dump(props_text, "service.bootanim.exit").is_some_and(|val| !val.is_empty())
}

pub(crate) fn is_bootanim_exited_in_props(props_text: &str) -> bool {
    lookup_prop_in_dump(props_text, "init.svc.bootanim") == Some("stopped")
        || lookup_prop_in_dump(props_text, "service.bootanim.exit") == Some("1")
}

pub(crate) fn is_zygote_running_in_props(props_text: &str) -> bool {
    lookup_prop_in_dump(props_text, "init.svc.zygote") == Some("running")
        || lookup_prop_in_dump(props_text, "init.svc.zygote_secondary") == Some("running")
}

pub(crate) fn is_sys_boot_completed_in_props(props_text: &str) -> bool {
    if lookup_prop_in_dump(props_text, "sys.boot_completed") == Some("1") {
        return true;
    }
    lookup_prop_in_dump(props_text, "dev.bootcomplete") == Some("1")
        && lookup_prop_in_dump(props_text, "service.bootanim.exit") == Some("1")
}

fn is_surfaceflinger_binder_registered() -> bool {
    run_command_stdout("/system/bin/service", &["check", "SurfaceFlinger"]).contains(": found")
}

fn is_art_runtime_ready() -> bool {
    [
        "/apex/com.android.art/lib64/libart.so",
        "/apex/com.android.art/lib/libart.so",
        "/apex/com.android.runtime/lib64/libart.so",
        "/apex/com.android.runtime/lib/libart.so",
        "/system/lib64/libart.so",
        "/system/lib/libart.so",
    ]
    .iter()
    .any(|candidate| Path::new(candidate).is_file())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SurfaceWait {
    Ready,
    BootCompleted,
    TimedOut,
}

pub(crate) fn wait_for_surfaceflinger_ready_with(
    deadline: Duration,
    mut now_fn: impl FnMut() -> Duration,
    mut poll_props: impl FnMut() -> String,
    mut art_ready: impl FnMut() -> bool,
    mut sf_binder_registered: impl FnMut() -> bool,
    mut sleep_fn: impl FnMut(Duration),
) -> SurfaceWait {
    let mut sf_running_since: Option<Duration> = None;
    loop {
        let now = now_fn();
        if now >= deadline {
            return SurfaceWait::TimedOut;
        }
        let props_text = poll_props();
        if is_sys_boot_completed_in_props(&props_text) {
            return SurfaceWait::BootCompleted;
        }
        if lookup_prop_in_dump(&props_text, "init.svc.surfaceflinger") == Some("running")
            && art_ready()
        {
            let running_mark = *sf_running_since.get_or_insert(now);
            if is_bootanim_started_or_finished_in_props(&props_text) {
                return SurfaceWait::Ready;
            }
            let settle_elapsed = now.checked_sub(running_mark).unwrap_or(Duration::ZERO);
            if settle_elapsed >= SURFACEFLINGER_FALLBACK_SETTLE && sf_binder_registered() {
                return SurfaceWait::Ready;
            }
        } else {
            sf_running_since = None;
        }
        sleep_fn(SURFACEFLINGER_POLL);
    }
}

fn wait_for_surfaceflinger_ready(deadline: Duration) -> SurfaceWait {
    wait_for_surfaceflinger_ready_with(
        deadline,
        monotonic_now,
        || run_command_stdout("/system/bin/getprop", &[]),
        is_art_runtime_ready,
        is_surfaceflinger_binder_registered,
        thread::sleep,
    )
}

struct LiveBootInit {
    state: BootJobs,
    synth: AndroidBootSynthesizer,
    origin: BootOrigin,
    offsets: ProbeCursors,
    kmsg_fd: Option<OwnedFd>,
}

fn initialize_live_boot_state(cfg: &FullAndroidConfig) -> LiveBootInit {
    let vocabulary = android_vocabulary();
    let mut state = BootJobs::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.update(change);
    }

    if cfg.android.origin.show_root_modules {
        for module_event in discover_enabled_ksu_modules(Path::new("/data/adb/modules")) {
            for change in synth.ingest(module_event) {
                state.update(change);
            }
        }
    }

    let props_text = run_command_stdout("/system/bin/getprop", &[]);
    let origin = read_origin_from_system(&props_text, cfg);
    for prop_event in parse_boottime_properties(&props_text, boot_event_window(cfg)) {
        for change in synth.ingest(prop_event) {
            state.update(change);
        }
    }

    let sources = cfg.android.effective_sources();
    let kmsg_fd = if sources.enable_kmsg {
        let mut backlog = Vec::new();
        let fd = drain_dev_kmsg_backlog(&mut backlog);
        for event in backlog {
            for change in synth.ingest(event) {
                state.update(change);
            }
        }
        fd
    } else {
        None
    };

    let mut offsets = ProbeCursors::default();
    if sources.enable_vendor_probe {
        for probe_event in poll_new_vendor_probe_events(&mut offsets) {
            for change in synth.ingest(probe_event) {
                state.update(change);
            }
        }
    }
    LiveBootInit {
        state,
        synth,
        origin,
        offsets,
        kmsg_fd,
    }
}

#[derive(Default)]
struct LivePollState {
    offsets: ProbeCursors,
    last_prop_poll: Duration,
    last_fallback_prop_poll: Duration,
    bootanim_exited: bool,
    state_generation: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum StageTwoPropPollMode {
    UseSurfaceState,
    SkipWaitingForSurfaceState,
    FallbackSingleKeyProps,
}

pub(crate) fn decide_stage_two_prop_poll(
    surface_state: Option<(SurfaceBootState, Duration)>,
    last_fallback_poll: Duration,
    now: Duration,
) -> StageTwoPropPollMode {
    match surface_state {
        Some((boot_state, _)) if boot_state.received_any => StageTwoPropPollMode::UseSurfaceState,
        Some((_, connected_at)) => {
            let since_connect = now.checked_sub(connected_at).unwrap_or(Duration::ZERO);
            let since_fallback = now
                .checked_sub(last_fallback_poll)
                .unwrap_or(Duration::ZERO);
            if since_connect >= SURFACE_STATE_FALLBACK_TIMEOUT
                && since_fallback >= SURFACE_STATE_FALLBACK_TIMEOUT
            {
                StageTwoPropPollMode::FallbackSingleKeyProps
            } else {
                StageTwoPropPollMode::SkipWaitingForSurfaceState
            }
        }
        None => StageTwoPropPollMode::FallbackSingleKeyProps,
    }
}

fn query_stage_two_boot_state_fallback() -> (bool, bool) {
    let sys_completed =
        run_command_stdout("/system/bin/getprop", &["sys.boot_completed"]).trim() == "1";
    let bootanim_exit = run_command_stdout("/system/bin/getprop", &["service.bootanim.exit"]);
    let bootanim_exit_one = bootanim_exit.trim() == "1";
    let boot_completed = sys_completed
        || (bootanim_exit_one
            && run_command_stdout("/system/bin/getprop", &["dev.bootcomplete"]).trim() == "1");
    let bootanim_exited = bootanim_exit_one
        || run_command_stdout("/system/bin/getprop", &["init.svc.bootanim"]).trim() == "stopped";
    (boot_completed, bootanim_exited)
}

fn pump_live_boot_events(
    rx: &LiveEventReceiver,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
    poll_state: &mut LivePollState,
    surface: Option<&mut SurfaceSession>,
    cfg: &FullAndroidConfig,
    now: Duration,
) {
    while let Some(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            apply_state_change(state, &mut poll_state.state_generation, change);
        }
    }

    let surface_info = surface.map(|session| {
        session.drain_messages(cfg.display.nerd_icons);
        (session.boot_state(), session.connected_at())
    });

    if let Some((boot_state, _)) = surface_info
        && boot_state.received_any
    {
        if boot_state.bootanim_exited {
            poll_state.bootanim_exited = true;
        }
        if boot_state.boot_completed && state.progress() != BootProgress::Finished {
            log_live_milestone("detected boot completion via SurfaceHost");
            for change in synth.finish_boot(now) {
                apply_state_change(state, &mut poll_state.state_generation, change);
            }
        }
    }

    // Boot already reported finished and the boot animation is gone: nothing left to
    // learn from `getprop` / vendor probes, so stop polling.
    if state.progress() == BootProgress::Finished && poll_state.bootanim_exited {
        return;
    }

    if now
        .checked_sub(poll_state.last_prop_poll)
        .unwrap_or(Duration::ZERO)
        >= Duration::from_millis(160)
    {
        poll_state.last_prop_poll = now;
        let sources = cfg.android.effective_sources();
        if sources.enable_vendor_probe {
            for probe_event in poll_new_vendor_probe_events(&mut poll_state.offsets) {
                for change in synth.ingest(probe_event) {
                    apply_state_change(state, &mut poll_state.state_generation, change);
                }
            }
        }

        if synth.is_stage_one() {
            let props_text = run_command_stdout("/system/bin/getprop", &[]);
            if is_bootanim_exited_in_props(&props_text) {
                poll_state.bootanim_exited = true;
            }
            for prop_event in parse_boottime_properties(&props_text, boot_event_window(cfg)) {
                for change in synth.ingest(prop_event) {
                    apply_state_change(state, &mut poll_state.state_generation, change);
                }
            }

            let zygote_running = is_zygote_running_in_props(&props_text);
            if !sources.enable_logcat && now >= Duration::from_secs(8) && zygote_running {
                log_live_milestone("advancing to Stage 2 via Basic Edition property fallback");
                for change in synth.advance_basic_stage_two(now) {
                    apply_state_change(state, &mut poll_state.state_generation, change);
                }
            } else if now >= Duration::from_secs(14)
                && zygote_running
                && is_bootanim_started_or_finished_in_props(&props_text)
            {
                log_live_milestone("advancing to Stage 2 via silent-logcat fallback");
                for change in synth.advance_basic_stage_two(now) {
                    apply_state_change(state, &mut poll_state.state_generation, change);
                }
            }

            if state.progress() != BootProgress::Finished
                && is_sys_boot_completed_in_props(&props_text)
            {
                log_live_milestone("detected sys.boot_completed=1");
                for change in synth.finish_boot(now) {
                    apply_state_change(state, &mut poll_state.state_generation, change);
                }
            }
        } else {
            match decide_stage_two_prop_poll(surface_info, poll_state.last_fallback_prop_poll, now)
            {
                StageTwoPropPollMode::UseSurfaceState
                | StageTwoPropPollMode::SkipWaitingForSurfaceState => {}
                StageTwoPropPollMode::FallbackSingleKeyProps => {
                    poll_state.last_fallback_prop_poll = now;
                    let (boot_completed, bootanim_exited) = query_stage_two_boot_state_fallback();
                    if bootanim_exited {
                        poll_state.bootanim_exited = true;
                    }
                    if boot_completed && state.progress() != BootProgress::Finished {
                        log_live_milestone("detected sys.boot_completed=1");
                        for change in synth.finish_boot(now) {
                            apply_state_change(state, &mut poll_state.state_generation, change);
                        }
                    }
                }
            }
        }
    }
}

fn try_open_live_surface(
    module_dir: &Path,
    cfg: &FullAndroidConfig,
    zygote_env: &ZygoteRuntimeEnv,
    hard_deadline: Duration,
    spawn_attempts: &mut u32,
) -> Option<SurfaceSession> {
    let remaining = hard_deadline
        .checked_sub(monotonic_now())
        .unwrap_or(Duration::ZERO);
    let handshake_timeout = remaining.min(Duration::from_secs(3));
    if handshake_timeout.is_zero() {
        return None;
    }
    *spawn_attempts = spawn_attempts.checked_add(1).unwrap_or(MAX_SURFACE_RETRIES);
    let attempt = *spawn_attempts;
    match SurfaceSession::spawn(module_dir, cfg, zygote_env, handshake_timeout, true) {
        Ok(session) => {
            log_live_milestone(&format!(
                "SurfaceHost connected on attempt {attempt} ({}x{}, nerd={})",
                session.cols, session.rows, session.nerd_icons
            ));
            Some(session)
        }
        Err(err) => {
            log_live_milestone(&format!(
                "SurfaceHost spawn attempt {attempt} failed: {err}"
            ));
            None
        }
    }
}

pub(super) struct LiveLoopContext<'a> {
    module_dir: &'a Path,
    pub(super) cfg: &'a FullAndroidConfig,
    zygote_env: &'a ZygoteRuntimeEnv,
    colors: Colors,
    pub(super) origin: &'a BootOrigin,
    hard_deadline: Duration,
}

pub(super) const fn should_exit_after_boot_finished(
    elapsed_since_finished: Duration,
    keep_final_frame_for: Duration,
    wait_for_display_manager: Duration,
    bootanim_exited: bool,
) -> bool {
    let min_hold_met = elapsed_since_finished.as_nanos() >= keep_final_frame_for.as_nanos();
    let dm_ready_or_timed_out =
        bootanim_exited || elapsed_since_finished.as_nanos() >= wait_for_display_manager.as_nanos();
    min_hold_met && dm_ready_or_timed_out
}

pub(super) const fn should_exit_live_loop_after_render(
    progress: BootProgress,
    rendered_finished_frame: bool,
    elapsed_since_finished: Duration,
    keep_final_frame_for: Duration,
    wait_for_display_manager: Duration,
    bootanim_exited: bool,
) -> bool {
    matches!(progress, BootProgress::Finished)
        && rendered_finished_frame
        && should_exit_after_boot_finished(
            elapsed_since_finished,
            keep_final_frame_for,
            wait_for_display_manager,
            bootanim_exited,
        )
}

fn handle_surface_retry_pause(next_frame_at: &mut Duration, frame_interval: Duration) {
    thread::sleep(SURFACE_RETRY_DELAY);
    *next_frame_at = monotonic_now()
        .checked_add(frame_interval)
        .unwrap_or(Duration::MAX);
}

fn ensure_live_surface(
    ctx: &LiveLoopContext<'_>,
    state: &BootJobs,
    surface: &mut Option<SurfaceSession>,
    render_state: &mut Option<CachedRenderState>,
    spawn_attempts: &mut u32,
    last_frame_sent: &mut Option<Duration>,
    next_frame_at: &mut Duration,
) -> bool {
    if surface.is_some() {
        return true;
    }
    if state.progress() == BootProgress::Finished || *spawn_attempts >= MAX_SURFACE_RETRIES {
        log_live_milestone("stopping without active SurfaceHost session");
        return false;
    }
    let Some(session) = try_open_live_surface(
        ctx.module_dir,
        ctx.cfg,
        ctx.zygote_env,
        ctx.hard_deadline,
        spawn_attempts,
    ) else {
        handle_surface_retry_pause(next_frame_at, ctx.cfg.android.frame_interval());
        return true;
    };
    sync_render_cache(render_state, ctx, &session);
    *last_frame_sent = None;
    *surface = Some(session);
    true
}

fn drive_live_render_loop(
    ctx: &LiveLoopContext<'_>,
    rx: &LiveEventReceiver,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
    offsets: ProbeCursors,
) {
    let frame_interval = ctx.cfg.android.frame_interval();
    let mut surface: Option<SurfaceSession> = None;
    let mut render_state: Option<CachedRenderState> = None;
    let mut spawn_attempts = 0u32;
    let mut last_frame_sent: Option<Duration> = None;
    let mut completed_at: Option<Duration> = None;
    let mut rendered_finished_frame = false;
    let mut poll_state = LivePollState {
        offsets,
        last_prop_poll: Duration::ZERO,
        last_fallback_prop_poll: Duration::ZERO,
        bootanim_exited: false,
        state_generation: 0,
    };
    let mut next_frame_at = monotonic_now()
        .checked_add(frame_interval)
        .unwrap_or(Duration::MAX);

    while monotonic_now() < ctx.hard_deadline {
        let now = monotonic_now();
        pump_live_boot_events(
            rx,
            synth,
            state,
            &mut poll_state,
            surface.as_mut(),
            ctx.cfg,
            now,
        );

        if surface.is_none() {
            if !ensure_live_surface(
                ctx,
                state,
                &mut surface,
                &mut render_state,
                &mut spawn_attempts,
                &mut last_frame_sent,
                &mut next_frame_at,
            ) {
                break;
            }
            if surface.is_none() {
                continue;
            }
        }

        if let (Some(active_surface), Some(cache)) = (surface.as_mut(), render_state.as_mut()) {
            if apply_polled_grid_resize(
                active_surface,
                cache,
                ctx.origin,
                &ctx.cfg.display,
                &mut last_frame_sent,
                true,
            ) {
                poll_state.state_generation =
                    poll_state.state_generation.checked_add(1).unwrap_or(1);
            }
            cache.render_diff_for(state, ctx.cfg, ctx.colors, now, poll_state.state_generation);
            let packet = cache.packet();
            if should_send_frame_packet(cache.has_previous, packet, now, last_frame_sent) {
                if let Err(err) = active_surface.send_frame(packet) {
                    log_live_milestone(&format!("SurfaceHost frame write failed: {err}"));
                    if let Some(dead) = surface.take() {
                        dead.close();
                    }
                    cache.reset_diff();
                    last_frame_sent = None;
                    if state.progress() == BootProgress::Finished
                        || spawn_attempts >= MAX_SURFACE_RETRIES
                    {
                        break;
                    }
                    handle_surface_retry_pause(&mut next_frame_at, frame_interval);
                    continue;
                }
                last_frame_sent = Some(now);
                cache.commit_sent();
            }
            if state.progress() == BootProgress::Finished {
                rendered_finished_frame = true;
            }
        }

        if state.progress() == BootProgress::Finished {
            let finished_mark = *completed_at.get_or_insert(now);
            let elapsed_since_finished = now.checked_sub(finished_mark).unwrap_or(Duration::ZERO);
            if should_exit_live_loop_after_render(
                state.progress(),
                rendered_finished_frame,
                elapsed_since_finished,
                ctx.cfg.screen.timing.keep_final_frame_for,
                ctx.cfg.screen.timing.wait_for_display_manager,
                poll_state.bootanim_exited,
            ) {
                break;
            }
        }
        sleep_until_next_frame(&mut next_frame_at, frame_interval);
    }

    if let Some(active_surface) = surface {
        active_surface.close();
    }
}

pub(super) const fn should_persist_live_report(
    progress: BootProgress,
    sys_boot_completed: bool,
) -> bool {
    matches!(progress, BootProgress::Finished) || sys_boot_completed
}

/// Drains watcher events after the watchers stopped. `leftover_offsets` is `Some` only when
/// no render loop ran (boot completed before `SurfaceFlinger` was ready): the vendor probes
/// were then never polled after startup, so take one last snapshot to keep Phoenix /
/// Bootprof / KPI milestones in the persisted report.
fn drain_final_live_events(
    rx: &LiveEventReceiver,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootJobs,
    leftover_offsets: Option<ProbeCursors>,
    cfg: &FullAndroidConfig,
) {
    while let Some(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            state.update(change);
        }
    }
    let dropped = rx.take_dropped_count();
    if dropped > 0 {
        log_live_milestone(&format!(
            "live event queue dropped {dropped} low-priority events under backpressure"
        ));
    }
    if let Some(mut final_offsets) = leftover_offsets
        && cfg.android.effective_sources().enable_vendor_probe
    {
        for probe_event in poll_new_vendor_probe_events(&mut final_offsets) {
            for change in synth.ingest(probe_event) {
                state.update(change);
            }
        }
    }
}

pub(crate) fn run_live_boot(module_dir: &Path, cfg: &FullAndroidConfig) {
    let Some(_instance_guard) = SingleInstanceGuard::try_acquire(
        Path::new(INSTANCE_LOCK_PATH),
        Path::new(INSTANCE_PID_PATH),
    ) else {
        log_live_milestone("another bootvine-android instance holds the flock; exiting");
        return;
    };
    let start_clock = monotonic_now();
    if !cfg.android.enabled_on_boot {
        log_live_milestone("enabled-on-boot is false in config.toml; skipping live boot screen");
        return;
    }
    log_live_milestone(&format!(
        "live mode starting (edition_mode={}, fps={})",
        cfg.android.edition_mode.as_str(),
        cfg.android.fps
    ));
    if is_sys_boot_completed() {
        log_live_milestone("sys.boot_completed already set; exiting");
        return;
    }
    let max_live_dur = Duration::from_secs(cfg.android.max_live_seconds);
    let hard_deadline = start_clock
        .checked_add(max_live_dur)
        .unwrap_or(max_live_dur);

    let LiveBootInit {
        mut state,
        mut synth,
        origin,
        offsets,
        kmsg_fd,
    } = initialize_live_boot_state(cfg);
    let (rx, mut watchers) = spawn_live_watchers(cfg, kmsg_fd);

    log_live_milestone("waiting for SurfaceFlinger and ART readiness");
    let sf_wait_deadline = start_clock
        .checked_add(Duration::from_secs(cfg.android.sf_wait_seconds))
        .map_or(hard_deadline, |deadline| deadline.min(hard_deadline));
    let mut boot_completed_before_sf = false;
    let mut leftover_offsets: Option<ProbeCursors> = None;
    match wait_for_surfaceflinger_ready(sf_wait_deadline) {
        SurfaceWait::Ready => {
            log_live_milestone("SurfaceFlinger ready; entering render loop");
            let colors = resolve_runtime_colors(cfg, false);
            let zygote_env = discover_zygote_runtime_env();
            let ctx = LiveLoopContext {
                module_dir,
                cfg,
                zygote_env: &zygote_env,
                colors,
                origin: &origin,
                hard_deadline,
            };
            drive_live_render_loop(&ctx, &rx, &mut synth, &mut state, offsets);
        }
        SurfaceWait::BootCompleted => {
            log_live_milestone(
                "sys.boot_completed=1 before SurfaceFlinger ready; skipping overlay",
            );
            boot_completed_before_sf = true;
            leftover_offsets = Some(offsets);
        }
        SurfaceWait::TimedOut => {
            log_live_milestone("timed out waiting for SurfaceFlinger; exiting");
            watchers.stop();
            return;
        }
    }

    watchers.stop();
    drain_final_live_events(&rx, &mut synth, &mut state, leftover_offsets, cfg);

    let sys_completed = boot_completed_before_sf || is_sys_boot_completed();
    if should_persist_live_report(state.progress(), sys_completed) {
        if state.progress() != BootProgress::Finished {
            for change in synth.finish_boot(monotonic_now()) {
                state.update(change);
            }
        }
        let snap = synth.build_report(
            &origin,
            CaptureMode::LiveTmpfs,
            read_kernel_boot_id_for(Path::new("/")),
            cfg.screen.timing.hide_runs_shorter_than,
        );
        persist_live_report_tmpfs(&snap);
    } else {
        log_live_milestone(
            "exiting before boot completion; skipping /dev/bootvine-report.json persistence",
        );
    }
    log_live_milestone("live mode finished cleanly");
}

fn persist_live_report_tmpfs(snap: &Snapshot) {
    let tmp_path = format!("{LIVE_REPORT_PATH}.tmp");
    let json = format_snapshot_json(snap);
    if let Err(err) =
        fs::write(&tmp_path, json.as_bytes()).and_then(|()| fs::rename(&tmp_path, LIVE_REPORT_PATH))
    {
        let _ = fs::remove_file(&tmp_path);
        log_live_milestone(&format!("failed to persist live boot report: {err}"));
    } else {
        log_live_milestone(&format!("persisted live boot report to {LIVE_REPORT_PATH}"));
    }
}
