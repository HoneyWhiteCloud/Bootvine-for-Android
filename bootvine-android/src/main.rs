#![forbid(unsafe_code)]

use std::{
    cmp::Ordering,
    env,
    fs::{self, File},
    io::{self, BufRead, BufReader, ErrorKind, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, ExitCode, Stdio},
    str::from_utf8,
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::Duration,
};

use bootvine_android::{
    android_config::FullAndroidConfig,
    android_vocabulary::android_vocabulary,
    boot_events::{
        AndroidEvent, extract_boot_origin_with_options, parse_boot_kpi_line, parse_bootprof_line,
        parse_boottime_properties, parse_kmsg_or_dmesg_line, parse_monotonic_logcat_line,
        parse_phoenix_line, parse_wallclock_logcat_lines,
    },
    compat_probe::{
        BootvineTier, UiLang, format_human_report, format_json_report,
        probe_live_compatibility_with_lang,
    },
    frame_protocol::encode_frame_diff,
    monotonic_clock::monotonic_now,
    synthesizer::{AndroidBootSynthesizer, SynthesizerOptions},
};
use bootvine_screen::{
    boot_model::{BootState, Phase, boot_origin::BootOrigin},
    boot_view::{BootView, project_boot},
    screen_settings::font_glyphs::Glyphs,
};
use clap::{Parser, ValueEnum};
use ratatui_core::{buffer::Buffer, layout::Rect, widgets::Widget};
use rustix::{
    fs::{Mode, OFlags, open},
    io::{Errno, read},
};

const SURFACEFLINGER_POLL: Duration = Duration::from_millis(80);
const SURFACEFLINGER_FALLBACK_SETTLE: Duration = Duration::from_millis(2500);
const SURFACE_RETRY_DELAY: Duration = Duration::from_millis(200);
const MAX_SURFACE_RETRIES: u32 = 15;
const SURFACE_JAVA_LIBRARY_PATH: &str = "/system/lib64:/system_ext/lib64:/apex/com.android.adbd/lib64:/apex/com.android.os.statsd/lib64:/apex/com.android.configinfrastructure/lib64";

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
enum RunMode {
    Live,
    Preview,
    DumpText,
    Probe,
    ProbeJson,
}

#[derive(Debug, Parser)]
struct Cli {
    #[arg(long, value_enum, default_value_t = RunMode::Live)]
    mode: RunMode,

    #[arg(long)]
    module_dir: Option<PathBuf>,

    #[arg(long)]
    config: Option<PathBuf>,

    #[arg(long, default_value = "/")]
    root_prefix: PathBuf,

    #[arg(long)]
    lang: Option<String>,
}

struct SurfaceSession {
    child: Child,
    stdin: ChildStdin,
    _stdout: BufReader<ChildStdout>,
    cols: u16,
    rows: u16,
    nerd_icons: bool,
}

impl SurfaceSession {
    fn spawn(module_dir: &Path, cfg: &FullAndroidConfig) -> io::Result<Self> {
        let jar_path = module_dir.join("bin/bootvine-surface.jar");
        let font_path = module_dir.join("fonts/bootvine-mono.ttf");
        let classpath = format!("/system/framework/services.jar:{}", jar_path.display());
        let mut command = Command::new("/system/bin/app_process");
        command
            .env("CLASSPATH", classpath)
            .arg(format!("-Djava.library.path={SURFACE_JAVA_LIBRARY_PATH}"))
            .arg("/system/bin")
            .arg("bootvine.SurfaceHost")
            .arg("--font")
            .arg(&font_path)
            .arg("--columns")
            .arg(cfg.display.columns.to_string())
            .arg("--pad-top")
            .arg(cfg.display.pad_top.to_string())
            .arg("--pad-bottom")
            .arg(cfg.display.pad_bottom.to_string())
            .arg("--pad-x")
            .arg(cfg.display.pad_x.to_string())
            .arg("--line-height")
            .arg(cfg.display.line_height_percent.to_string())
            .arg("--bg-opacity")
            .arg(cfg.display.bg_opacity.to_string())
            .arg("--fade-ms")
            .arg(cfg.display.fade_out_ms.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        let mut child = command.spawn()?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("missing stdout from SurfaceHost"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("missing stdin from SurfaceHost"))?;
        let mut reader = BufReader::new(stdout);
        let mut handshake = String::new();
        reader.read_line(&mut handshake)?;
        let Some((cols, rows, surface_nerd)) = parse_grid_handshake(&handshake) else {
            let _ = child.kill();
            let status_note = match child.wait() {
                Ok(status) => format!("{status}"),
                Err(err) => format!("{err}"),
            };
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!(
                    "invalid SurfaceHost handshake {:?} ({status_note})",
                    handshake.trim()
                ),
            ));
        };
        let nerd_icons = cfg.display.nerd_icons.resolve(surface_nerd);
        Ok(Self {
            child,
            stdin,
            _stdout: reader,
            cols,
            rows,
            nerd_icons,
        })
    }

    fn send_frame(&mut self, packet: &[u8]) -> io::Result<()> {
        self.stdin.write_all(packet)?;
        self.stdin.flush()
    }

    fn close(mut self) {
        drop(self.stdin);
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct ProbeCursors {
    phoenix: usize,
    bootprof: usize,
    kpi: usize,
}

fn parse_grid_handshake(line: &str) -> Option<(u16, u16, bool)> {
    let rest = line.trim().strip_prefix("GRID ")?;
    let mut parts = rest.split_whitespace();
    let cols: u16 = parts.next()?.parse().inspect_err(|_| ()).ok()?;
    let rows: u16 = parts.next()?.parse().inspect_err(|_| ()).ok()?;
    let nerd = parts.next()? == "1";
    Some((cols.max(40), rows.max(20), nerd))
}

fn resolve_module_dir(explicit: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = explicit {
        return dir;
    }
    if let Ok(exe) = env::current_exe()
        && let Some(bin_dir) = exe.parent()
        && let Some(mod_dir) = bin_dir.parent()
    {
        return mod_dir.to_path_buf();
    }
    PathBuf::from("/data/adb/modules/bootvine")
}

fn load_config(module_dir: &Path, explicit: Option<PathBuf>) -> FullAndroidConfig {
    let candidate = explicit.unwrap_or_else(|| module_dir.join("config.toml"));
    FullAndroidConfig::load_from_path(&candidate)
}

fn build_synth_options(cfg: &FullAndroidConfig) -> SynthesizerOptions {
    let mut defaults = SynthesizerOptions {
        show_root_modules: cfg.android.origin.show_root_modules,
        ..SynthesizerOptions::default()
    };
    for extra in &cfg.android.extra_daemons {
        let trimmed = extra.trim();
        if !trimmed.is_empty() {
            defaults.extra_daemons.insert(trimmed.to_owned());
        }
    }
    for ignored in &cfg.android.ignored_failures {
        let trimmed = ignored.trim();
        if !trimmed.is_empty() {
            defaults.ignored_failures.insert(trimmed.to_owned());
        }
    }
    defaults
}

fn run_command_stdout(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .map_or_else(
            |_| String::new(),
            |out| String::from_utf8(out.stdout).unwrap_or_default(),
        )
}

fn discover_enabled_ksu_modules(modules_root: &Path) -> Vec<AndroidEvent> {
    let Ok(entries) = fs::read_dir(modules_root) else {
        return Vec::new();
    };
    let mut events = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(folder_name) = dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if folder_name == "bootvine"
            || dir.join("disable").exists()
            || dir.join("remove").exists()
        {
            continue;
        }
        let has_scripts = dir.join("post-fs-data.sh").exists() || dir.join("service.sh").exists();
        if !has_scripts {
            continue;
        }
        let prop_text = fs::read_to_string(dir.join("module.prop")).unwrap_or_default();
        let name = prop_text
            .lines()
            .find_map(|line| line.strip_prefix("name="))
            .unwrap_or(folder_name)
            .trim()
            .to_owned();
        events.push(AndroidEvent::ModuleDiscovered {
            id: folder_name.to_owned(),
            name,
        });
    }
    events
}

fn drain_dev_kmsg_backlog(events: &mut Vec<AndroidEvent>) {
    let Ok(fd) = open("/dev/kmsg", OFlags::RDONLY | OFlags::NONBLOCK, Mode::empty()) else {
        return;
    };
    let mut buf = [0u8; 8192];
    loop {
        match read(&fd, &mut buf) {
            Ok(0) => break,
            Ok(len) => {
                if let Ok(line) = from_utf8(&buf[..len])
                    && let Some(event) = parse_kmsg_or_dmesg_line(line)
                {
                    events.push(event);
                }
            }
            Err(Errno::PIPE) => {}
            Err(_) => break,
        }
    }
}

fn spawn_live_kmsg_watcher(sender: Sender<AndroidEvent>) {
    thread::spawn(move || {
        let Ok(file) = File::open("/dev/kmsg") else {
            return;
        };
        let mut reader = BufReader::new(file);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    if let Some(event) = parse_kmsg_or_dmesg_line(&line)
                        && sender.send(event).is_err()
                    {
                        break;
                    }
                }
                Err(err) if err.kind() == ErrorKind::BrokenPipe => {}
                Err(_) => break,
            }
        }
    });
}

fn spawn_live_logcat_watcher(sender: Sender<AndroidEvent>, allow_vendor_probe: bool) {
    thread::spawn(move || {
        loop {
            let buffers = if allow_vendor_probe {
                "main,system,events,crash"
            } else {
                "main,system,crash"
            };
            let Ok(mut child) = Command::new("/system/bin/logcat")
                .args(["-v", "monotonic", "-v", "uid", "-b", buffers])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            else {
                thread::sleep(Duration::from_millis(250));
                continue;
            };
            if let Some(stdout) = child.stdout.take() {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(event) = parse_monotonic_logcat_line(&line) {
                        if !allow_vendor_probe
                            && matches!(event, AndroidEvent::VendorProbe { .. })
                        {
                            continue;
                        }
                        if sender.send(event).is_err() {
                            let _ = child.kill();
                            return;
                        }
                    }
                }
            }
            let _ = child.wait();
            thread::sleep(Duration::from_millis(200));
        }
    });
}

fn log_live_milestone(message: &str) {
    let now = monotonic_now();
    let secs = now.as_secs();
    let millis = now.subsec_millis();
    eprintln!("[bootvine {secs}.{millis:03}s] {message}");
}

fn is_bootanim_started_or_finished() -> bool {
    let bootanim_state = run_command_stdout("/system/bin/getprop", &["init.svc.bootanim"]);
    let trimmed = bootanim_state.trim();
    if trimmed == "running" || trimmed == "stopped" {
        return true;
    }
    let bootanim_exit = run_command_stdout("/system/bin/getprop", &["service.bootanim.exit"]);
    !bootanim_exit.trim().is_empty()
}

fn is_zygote_running() -> bool {
    let z64 = run_command_stdout("/system/bin/getprop", &["init.svc.zygote"]);
    if z64.trim() == "running" {
        return true;
    }
    let z32 = run_command_stdout("/system/bin/getprop", &["init.svc.zygote_secondary"]);
    z32.trim() == "running"
}

fn is_surfaceflinger_binder_registered() -> bool {
    run_command_stdout("/system/bin/service", &["check", "SurfaceFlinger"]).contains(": found")
}

fn wait_for_surfaceflinger_ready(deadline: Duration) -> bool {
    let mut sf_running_since: Option<Duration> = None;
    while monotonic_now() < deadline {
        let now = monotonic_now();
        let state = run_command_stdout("/system/bin/getprop", &["init.svc.surfaceflinger"]);
        if state.trim() == "running" && Path::new("/apex/com.android.art").exists() {
            let running_mark = *sf_running_since.get_or_insert(now);
            if is_surfaceflinger_binder_registered() {
                let settle_elapsed = now.checked_sub(running_mark).unwrap_or(Duration::ZERO);
                if is_bootanim_started_or_finished()
                    || settle_elapsed >= SURFACEFLINGER_FALLBACK_SETTLE
                {
                    return true;
                }
            }
        } else {
            sf_running_since = None;
        }
        thread::sleep(SURFACEFLINGER_POLL);
    }
    false
}

fn fit_origin_for_columns(origin: &BootOrigin, cols: u16) -> BootOrigin {
    if cols >= 84 {
        return origin.clone();
    }
    let shorten_parens = |s: &str| -> String {
        s.split_once(" (")
            .or_else(|| s.split_once('('))
            .map_or_else(|| s.to_owned(), |(head, _)| head.trim().to_owned())
    };
    let budget = usize::from(cols.checked_sub(14).unwrap_or(36));
    let mut host = origin.host.clone();
    let mut system = origin.system.clone();
    let mut kernel = origin.kernel.clone();

    let total_len = |h: &str, sys: Option<&str>, k: &str| -> usize {
        h.chars().count() + sys.map_or(0, |v| v.chars().count()) + k.chars().count() + 12
    };

    if total_len(&host, system.as_deref(), &kernel) > budget {
        host = shorten_parens(&host);
        if let Some(sys_str) = system.as_deref() {
            system = Some(shorten_parens(sys_str));
        }
    }
    if total_len(&host, system.as_deref(), &kernel) > budget
        && let Some(short_k) = kernel.split('-').next()
    {
        kernel = short_k.trim().to_owned();
    }
    BootOrigin {
        host,
        system,
        generation: origin.generation.clone(),
        kernel,
    }
}

fn render_frame_buffer(
    state: &BootState,
    origin: &BootOrigin,
    cfg: &FullAndroidConfig,
    glyphs: &Glyphs,
    now: Duration,
    cols: u16,
    rows: u16,
) -> Buffer {
    let area = Rect::new(0, 0, cols, rows);
    let mut buffer = Buffer::empty(area);
    let projection = project_boot(state, &cfg.screen.timing, now);
    let colors = cfg.resolved_colors();
    let compact_cols = cfg.display.column_layout.use_compact_for_width(cols);
    let fitted_origin = fit_origin_for_columns(origin, cols);
    let view = BootView {
        state,
        projection: &projection,
        colors,
        timing: &cfg.screen.timing,
        glyphs,
        now,
        origin: &fitted_origin,
        password_prompt: None,
        panels: cfg.panels.to_panel_options(compact_cols),
    };
    view.render(area, &mut buffer);
    buffer
}

fn glyphs_for(nerd_icons: bool) -> Glyphs {
    if nerd_icons {
        Glyphs::fitting(|_| true)
    } else {
        Glyphs::default()
    }
}

fn read_origin_from_system(props_text: &str, cfg: &FullAndroidConfig) -> BootOrigin {
    let uname = run_command_stdout("/system/bin/uname", &["-r"]);
    extract_boot_origin_with_options(props_text, uname.trim(), &cfg.android.origin)
}

fn poll_incremental_file(
    path: &str,
    seen_lines: &mut usize,
    parser: fn(&str) -> Option<AndroidEvent>,
) -> Vec<AndroidEvent> {
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut events = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if idx < *seen_lines {
            continue;
        }
        *seen_lines = idx + 1;
        if let Some(event) = parser(line) {
            events.push(event);
        }
    }
    events
}

fn poll_new_vendor_probe_events(offsets: &mut ProbeCursors) -> Vec<AndroidEvent> {
    let mut events = poll_incremental_file(
        "/proc/phoenix",
        &mut offsets.phoenix,
        parse_phoenix_line,
    );
    events.extend(poll_incremental_file(
        "/proc/bootprof",
        &mut offsets.bootprof,
        parse_bootprof_line,
    ));
    events.extend(poll_incremental_file(
        "/sys/kernel/boot_kpi/kpi_values",
        &mut offsets.kpi,
        parse_boot_kpi_line,
    ));
    events
}

fn is_sys_boot_completed() -> bool {
    if run_command_stdout("/system/bin/getprop", &["sys.boot_completed"]).trim() == "1" {
        return true;
    }
    run_command_stdout("/system/bin/getprop", &["dev.bootcomplete"]).trim() == "1"
        && run_command_stdout("/system/bin/getprop", &["service.bootanim.exit"]).trim() == "1"
}

fn initialize_live_boot_state(
    cfg: &FullAndroidConfig,
) -> (
    BootState,
    AndroidBootSynthesizer,
    BootOrigin,
    ProbeCursors,
) {
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
    }

    if cfg.android.origin.show_root_modules {
        for module_event in discover_enabled_ksu_modules(Path::new("/data/adb/modules")) {
            for change in synth.ingest(module_event) {
                state.apply(change);
            }
        }
    }

    let props_text = run_command_stdout("/system/bin/getprop", &[]);
    let origin = read_origin_from_system(&props_text, cfg);
    for prop_event in parse_boottime_properties(&props_text, Duration::from_secs(30)) {
        for change in synth.ingest(prop_event) {
            state.apply(change);
        }
    }

    if cfg.android.sources.enable_kmsg {
        let mut backlog = Vec::new();
        drain_dev_kmsg_backlog(&mut backlog);
        for event in backlog {
            for change in synth.ingest(event) {
                state.apply(change);
            }
        }
    }

    let mut offsets = ProbeCursors::default();
    if cfg.android.sources.enable_vendor_probe {
        for probe_event in poll_new_vendor_probe_events(&mut offsets) {
            for change in synth.ingest(probe_event) {
                state.apply(change);
            }
        }
    }
    (state, synth, origin, offsets)
}

fn pump_live_boot_events(
    rx: &Receiver<AndroidEvent>,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
    offsets: &mut ProbeCursors,
    last_prop_poll: &mut Duration,
    cfg: &FullAndroidConfig,
    now: Duration,
) {
    while let Ok(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }

    if now.checked_sub(*last_prop_poll).unwrap_or(Duration::ZERO) >= Duration::from_millis(160) {
        *last_prop_poll = now;
        if cfg.android.sources.enable_vendor_probe {
            for probe_event in poll_new_vendor_probe_events(offsets) {
                for change in synth.ingest(probe_event) {
                    state.apply(change);
                }
            }
        }

        let props_text = run_command_stdout("/system/bin/getprop", &[]);
        for prop_event in parse_boottime_properties(&props_text, Duration::from_secs(40)) {
            for change in synth.ingest(prop_event) {
                state.apply(change);
            }
        }

        if synth.is_stage_one()
            && !cfg.android.sources.enable_logcat
            && now >= Duration::from_secs(8)
            && is_zygote_running()
        {
            log_live_milestone("advancing to Stage 2 via Basic Edition property fallback");
            for change in synth.advance_basic_stage_two(now) {
                state.apply(change);
            }
        } else if synth.is_stage_one()
            && now >= Duration::from_secs(14)
            && is_zygote_running()
            && is_bootanim_started_or_finished()
        {
            log_live_milestone("advancing to Stage 2 via silent-logcat fallback");
            for change in synth.advance_basic_stage_two(now) {
                state.apply(change);
            }
        }

        if !state.is_complete() && is_sys_boot_completed() {
            log_live_milestone("detected sys.boot_completed=1");
            for change in synth.finish_boot(now) {
                state.apply(change);
            }
        }
    }
}

fn try_open_live_surface(
    module_dir: &Path,
    cfg: &FullAndroidConfig,
    spawn_attempts: &mut u32,
) -> Option<SurfaceSession> {
    *spawn_attempts = spawn_attempts.checked_add(1).unwrap_or(MAX_SURFACE_RETRIES);
    let attempt = *spawn_attempts;
    match SurfaceSession::spawn(module_dir, cfg) {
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

struct LiveLoopContext<'a> {
    module_dir: &'a Path,
    cfg: &'a FullAndroidConfig,
    origin: &'a BootOrigin,
    hard_deadline: Duration,
}

fn drive_live_render_loop(
    ctx: &LiveLoopContext<'_>,
    rx: &Receiver<AndroidEvent>,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
    offsets: &mut ProbeCursors,
) {
    let frame_interval = ctx.cfg.android.frame_interval();
    let mut surface: Option<SurfaceSession> = None;
    let mut spawn_attempts = 0u32;
    let mut previous_buffer: Option<Buffer> = None;
    let mut completed_at: Option<Duration> = None;
    let mut last_prop_poll = Duration::ZERO;

    while monotonic_now() < ctx.hard_deadline {
        let now = monotonic_now();
        pump_live_boot_events(rx, synth, state, offsets, &mut last_prop_poll, ctx.cfg, now);

        if state.is_complete() {
            let finished_mark = *completed_at.get_or_insert(now);
            if now
                .checked_sub(finished_mark)
                .unwrap_or(Duration::ZERO)
                >= ctx.cfg.screen.timing.keep_final_frame_for
            {
                break;
            }
        }

        if surface.is_none() {
            if state.is_complete() || spawn_attempts >= MAX_SURFACE_RETRIES {
                log_live_milestone("stopping without active SurfaceHost session");
                break;
            }
            let Some(session) = try_open_live_surface(ctx.module_dir, ctx.cfg, &mut spawn_attempts)
            else {
                thread::sleep(SURFACE_RETRY_DELAY);
                continue;
            };
            previous_buffer = None;
            surface = Some(session);
        }

        if let Some(active_surface) = surface.as_mut() {
            let glyphs = glyphs_for(active_surface.nerd_icons);
            let current_buffer = render_frame_buffer(
                state,
                ctx.origin,
                ctx.cfg,
                &glyphs,
                now,
                active_surface.cols,
                active_surface.rows,
            );
            let packet = encode_frame_diff(previous_buffer.as_ref(), &current_buffer);
            if let Err(err) = active_surface.send_frame(&packet) {
                log_live_milestone(&format!("SurfaceHost frame write failed: {err}"));
                if let Some(dead) = surface.take() {
                    dead.close();
                }
                previous_buffer = None;
                if state.is_complete() || spawn_attempts >= MAX_SURFACE_RETRIES {
                    break;
                }
                thread::sleep(SURFACE_RETRY_DELAY);
                continue;
            }
            previous_buffer = Some(current_buffer);
        }
        thread::sleep(frame_interval);
    }

    if let Some(active_surface) = surface {
        active_surface.close();
    }
}

fn run_live_boot(module_dir: &Path, cfg: &FullAndroidConfig) {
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

    let (mut state, mut synth, origin, mut offsets) = initialize_live_boot_state(cfg);
    let (tx, rx): (Sender<AndroidEvent>, Receiver<AndroidEvent>) = mpsc::channel();
    if cfg.android.sources.enable_kmsg {
        spawn_live_kmsg_watcher(tx.clone());
    }
    if cfg.android.sources.enable_logcat {
        spawn_live_logcat_watcher(tx, cfg.android.sources.enable_vendor_probe);
    } else {
        drop(tx);
    }

    log_live_milestone("waiting for SurfaceFlinger and ART readiness");
    let sf_wait_deadline = start_clock
        .checked_add(Duration::from_secs(cfg.android.sf_wait_seconds))
        .unwrap_or(hard_deadline);
    if !wait_for_surfaceflinger_ready(sf_wait_deadline) {
        log_live_milestone("timed out waiting for SurfaceFlinger; exiting");
        return;
    }
    log_live_milestone("SurfaceFlinger ready; entering render loop");

    let ctx = LiveLoopContext {
        module_dir,
        cfg,
        origin: &origin,
        hard_deadline,
    };
    drive_live_render_loop(&ctx, &rx, &mut synth, &mut state, &mut offsets);
    log_live_milestone("live mode finished cleanly");
}

fn append_recorded_vendor_probes(
    joined: impl Fn(&str) -> PathBuf,
    timed_events: &mut Vec<AndroidEvent>,
) -> Duration {
    let mut system_server_anchor = Duration::from_millis(9400);
    if let Ok(phoenix_text) = fs::read_to_string(joined("proc/phoenix")) {
        for line in phoenix_text.lines() {
            if let Some(event) = parse_phoenix_line(line) {
                if let AndroidEvent::PhoenixStage { at, ref stage, .. } = event
                    && stage == "STAGE_ANDROID_SYSTEMSERVER_INIT_START"
                {
                    system_server_anchor = at;
                }
                if event
                    .timestamp()
                    .is_some_and(|ts| ts <= Duration::from_secs(40))
                {
                    timed_events.push(event);
                }
            }
        }
    }
    for (rel_path, parser) in [
        ("proc/bootprof", parse_bootprof_line as fn(&str) -> Option<AndroidEvent>),
        ("sys/kernel/boot_kpi/kpi_values", parse_boot_kpi_line),
    ] {
        if let Ok(text) = fs::read_to_string(joined(rel_path)) {
            for line in text.lines() {
                if let Some(event) = parser(line)
                    && event
                        .timestamp()
                        .is_some_and(|ts| ts <= Duration::from_secs(40))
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
    if let Ok(logcat_text) = fs::read_to_string(joined("data/adb/ksu/log/logcat.log")) {
        let parsed = parse_wallclock_logcat_lines(&logcat_text, system_server_anchor);
        timed_events.extend(parsed.into_iter().filter(|ev| {
            cfg.android.sources.enable_vendor_probe
                || !matches!(ev, AndroidEvent::VendorProbe { .. })
        }));
    } else if root_prefix == Path::new("/") {
        let buffers = if cfg.android.sources.enable_vendor_probe {
            "main,system,events,crash"
        } else {
            "main,system,crash"
        };
        let live_dump = run_command_stdout(
            "/system/bin/logcat",
            &["-d", "-v", "monotonic", "-v", "uid", "-b", buffers],
        );
        for line in live_dump.lines() {
            if let Some(ev) = parse_monotonic_logcat_line(line)
                && ev
                    .timestamp()
                    .is_some_and(|ts| ts <= Duration::from_secs(45))
            {
                timed_events.push(ev);
            }
        }
    }
}

fn collect_recorded_boot_events(
    root_prefix: &Path,
    cfg: &FullAndroidConfig,
) -> (BootOrigin, Vec<AndroidEvent>, Duration) {
    let joined = |rel: &str| {
        if root_prefix == Path::new("/") {
            PathBuf::from(format!("/{rel}"))
        } else {
            root_prefix.join(rel)
        }
    };
    let props_text = fs::read_to_string(joined("props.txt"))
        .unwrap_or_else(|_| run_command_stdout("/system/bin/getprop", &[]));
    let uname_text = fs::read_to_string(joined("uname.txt"))
        .unwrap_or_else(|_| run_command_stdout("/system/bin/uname", &["-r"]));
    let origin =
        extract_boot_origin_with_options(&props_text, uname_text.trim(), &cfg.android.origin);

    let mut modules = if cfg.android.origin.show_root_modules {
        discover_enabled_ksu_modules(&joined("data/adb/modules"))
    } else {
        Vec::new()
    };
    let mut timed_events: Vec<AndroidEvent> =
        parse_boottime_properties(&props_text, Duration::from_secs(30));

    if cfg.android.sources.enable_kmsg {
        let dmesg_text = fs::read_to_string(joined("data/adb/ksu/log/dmesg.log"))
            .unwrap_or_else(|_| run_command_stdout("/system/bin/dmesg", &[]));
        for line in dmesg_text.lines() {
            if let Some(event) = parse_kmsg_or_dmesg_line(line)
                && event
                    .timestamp()
                    .is_some_and(|ts| ts <= Duration::from_secs(35))
            {
                timed_events.push(event);
            }
        }
    }

    let system_server_anchor = if cfg.android.sources.enable_vendor_probe {
        append_recorded_vendor_probes(joined, &mut timed_events)
    } else {
        Duration::from_millis(9400)
    };

    if cfg.android.sources.enable_logcat {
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
        timed_events.push(AndroidEvent::BootCompleted { at: max_ts });
    }

    modules.extend(timed_events);
    (origin, modules, max_ts)
}

fn run_preview(module_dir: &Path, root_prefix: &Path, cfg: &FullAndroidConfig) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
    }

    let mut surface = SurfaceSession::spawn(module_dir, cfg)?;
    let glyphs = glyphs_for(surface.nerd_icons);
    let mut previous_buffer: Option<Buffer> = None;

    let mut cursor = 0usize;
    while cursor < events.len() && events[cursor].timestamp().is_none() {
        for change in synth.ingest(events[cursor].clone()) {
            state.apply(change);
        }
        cursor += 1;
    }

    let (speed_num, speed_den) = cfg.android.preview_speed_ratio();
    let frame_interval = cfg.android.frame_interval();
    let basic_stage_two_mark = end_boot_ts / 2;
    let preview_epoch = monotonic_now();
    let mut completed_real_clock: Option<Duration> = None;

    loop {
        let real_elapsed = monotonic_now()
            .checked_sub(preview_epoch)
            .unwrap_or(Duration::ZERO);
        let simulated_now = real_elapsed
            .checked_mul(speed_num)
            .map_or(end_boot_ts, |scaled| scaled / speed_den);

        while cursor < events.len() {
            let ev_ts = events[cursor].timestamp().unwrap_or(Duration::ZERO);
            if ev_ts > simulated_now {
                break;
            }
            for change in synth.ingest(events[cursor].clone()) {
                state.apply(change);
            }
            cursor += 1;
        }

        if synth.is_stage_one() && simulated_now >= basic_stage_two_mark && simulated_now < end_boot_ts {
            for change in synth.advance_basic_stage_two(simulated_now) {
                state.apply(change);
            }
        }

        if simulated_now >= end_boot_ts && !state.is_complete() {
            for change in synth.finish_boot(end_boot_ts) {
                state.apply(change);
            }
        }

        let display_now = simulated_now.min(end_boot_ts);
        let current_buffer = render_frame_buffer(
            &state,
            &origin,
            cfg,
            &glyphs,
            display_now,
            surface.cols,
            surface.rows,
        );
        let packet = encode_frame_diff(previous_buffer.as_ref(), &current_buffer);
        if surface.send_frame(&packet).is_err() {
            break;
        }
        previous_buffer = Some(current_buffer);

        if state.is_complete() {
            let mark = *completed_real_clock.get_or_insert(real_elapsed);
            if real_elapsed.checked_sub(mark).unwrap_or(Duration::ZERO)
                >= cfg.screen.timing.keep_final_frame_for
            {
                break;
            }
        }
        thread::sleep(frame_interval);
    }

    surface.close();
    Ok(())
}

fn dump_text_snapshot(root_prefix: &Path, cfg: &FullAndroidConfig) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
    }
    for event in events {
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }
    let buffer = render_frame_buffer(
        &state,
        &origin,
        cfg,
        &Glyphs::default(),
        end_boot_ts,
        cfg.display.columns.max(48),
        40,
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

fn parse_cli_lang(raw: Option<&str>) -> Option<UiLang> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        None
    } else {
        Some(UiLang::from_locale_tag(trimmed))
    }
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let module_dir = resolve_module_dir(cli.module_dir);
    let config = load_config(&module_dir, cli.config);
    let explicit_lang = parse_cli_lang(cli.lang.as_deref());
    match cli.mode {
        RunMode::Live => {
            run_live_boot(&module_dir, &config);
            ExitCode::SUCCESS
        }
        RunMode::Preview => match run_preview(&module_dir, &cli.root_prefix, &config) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[bootvine] preview error: {err}");
                ExitCode::FAILURE
            }
        },
        RunMode::DumpText => match dump_text_snapshot(&cli.root_prefix, &config) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[bootvine] dump-text error: {err}");
                ExitCode::FAILURE
            }
        },
        RunMode::Probe => {
            let report = probe_live_compatibility_with_lang(&module_dir, &config, explicit_lang);
            let mut stdout = io::stdout();
            let _ = write!(stdout, "{}", format_human_report(&report));
            if report.hardware_tier == BootvineTier::Unsupported {
                ExitCode::from(2)
            } else {
                ExitCode::SUCCESS
            }
        }
        RunMode::ProbeJson => {
            let report = probe_live_compatibility_with_lang(&module_dir, &config, explicit_lang);
            let mut stdout = io::stdout();
            let _ = write!(stdout, "{}", format_json_report(&report, &config));
            ExitCode::SUCCESS
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_grid_handshake;

    #[test]
    fn parses_valid_grid_handshake_and_rejects_broken_pipe_lines() {
        assert_eq!(parse_grid_handshake("GRID 76 58 1\n"), Some((76, 58, true)));
        assert_eq!(parse_grid_handshake("GRID 30 12 0"), Some((40, 20, false)));
        assert_eq!(parse_grid_handshake(""), None);
        assert_eq!(parse_grid_handshake("FATAL EXCEPTION"), None);
    }
}
