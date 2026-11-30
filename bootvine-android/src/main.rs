#![forbid(unsafe_code)]

use std::{
    cmp::Ordering,
    env,
    fs::{self, File},
    io::{self, BufRead, BufReader, ErrorKind, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    str::from_utf8,
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::Duration,
};

use bootvine_android::{
    android_vocabulary::android_vocabulary,
    boot_events::{
        AndroidEvent, extract_boot_origin, parse_boottime_properties, parse_kmsg_or_dmesg_line,
        parse_monotonic_logcat_line, parse_phoenix_line, parse_wallclock_logcat_lines,
    },
    frame_protocol::encode_frame_diff,
    monotonic_clock::monotonic_now,
    synthesizer::AndroidBootSynthesizer,
};
use bootvine_screen::{
    boot_model::{BootState, Phase, boot_origin::BootOrigin},
    boot_view::{BootView, console_palette::ConsolePalette, project_boot},
    screen_settings::{
        color_scheme::ColorChoice,
        config_file::{Config, Timing},
        font_glyphs::Glyphs,
    },
};
use clap::{Parser, ValueEnum};
use ratatui_core::{buffer::Buffer, layout::Rect, widgets::Widget};
use rustix::{
    fs::{Mode, OFlags, open},
    io::{Errno, read},
};

const FRAME_INTERVAL: Duration = Duration::from_millis(16);
const SURFACEFLINGER_POLL: Duration = Duration::from_millis(80);
const SURFACEFLINGER_FALLBACK_SETTLE: Duration = Duration::from_millis(2500);
const SURFACE_RETRY_DELAY: Duration = Duration::from_millis(200);
const MAX_SURFACE_RETRIES: u32 = 15;
const MAX_LIVE_RUNTIME: Duration = Duration::from_secs(90);
const PREVIEW_SPEEDUP_NUMERATOR: u32 = 5;
const PREVIEW_SPEEDUP_DENOMINATOR: u32 = 2;
const DEFAULT_COLUMNS: u16 = 78;
const SURFACE_JAVA_LIBRARY_PATH: &str = "/system/lib64:/system_ext/lib64:/apex/com.android.adbd/lib64:/apex/com.android.os.statsd/lib64:/apex/com.android.configinfrastructure/lib64";

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
enum RunMode {
    Live,
    Preview,
    DumpText,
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
    fn spawn(module_dir: &Path) -> io::Result<Self> {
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
        let Some((cols, rows, nerd_icons)) = parse_grid_handshake(&handshake) else {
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

fn load_config(module_dir: &Path, explicit: Option<PathBuf>) -> Config {
    let candidate = explicit.unwrap_or_else(|| module_dir.join("config.toml"));
    if let Ok(text) = fs::read_to_string(&candidate)
        && let Ok(parsed) = text.parse::<Config>()
    {
        return parsed;
    }
    Config {
        colors: ColorChoice::Automatic,
        timing: Timing {
            keep_finished_units_for: Duration::from_millis(1600),
            hide_runs_shorter_than: Duration::from_millis(250),
            keep_final_frame_for: Duration::from_secs(2),
            wait_for_display_manager: Duration::from_secs(5),
        },
    }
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

fn spawn_live_logcat_watcher(sender: Sender<AndroidEvent>) {
    thread::spawn(move || {
        loop {
            let Ok(mut child) = Command::new("/system/bin/logcat")
                .args([
                    "-v",
                    "monotonic",
                    "-v",
                    "uid",
                    "-b",
                    "main,system,events,crash",
                ])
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
                    if let Some(event) = parse_monotonic_logcat_line(&line)
                        && sender.send(event).is_err()
                    {
                        let _ = child.kill();
                        return;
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

fn render_frame_buffer(
    state: &BootState,
    origin: &BootOrigin,
    config: &Config,
    glyphs: &Glyphs,
    now: Duration,
    cols: u16,
    rows: u16,
) -> Buffer {
    let area = Rect::new(0, 0, cols, rows);
    let mut buffer = Buffer::empty(area);
    let projection = project_boot(state, &config.timing, now);
    let colors = config.colors.resolved(ConsolePalette::TrueColorTerminal);
    let view = BootView {
        state,
        projection: &projection,
        colors,
        timing: &config.timing,
        glyphs,
        now,
        origin,
        password_prompt: None,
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

fn read_origin_from_system(props_text: &str) -> BootOrigin {
    let uname = run_command_stdout("/system/bin/uname", &["-r"]);
    extract_boot_origin(props_text, uname.trim())
}

fn poll_new_phoenix_events(seen_lines: &mut usize) -> Vec<AndroidEvent> {
    let Ok(text) = fs::read_to_string("/proc/phoenix") else {
        return Vec::new();
    };
    let mut events = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if idx < *seen_lines {
            continue;
        }
        *seen_lines = idx + 1;
        if let Some(event) = parse_phoenix_line(line) {
            events.push(event);
        }
    }
    events
}

fn is_sys_boot_completed() -> bool {
    run_command_stdout("/system/bin/getprop", &["sys.boot_completed"]).trim() == "1"
}

fn initialize_live_boot_state() -> (BootState, AndroidBootSynthesizer, BootOrigin, usize) {
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.apply(change);
    }

    for module_event in discover_enabled_ksu_modules(Path::new("/data/adb/modules")) {
        for change in synth.ingest(module_event) {
            state.apply(change);
        }
    }

    let props_text = run_command_stdout("/system/bin/getprop", &[]);
    let origin = read_origin_from_system(&props_text);
    for prop_event in parse_boottime_properties(&props_text, Duration::from_secs(30)) {
        for change in synth.ingest(prop_event) {
            state.apply(change);
        }
    }

    let mut backlog = Vec::new();
    drain_dev_kmsg_backlog(&mut backlog);
    for event in backlog {
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }

    let mut seen_phoenix = 0usize;
    for phoenix_event in poll_new_phoenix_events(&mut seen_phoenix) {
        for change in synth.ingest(phoenix_event) {
            state.apply(change);
        }
    }
    (state, synth, origin, seen_phoenix)
}

fn pump_live_boot_events(
    rx: &Receiver<AndroidEvent>,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
    seen_phoenix: &mut usize,
    last_prop_poll: &mut Duration,
    now: Duration,
) {
    while let Ok(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }

    if now.checked_sub(*last_prop_poll).unwrap_or(Duration::ZERO) >= Duration::from_millis(160) {
        *last_prop_poll = now;
        for phoenix_event in poll_new_phoenix_events(seen_phoenix) {
            for change in synth.ingest(phoenix_event) {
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
    spawn_attempts: &mut u32,
) -> Option<SurfaceSession> {
    *spawn_attempts = spawn_attempts.checked_add(1).unwrap_or(MAX_SURFACE_RETRIES);
    let attempt = *spawn_attempts;
    match SurfaceSession::spawn(module_dir) {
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

fn run_live_boot(module_dir: &Path, config: &Config) {
    let start_clock = monotonic_now();
    log_live_milestone("live mode starting");
    if is_sys_boot_completed() {
        log_live_milestone("sys.boot_completed already set; exiting");
        return;
    }
    let hard_deadline = start_clock
        .checked_add(MAX_LIVE_RUNTIME)
        .unwrap_or(MAX_LIVE_RUNTIME);

    let (mut state, mut synth, origin, mut seen_phoenix) = initialize_live_boot_state();
    let (tx, rx): (Sender<AndroidEvent>, Receiver<AndroidEvent>) = mpsc::channel();
    spawn_live_kmsg_watcher(tx.clone());
    spawn_live_logcat_watcher(tx);

    log_live_milestone("waiting for SurfaceFlinger and ART readiness");
    let sf_wait_deadline = start_clock
        .checked_add(Duration::from_secs(35))
        .unwrap_or(hard_deadline);
    if !wait_for_surfaceflinger_ready(sf_wait_deadline) {
        log_live_milestone("timed out waiting for SurfaceFlinger; exiting");
        return;
    }
    log_live_milestone("SurfaceFlinger ready; entering render loop");

    let mut surface: Option<SurfaceSession> = None;
    let mut spawn_attempts = 0u32;
    let mut previous_buffer: Option<Buffer> = None;
    let mut completed_at: Option<Duration> = None;
    let mut last_prop_poll = Duration::ZERO;

    while monotonic_now() < hard_deadline {
        let now = monotonic_now();
        pump_live_boot_events(
            &rx,
            &mut synth,
            &mut state,
            &mut seen_phoenix,
            &mut last_prop_poll,
            now,
        );

        if state.is_complete() {
            let finished_mark = *completed_at.get_or_insert(now);
            if now
                .checked_sub(finished_mark)
                .unwrap_or(Duration::ZERO)
                >= config.timing.keep_final_frame_for
            {
                break;
            }
        }

        if surface.is_none() {
            if state.is_complete() || spawn_attempts >= MAX_SURFACE_RETRIES {
                log_live_milestone("stopping without active SurfaceHost session");
                break;
            }
            let Some(session) = try_open_live_surface(module_dir, &mut spawn_attempts) else {
                thread::sleep(SURFACE_RETRY_DELAY);
                continue;
            };
            previous_buffer = None;
            surface = Some(session);
        }

        if let Some(active_surface) = surface.as_mut() {
            let glyphs = glyphs_for(active_surface.nerd_icons);
            let current_buffer = render_frame_buffer(
                &state,
                &origin,
                config,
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
        thread::sleep(FRAME_INTERVAL);
    }

    if let Some(active_surface) = surface {
        active_surface.close();
    }
    log_live_milestone("live mode finished cleanly");
}

fn collect_recorded_boot_events(root_prefix: &Path) -> (BootOrigin, Vec<AndroidEvent>, Duration) {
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
    let origin = extract_boot_origin(&props_text, uname_text.trim());
    let mut modules = discover_enabled_ksu_modules(&joined("data/adb/modules"));
    let mut timed_events: Vec<AndroidEvent> =
        parse_boottime_properties(&props_text, Duration::from_secs(25));

    let dmesg_text = fs::read_to_string(joined("data/adb/ksu/log/dmesg.log"))
        .unwrap_or_else(|_| run_command_stdout("/system/bin/dmesg", &[]));
    for line in dmesg_text.lines() {
        if let Some(event) = parse_kmsg_or_dmesg_line(line)
            && event
                .timestamp()
                .is_some_and(|ts| ts <= Duration::from_secs(25))
        {
            timed_events.push(event);
        }
    }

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
                    .is_some_and(|ts| ts <= Duration::from_secs(25))
                {
                    timed_events.push(event);
                }
            }
        }
    }

    if let Ok(logcat_text) = fs::read_to_string(joined("data/adb/ksu/log/logcat.log")) {
        timed_events.extend(parse_wallclock_logcat_lines(
            &logcat_text,
            system_server_anchor,
        ));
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
        .unwrap_or(Duration::from_secs(18))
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

fn run_preview(module_dir: &Path, root_prefix: &Path, config: &Config) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
    for change in synth.opening_changes() {
        state.apply(change);
    }

    let mut surface = SurfaceSession::spawn(module_dir)?;
    let glyphs = glyphs_for(surface.nerd_icons);
    let mut previous_buffer: Option<Buffer> = None;

    let mut cursor = 0usize;
    while cursor < events.len() && events[cursor].timestamp().is_none() {
        for change in synth.ingest(events[cursor].clone()) {
            state.apply(change);
        }
        cursor += 1;
    }

    let preview_epoch = monotonic_now();
    let mut completed_real_clock: Option<Duration> = None;

    loop {
        let real_elapsed = monotonic_now()
            .checked_sub(preview_epoch)
            .unwrap_or(Duration::ZERO);
        let simulated_now = real_elapsed
            .checked_mul(PREVIEW_SPEEDUP_NUMERATOR)
            .map_or(end_boot_ts, |scaled| scaled / PREVIEW_SPEEDUP_DENOMINATOR);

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

        if simulated_now >= end_boot_ts && !state.is_complete() {
            for change in synth.finish_boot(end_boot_ts) {
                state.apply(change);
            }
        }

        let display_now = simulated_now.min(end_boot_ts);
        let current_buffer = render_frame_buffer(
            &state,
            &origin,
            config,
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
                >= config.timing.keep_final_frame_for
            {
                break;
            }
        }
        thread::sleep(FRAME_INTERVAL);
    }

    surface.close();
    Ok(())
}

fn dump_text_snapshot(root_prefix: &Path, config: &Config) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::new();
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
        config,
        &Glyphs::default(),
        end_boot_ts,
        DEFAULT_COLUMNS,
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

fn main() -> io::Result<()> {
    let cli = Cli::parse();
    let module_dir = resolve_module_dir(cli.module_dir);
    let config = load_config(&module_dir, cli.config);
    match cli.mode {
        RunMode::Live => {
            run_live_boot(&module_dir, &config);
            Ok(())
        }
        RunMode::Preview => run_preview(&module_dir, &cli.root_prefix, &config),
        RunMode::DumpText => dump_text_snapshot(&cli.root_prefix, &config),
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
