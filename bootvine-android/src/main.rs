#![forbid(unsafe_code)]

use std::{
    cmp::Ordering,
    env,
    ffi::OsStr,
    fs,
    io::{self, BufRead, BufReader, ErrorKind, Write},
    mem::swap,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, ExitCode, Stdio, id as current_pid},
    str::from_utf8,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering as AtomicOrdering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use bootvine_android::{
    android_config::{
        DEFAULT_CMD_TIMEOUT, DisplayConfig, DisplayOrientation, DisplayStyle, FullAndroidConfig,
        IconMode, ThemePreset, compute_effective_columns, decode_utf8_lenient,
        probe_system_monet_rgb, run_command_with_timeout,
    },
    android_vocabulary::android_vocabulary,
    boot_events::{
        AndroidEvent, decode_utf8_lines, extract_boot_origin_with_options, parse_boot_kpi_line,
        parse_bootprof_line, parse_boottime_properties, parse_kmsg_or_dmesg_line,
        parse_monotonic_logcat_line, parse_phoenix_line, parse_wallclock_logcat_lines,
        supplement_props_from_partitions,
    },
    boot_report::{CaptureMode, Snapshot, TimeSource, format_snapshot_json},
    build_provenance::verify_module_provenance,
    compat_probe::{
        BootvineTier, UiLang, format_human_report, format_json_report,
        probe_live_compatibility_with_lang,
    },
    frame_protocol::encode_frame_diff,
    monotonic_clock::monotonic_now,
    synthesizer::{AndroidBootSynthesizer, SynthesizerOptions},
};
use bootvine_screen::{
    boot_model::{
        BootProgress, BootState, Phase,
        boot_origin::{BootOrigin, OriginDetail},
    },
    boot_view::{BootView, ShownPrompt, project_boot},
    screen_settings::{color_scheme::Colors, font_glyphs::Glyphs},
};
use clap::{Parser, ValueEnum};
use ratatui_core::{buffer::Buffer, layout::Rect, widgets::Widget};
use rustix::{
    fd::OwnedFd,
    fs::{FlockOperation, Mode, OFlags, flock, open},
    io::{Errno, read},
};

const SURFACEFLINGER_POLL: Duration = Duration::from_millis(80);
const SURFACEFLINGER_FALLBACK_SETTLE: Duration = Duration::from_millis(2500);
const SURFACE_RETRY_DELAY: Duration = Duration::from_millis(200);
const IDLE_KEEPALIVE_INTERVAL: Duration = Duration::from_millis(300);
const MAX_SURFACE_RETRIES: u32 = 15;
const LIVE_REPORT_PATH: &str = "/dev/bootvine-report.json";
const INSTANCE_LOCK_PATH: &str = "/dev/.bootvine.flock";
const INSTANCE_PID_PATH: &str = "/dev/bootvine.pid";
const PREVIEW_WALL_CLOCK_CAP: Duration = Duration::from_secs(180);

#[cfg(target_pointer_width = "64")]
const SURFACE_JAVA_LIBRARY_PATH: &str = "/system/lib64:/system_ext/lib64:/product/lib64:/vendor/lib64:/apex/com.android.art/lib64:/apex/com.android.i18n/lib64:/apex/com.android.runtime/lib64:/apex/com.android.adbd/lib64:/apex/com.android.os.statsd/lib64:/apex/com.android.configinfrastructure/lib64";

#[cfg(not(target_pointer_width = "64"))]
const SURFACE_JAVA_LIBRARY_PATH: &str = "/system/lib:/system_ext/lib:/product/lib:/vendor/lib:/apex/com.android.art/lib:/apex/com.android.i18n/lib:/apex/com.android.runtime/lib:/apex/com.android.adbd/lib:/apex/com.android.os.statsd/lib:/apex/com.android.configinfrastructure/lib";

#[cfg(target_pointer_width = "64")]
const ZYGOTE_RC_CANDIDATES: &[&str] = &[
    "/system/etc/init/hw/init.zygote64.rc",
    "/system/etc/init/hw/init.zygote64_32.rc",
    "/system/etc/init/hw/init.zygote32_64.rc",
    "/init.zygote64.rc",
    "/init.zygote64_32.rc",
    "/init.zygote32_64.rc",
    "/vendor/etc/init/hw/init.zygote64.rc",
];

#[cfg(not(target_pointer_width = "64"))]
const ZYGOTE_RC_CANDIDATES: &[&str] = &[
    "/system/etc/init/hw/init.zygote32.rc",
    "/system/etc/init/hw/init.zygote32_64.rc",
    "/system/etc/init/hw/init.zygote64_32.rc",
    "/init.zygote32.rc",
    "/init.zygote32_64.rc",
    "/init.zygote64_32.rc",
    "/vendor/etc/init/hw/init.zygote32.rc",
];

const INIT_ENVIRON_RC_CANDIDATES: &[&str] =
    &["/system/etc/init/hw/init.environ.rc", "/init.environ.rc"];

const PASSTHROUGH_ZYGOTE_ENV_KEYS: &[&str] = &[
    "ANDROID_ROOT",
    "ANDROID_DATA",
    "ANDROID_STORAGE",
    "ANDROID_ART_ROOT",
    "ANDROID_I18N_ROOT",
    "ANDROID_RUNTIME_ROOT",
    "ANDROID_TZDATA_ROOT",
    "SYSTEM_EXT_ROOT",
    "PRODUCT_ROOT",
    "VENDOR_ROOT",
    "ODM_ROOT",
    "BOOTCLASSPATH",
    "DEX2OATBOOTCLASSPATH",
    "SYSTEMSERVERCLASSPATH",
    "STANDALONE_SYSTEMSERVER_JARS",
    "VIRTGPU_KUMQUAT",
    "VIRTGPU_KUMQUAT_SOCKET",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
enum RunMode {
    Live,
    Preview,
    DumpText,
    Probe,
    ProbeJson,
    ReportJson,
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

    #[arg(long)]
    reconstruct: bool,
}

struct SurfaceHostProcess {
    child: Child,
    stdin: Option<ChildStdin>,
    fade_out_ms: u16,
    exited: bool,
}

impl SurfaceHostProcess {
    fn close_gracefully(&mut self) {
        if self.exited {
            return;
        }
        drop(self.stdin.take());
        let grace_ms = u64::from(self.fade_out_ms).checked_add(800).unwrap_or(3300);
        let deadline = Instant::now().checked_add(Duration::from_millis(grace_ms));
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => {
                    self.exited = true;
                    return;
                }
                Ok(None) => {
                    if deadline.is_some_and(|limit| Instant::now() >= limit) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(15));
                }
                Err(_) => break,
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.exited = true;
    }

    fn kill_and_reap(&mut self) -> String {
        drop(self.stdin.take());
        if self.exited {
            return "already exited".to_owned();
        }
        let _ = self.child.kill();
        let note = match self.child.wait() {
            Ok(status) => format!("{status}"),
            Err(err) => format!("{err}"),
        };
        self.exited = true;
        note
    }
}

impl Drop for SurfaceHostProcess {
    fn drop(&mut self) {
        self.close_gracefully();
    }
}

struct SurfaceSession {
    proc: SurfaceHostProcess,
    line_rx: Receiver<String>,
    cols: u16,
    rows: u16,
    nerd_icons: bool,
}

#[derive(Default)]
struct ZygoteRuntimeEnv {
    ld_preload: Option<String>,
    ld_library_path: Option<String>,
    fallback_vars: Vec<(String, String)>,
}

fn resolve_app_process_bin() -> &'static str {
    #[cfg(target_pointer_width = "64")]
    const PREFERRED: &str = "/system/bin/app_process64";
    #[cfg(not(target_pointer_width = "64"))]
    const PREFERRED: &str = "/system/bin/app_process32";

    if Path::new(PREFERRED).exists() {
        PREFERRED
    } else {
        "/system/bin/app_process"
    }
}

fn is_matching_zygote_service(svc_name: &str, svc_bin: &str, want_64bit: bool) -> bool {
    if !svc_name.starts_with("zygote") {
        return false;
    }
    if want_64bit {
        svc_bin.ends_with("app_process64")
            || (svc_bin.ends_with("app_process") && svc_name == "zygote")
    } else {
        svc_bin.ends_with("app_process32")
            || (svc_bin.ends_with("app_process") && svc_name == "zygote")
    }
}

fn parse_zygote_rc_setenv(rc_text: &str, want_64bit: bool) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    let mut in_matching_zygote = false;

    for raw_line in rc_text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let is_indented = raw_line.starts_with([' ', '\t']);
        if !is_indented {
            if let Some(rest) = trimmed.strip_prefix("service ") {
                let mut tokens = rest.split_whitespace();
                let svc_name = tokens.next().unwrap_or("");
                let svc_bin = tokens.next().unwrap_or("");
                in_matching_zygote = is_matching_zygote_service(svc_name, svc_bin, want_64bit);
            } else {
                in_matching_zygote = false;
            }
            continue;
        }
        if in_matching_zygote
            && let Some(rest) = trimmed.strip_prefix("setenv ")
            && let Some((key, val)) = rest.trim_start().split_once(char::is_whitespace)
        {
            let clean_val = val.trim();
            if !key.is_empty() && !clean_val.is_empty() {
                pairs.push((key.to_owned(), clean_val.to_owned()));
            }
        }
    }
    pairs
}

fn parse_init_environ_exports(rc_text: &str) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    for raw_line in rc_text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("export ")
            && let Some((key, val)) = rest.trim_start().split_once(char::is_whitespace)
        {
            let clean_val = val.trim();
            if !key.is_empty() && !clean_val.is_empty() {
                pairs.push((key.to_owned(), clean_val.to_owned()));
            }
        }
    }
    pairs
}

fn sanitize_preload_entries(raw: &str, file_exists: impl Fn(&str) -> bool) -> Vec<String> {
    let mut out = Vec::new();
    for entry in raw.split([':', ' ']) {
        let trimmed = entry.trim();
        if trimmed.is_empty()
            || !trimmed.starts_with('/')
            || trimmed.starts_with("/debug_ramdisk/.")
        {
            continue;
        }
        if file_exists(trimmed) && !out.iter().any(|seen| seen == trimmed) {
            out.push(trimmed.to_owned());
        }
    }
    out
}

fn is_matching_running_zygote(exe_path: Option<&Path>, args: &[&str], want_64bit: bool) -> bool {
    let Some(&argv0) = args.first() else {
        return false;
    };
    let is_zygote = args.contains(&"--zygote") || argv0.starts_with("zygote");
    if !is_zygote {
        return false;
    }

    if let Some(raw_name) = exe_path.and_then(Path::file_name).and_then(OsStr::to_str) {
        let exe_name = raw_name.strip_suffix(" (deleted)").unwrap_or(raw_name);
        if exe_name == "app_process64" {
            return want_64bit;
        }
        if exe_name == "app_process32" {
            return !want_64bit;
        }
    }

    let base_argv0 = Path::new(argv0)
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or(argv0);

    if want_64bit {
        base_argv0 == "zygote64"
            || base_argv0 == "app_process64"
            || args.iter().any(|arg| arg.contains("zygote64"))
    } else {
        base_argv0 == "zygote32"
            || base_argv0 == "zygote"
            || base_argv0 == "app_process32"
            || args.iter().any(|arg| arg.contains("zygote32"))
    }
}

fn read_running_zygote_ld_preload(want_64bit: bool) -> Option<String> {
    let entries = fs::read_dir("/proc").ok()?;
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(pid_str) = file_name.to_str() else {
            continue;
        };
        if !pid_str.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let proc_dir = entry.path();
        let Ok(cmdline) = fs::read(proc_dir.join("cmdline")) else {
            continue;
        };
        let args: Vec<&str> = cmdline
            .split(|&b| b == 0)
            .filter_map(|slice| from_utf8(slice).ok())
            .filter(|s| !s.is_empty())
            .collect();
        let exe_path = fs::read_link(proc_dir.join("exe")).ok();
        if !is_matching_running_zygote(exe_path.as_deref(), &args, want_64bit) {
            continue;
        }
        let Ok(environ) = fs::read(proc_dir.join("environ")) else {
            continue;
        };
        for kv in environ.split(|&b| b == 0) {
            if let Ok(text) = from_utf8(kv)
                && let Some(val) = text.strip_prefix("LD_PRELOAD=")
                && !val.trim().is_empty()
            {
                return Some(val.trim().to_owned());
            }
        }
    }
    None
}

fn discover_zygote_runtime_env() -> ZygoteRuntimeEnv {
    let want_64bit = cfg!(target_pointer_width = "64");
    let mut preload_combined = Vec::new();
    if let Ok(existing_preload) = env::var("LD_PRELOAD") {
        preload_combined.extend(sanitize_preload_entries(&existing_preload, |p| {
            Path::new(p).is_file()
        }));
    }

    let mut rc_ld_lib_path: Option<String> = None;
    let mut fallback_vars = Vec::new();

    for rc_path in ZYGOTE_RC_CANDIDATES {
        let Ok(rc_text) = fs::read_to_string(rc_path) else {
            continue;
        };
        let pairs = parse_zygote_rc_setenv(&rc_text, want_64bit);
        if pairs.is_empty() {
            continue;
        }
        for (key, val) in pairs {
            if key == "LD_PRELOAD" {
                for item in sanitize_preload_entries(&val, |p| Path::new(p).is_file()) {
                    if !preload_combined.iter().any(|seen| seen == &item) {
                        preload_combined.push(item);
                    }
                }
            } else if key == "LD_LIBRARY_PATH" && rc_ld_lib_path.is_none() {
                rc_ld_lib_path = Some(val);
            } else if PASSTHROUGH_ZYGOTE_ENV_KEYS.contains(&key.as_str())
                && !fallback_vars.iter().any(|(k, _)| k == &key)
            {
                fallback_vars.push((key, val));
            }
        }
        break;
    }

    if preload_combined.is_empty()
        && let Some(live_preload) = read_running_zygote_ld_preload(want_64bit)
    {
        preload_combined.extend(sanitize_preload_entries(&live_preload, |p| {
            Path::new(p).is_file()
        }));
    }

    for env_rc in INIT_ENVIRON_RC_CANDIDATES {
        let Ok(rc_text) = fs::read_to_string(env_rc) else {
            continue;
        };
        for (key, val) in parse_init_environ_exports(&rc_text) {
            if PASSTHROUGH_ZYGOTE_ENV_KEYS.contains(&key.as_str())
                && !fallback_vars.iter().any(|(k, _)| k == &key)
            {
                fallback_vars.push((key, val));
            }
        }
        break;
    }

    let ld_preload = (!preload_combined.is_empty()).then(|| preload_combined.join(":"));
    ZygoteRuntimeEnv {
        ld_preload,
        ld_library_path: rc_ld_lib_path,
        fallback_vars,
    }
}

fn build_surface_host_command(
    module_dir: &Path,
    cfg: &FullAndroidConfig,
    zygote_env: &ZygoteRuntimeEnv,
) -> Command {
    let jar_path = module_dir.join("bin/bootvine-surface.jar");
    let font_path = module_dir.join("fonts/bootvine-mono.ttf");
    let classpath = format!("/system/framework/services.jar:{}", jar_path.display());
    let app_process_bin = resolve_app_process_bin();

    let mut command = Command::new(app_process_bin);
    command.env("CLASSPATH", classpath);
    if let Some(preload) = &zygote_env.ld_preload {
        command.env("LD_PRELOAD", preload);
    } else {
        command.env_remove("LD_PRELOAD");
    }
    if env::var_os("LD_LIBRARY_PATH").is_none()
        && let Some(lib_path) = &zygote_env.ld_library_path
    {
        command.env("LD_LIBRARY_PATH", lib_path);
    }
    for (key, val) in &zygote_env.fallback_vars {
        if env::var_os(key).is_none() {
            command.env(key, val);
        }
    }
    command
        .arg(format!("-Djava.library.path={SURFACE_JAVA_LIBRARY_PATH}"))
        .arg("/system/bin")
        .arg("bootvine.SurfaceHost")
        .arg("--font")
        .arg(&font_path)
        .arg("--orientation")
        .arg(cfg.display.orientation.as_str())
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
    command
}

fn spawn_surface_stdout_reader(stdout: ChildStdout) -> Receiver<String> {
    let (line_tx, line_rx) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut raw = Vec::new();
        let mut forward = true;
        loop {
            raw.clear();
            match reader.read_until(b'\n', &mut raw) {
                Ok(0) => break,
                Ok(_) => {
                    if forward {
                        let decoded = decode_utf8_lenient(&raw);
                        if line_tx.send(decoded).is_err() {
                            forward = false;
                        }
                    }
                }
                Err(err) if err.kind() == ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    });
    line_rx
}

fn await_surface_handshake(
    proc: &mut SurfaceHostProcess,
    line_rx: &Receiver<String>,
    timeout: Duration,
    check_boot_completed: bool,
) -> io::Result<(u16, u16, bool)> {
    let deadline = Instant::now().checked_add(timeout);
    let mut last_boot_check = Instant::now();
    let mut last_line = String::new();
    let mut parsed_grid = None;

    loop {
        if deadline.is_some_and(|limit| Instant::now() >= limit) {
            let status_note = proc.kill_and_reap();
            return Err(io::Error::new(
                ErrorKind::TimedOut,
                format!("SurfaceHost handshake timed out ({status_note})"),
            ));
        }
        if check_boot_completed
            && last_boot_check
                .checked_add(Duration::from_millis(150))
                .is_some_and(|next| Instant::now() >= next)
        {
            last_boot_check = Instant::now();
            if is_sys_boot_completed() {
                let status_note = proc.kill_and_reap();
                return Err(io::Error::new(
                    ErrorKind::Interrupted,
                    format!("boot completed during SurfaceHost handshake ({status_note})"),
                ));
            }
        }
        match line_rx.recv_timeout(Duration::from_millis(40)) {
            Ok(line) => {
                if let Some(grid) = parse_grid_handshake(&line) {
                    parsed_grid = Some(grid);
                    break;
                }
                last_line = line;
            }
            Err(RecvTimeoutError::Timeout) => {
                if let Ok(Some(status)) = proc.child.try_wait() {
                    proc.exited = true;
                    return Err(io::Error::new(
                        ErrorKind::InvalidData,
                        format!(
                            "SurfaceHost exited before handshake {:?} ({status})",
                            last_line.trim()
                        ),
                    ));
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }

    parsed_grid.ok_or_else(|| {
        let status_note = proc.kill_and_reap();
        io::Error::new(
            ErrorKind::InvalidData,
            format!(
                "invalid SurfaceHost handshake {:?} ({status_note})",
                last_line.trim()
            ),
        )
    })
}

impl SurfaceSession {
    fn spawn(
        module_dir: &Path,
        cfg: &FullAndroidConfig,
        zygote_env: &ZygoteRuntimeEnv,
        handshake_timeout: Duration,
        check_boot_completed: bool,
    ) -> io::Result<Self> {
        let mut command = build_surface_host_command(module_dir, cfg, zygote_env);
        let mut child = command.spawn()?;
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::other("missing stdout from SurfaceHost"));
        };
        let Some(stdin) = child.stdin.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::other("missing stdin from SurfaceHost"));
        };
        let mut proc = SurfaceHostProcess {
            child,
            stdin: Some(stdin),
            fade_out_ms: cfg.display.fade_out_ms,
            exited: false,
        };
        let line_rx = spawn_surface_stdout_reader(stdout);
        let (cols, rows, surface_nerd) =
            await_surface_handshake(&mut proc, &line_rx, handshake_timeout, check_boot_completed)?;
        let nerd_icons = cfg.display.nerd_icons.resolve(surface_nerd);
        Ok(Self {
            proc,
            line_rx,
            cols,
            rows,
            nerd_icons,
        })
    }

    fn poll_grid_resize(&mut self, icon_mode: IconMode) -> bool {
        let mut changed = false;
        while let Ok(line) = self.line_rx.try_recv() {
            if let Some((cols, rows, surface_nerd)) = parse_grid_handshake(&line) {
                let nerd_icons = icon_mode.resolve(surface_nerd);
                if self.cols != cols || self.rows != rows || self.nerd_icons != nerd_icons {
                    self.cols = cols;
                    self.rows = rows;
                    self.nerd_icons = nerd_icons;
                    changed = true;
                }
            }
        }
        changed
    }

    fn send_frame(&mut self, packet: &[u8]) -> io::Result<()> {
        let stdin = self
            .proc
            .stdin
            .as_mut()
            .ok_or_else(|| io::Error::new(ErrorKind::BrokenPipe, "SurfaceHost stdin closed"))?;
        stdin.write_all(packet)?;
        stdin.flush()
    }

    fn close(mut self) {
        self.proc.close_gracefully();
    }
}

#[derive(Default)]
struct VendorProbeCursor {
    byte_offset: usize,
    missing: bool,
}

#[derive(Default)]
struct ProbeCursors {
    phoenix: VendorProbeCursor,
    bootprof: VendorProbeCursor,
    kpi: VendorProbeCursor,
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
    let mut opts = SynthesizerOptions {
        show_root_modules: cfg.android.origin.show_root_modules,
        ..SynthesizerOptions::default()
    };
    opts.extra_daemons = cfg
        .android
        .extra_daemons
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    opts.ignored_failures = cfg
        .android
        .ignored_failures
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    opts
}

const fn boot_event_window(cfg: &FullAndroidConfig) -> Duration {
    Duration::from_secs(cfg.android.max_live_seconds)
}

fn read_text_lenient(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| decode_utf8_lenient(&bytes))
}

fn read_recorded_log_text(path: &Path, is_live_root: bool) -> Option<String> {
    read_text_lenient(path).filter(|s| !is_live_root || !s.trim().is_empty())
}

struct SingleInstanceGuard {
    lock_fd: Option<OwnedFd>,
    pid_path: PathBuf,
    expected_pid: String,
}

impl SingleInstanceGuard {
    fn try_acquire(lock_path: &Path, pid_path: &Path) -> Option<Self> {
        let lock_fd = match open(
            lock_path,
            OFlags::CREATE | OFlags::RDWR | OFlags::CLOEXEC,
            Mode::from_raw_mode(0o600),
        ) {
            Ok(fd) => loop {
                match flock(&fd, FlockOperation::NonBlockingLockExclusive) {
                    Ok(()) => break Some(fd),
                    Err(Errno::INTR) => {}
                    Err(err) if err == Errno::WOULDBLOCK || err == Errno::AGAIN => return None,
                    Err(_) => break None,
                }
            },
            Err(_) => None,
        };
        Some(Self {
            lock_fd,
            pid_path: pid_path.to_path_buf(),
            expected_pid: current_pid().to_string(),
        })
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if let Ok(raw) = fs::read_to_string(&self.pid_path)
            && raw.trim() == self.expected_pid
        {
            let _ = fs::remove_file(&self.pid_path);
        }
        if let Some(fd) = &self.lock_fd {
            let _ = flock(fd, FlockOperation::Unlock);
        }
    }
}

fn run_command_stdout(program: &str, args: &[&str]) -> String {
    run_command_with_timeout(program, args, DEFAULT_CMD_TIMEOUT)
        .map_or_else(String::new, |out| decode_utf8_lines(&out.stdout))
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
        if folder_name == "bootvine" || dir.join("disable").exists() || dir.join("remove").exists()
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

fn drain_dev_kmsg_backlog(events: &mut Vec<AndroidEvent>) -> Option<OwnedFd> {
    let fd = open(
        "/dev/kmsg",
        OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .ok()?;
    let mut buf = [0u8; 8192];
    loop {
        match read(&fd, &mut buf) {
            Ok(0) | Err(Errno::AGAIN) => break,
            Ok(len) => {
                let line = decode_utf8_lenient(&buf[..len]);
                if let Some(event) = parse_kmsg_or_dmesg_line(&line) {
                    events.push(event);
                }
            }
            Err(Errno::PIPE | Errno::INTR) => {}
            Err(_) => return None,
        }
    }
    Some(fd)
}

fn spawn_live_kmsg_watcher(
    fd: OwnedFd,
    sender: Sender<AndroidEvent>,
    stop: Arc<AtomicBool>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while !stop.load(AtomicOrdering::Acquire) {
            match read(&fd, &mut buf) {
                Ok(0) => break,
                Ok(len) => {
                    let line = decode_utf8_lenient(&buf[..len]);
                    if let Some(event) = parse_kmsg_or_dmesg_line(&line)
                        && sender.send(event).is_err()
                    {
                        break;
                    }
                }
                Err(Errno::PIPE | Errno::INTR) => {}
                Err(Errno::AGAIN) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
    })
}

fn read_logcat_stream<R: BufRead>(
    reader: &mut R,
    sender: &Sender<AndroidEvent>,
    allow_vendor_probe: bool,
    stop: &AtomicBool,
) -> bool {
    let mut raw_line = Vec::new();
    while !stop.load(AtomicOrdering::Acquire) {
        raw_line.clear();
        match reader.read_until(b'\n', &mut raw_line) {
            Ok(0) => break,
            Ok(_) => {
                let decoded = decode_utf8_lenient(&raw_line);
                let line = decoded.trim_end_matches(['\r', '\n']);
                if let Some(event) = parse_monotonic_logcat_line(line) {
                    if !allow_vendor_probe && matches!(event, AndroidEvent::VendorProbe { .. }) {
                        continue;
                    }
                    if sender.send(event).is_err() {
                        return false;
                    }
                }
            }
            Err(err) if err.kind() == ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    !stop.load(AtomicOrdering::Acquire)
}

fn kill_and_reap_active_child(slot: &Mutex<Option<Child>>) {
    let child = slot.lock().unwrap_or_else(PoisonError::into_inner).take();
    if let Some(mut running) = child {
        let _ = running.kill();
        let _ = running.wait();
    }
}

fn sleep_interruptible(total: Duration, stop: &AtomicBool) {
    let deadline = Instant::now().checked_add(total);
    while !stop.load(AtomicOrdering::Acquire) {
        if deadline.is_some_and(|limit| Instant::now() >= limit) {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

struct LogcatWatcherHandle {
    stop: Arc<AtomicBool>,
    active_child: Arc<Mutex<Option<Child>>>,
    join_handle: Option<JoinHandle<()>>,
}

impl LogcatWatcherHandle {
    fn stop(&mut self) {
        self.stop.store(true, AtomicOrdering::Release);
        kill_and_reap_active_child(&self.active_child);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for LogcatWatcherHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn spawn_live_logcat_watcher(
    sender: Sender<AndroidEvent>,
    allow_vendor_probe: bool,
    stop: Arc<AtomicBool>,
) -> LogcatWatcherHandle {
    let active_child: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let thread_stop = Arc::clone(&stop);
    let thread_child = Arc::clone(&active_child);
    let buffers = if allow_vendor_probe {
        "main,system,events,crash"
    } else {
        "main,system,crash"
    };

    let join_handle = thread::spawn(move || {
        while !thread_stop.load(AtomicOrdering::Acquire) {
            let Ok(mut child) = Command::new("/system/bin/logcat")
                .args(["-v", "monotonic", "-v", "uid", "-b", buffers])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            else {
                sleep_interruptible(Duration::from_millis(250), &thread_stop);
                continue;
            };
            let stdout = child.stdout.take();
            {
                let mut guard = thread_child.lock().unwrap_or_else(PoisonError::into_inner);
                *guard = Some(child);
            }
            if thread_stop.load(AtomicOrdering::Acquire) {
                kill_and_reap_active_child(&thread_child);
                break;
            }
            let keep_going = if let Some(out) = stdout {
                let mut reader = BufReader::new(out);
                read_logcat_stream(&mut reader, &sender, allow_vendor_probe, &thread_stop)
            } else {
                true
            };
            kill_and_reap_active_child(&thread_child);
            if !keep_going {
                break;
            }
            sleep_interruptible(Duration::from_millis(200), &thread_stop);
        }
    });

    LogcatWatcherHandle {
        stop,
        active_child,
        join_handle: Some(join_handle),
    }
}

struct LiveWatchers {
    stop: Arc<AtomicBool>,
    kmsg_handle: Option<JoinHandle<()>>,
    logcat_handle: Option<LogcatWatcherHandle>,
}

impl LiveWatchers {
    fn stop(&mut self) {
        self.stop.store(true, AtomicOrdering::Release);
        if let Some(mut logcat) = self.logcat_handle.take() {
            logcat.stop();
        }
        if let Some(kmsg) = self.kmsg_handle.take() {
            let _ = kmsg.join();
        }
    }
}

impl Drop for LiveWatchers {
    fn drop(&mut self) {
        self.stop();
    }
}

fn log_live_milestone(message: &str) {
    let now = monotonic_now();
    let secs = now.as_secs();
    let millis = now.subsec_millis();
    eprintln!("[bootvine {secs}.{millis:03}s] {message}");
}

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

fn is_bootanim_started_or_finished_in_props(props_text: &str) -> bool {
    matches!(
        lookup_prop_in_dump(props_text, "init.svc.bootanim"),
        Some("running" | "stopped")
    ) || lookup_prop_in_dump(props_text, "service.bootanim.exit").is_some_and(|val| !val.is_empty())
}

fn is_bootanim_exited_in_props(props_text: &str) -> bool {
    lookup_prop_in_dump(props_text, "init.svc.bootanim") == Some("stopped")
        || lookup_prop_in_dump(props_text, "service.bootanim.exit") == Some("1")
}

fn is_zygote_running_in_props(props_text: &str) -> bool {
    lookup_prop_in_dump(props_text, "init.svc.zygote") == Some("running")
        || lookup_prop_in_dump(props_text, "init.svc.zygote_secondary") == Some("running")
}

fn is_sys_boot_completed_in_props(props_text: &str) -> bool {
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
enum SurfaceWait {
    Ready,
    BootCompleted,
    TimedOut,
}

fn wait_for_surfaceflinger_ready_with(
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
            if sf_binder_registered() {
                let settle_elapsed = now.checked_sub(running_mark).unwrap_or(Duration::ZERO);
                if is_bootanim_started_or_finished_in_props(&props_text)
                    || settle_elapsed >= SURFACEFLINGER_FALLBACK_SETTLE
                {
                    return SurfaceWait::Ready;
                }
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
    let mut system = match &origin.system {
        OriginDetail::Known(sys) => Some(sys.clone()),
        OriginDetail::Unknown => None,
    };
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
        system: system.map_or(OriginDetail::Unknown, OriginDetail::Known),
        generation: origin.generation.clone(),
        kernel,
    }
}

fn resolve_runtime_colors(cfg: &FullAndroidConfig, allow_settings_cmd: bool) -> Colors {
    let detected_monet = (cfg.display.theme == ThemePreset::Monet)
        .then(|| probe_system_monet_rgb(allow_settings_cmd))
        .flatten();
    cfg.resolved_colors_with_monet(detected_monet)
}

fn render_frame_into_buffer(
    state: &BootState,
    fitted_origin: &BootOrigin,
    cfg: &FullAndroidConfig,
    colors: Colors,
    glyphs: &Glyphs,
    now: Duration,
    buffer: &mut Buffer,
) {
    buffer.reset();
    let area = buffer.area;
    let projection = project_boot(state, &cfg.screen.timing, now);
    let compact_cols = cfg.display.column_layout.use_compact_for_width(area.width);
    let view = BootView {
        state,
        projection: &projection,
        colors,
        timing: &cfg.screen.timing,
        glyphs,
        now,
        origin: fitted_origin,
        password_prompt: ShownPrompt::Hidden,
        panels: cfg.panels.to_panel_options(compact_cols),
    };
    view.render(area, buffer);
}

fn render_frame_buffer(
    state: &BootState,
    origin: &BootOrigin,
    cfg: &FullAndroidConfig,
    colors: Colors,
    glyphs: &Glyphs,
    now: Duration,
    (cols, rows): (u16, u16),
) -> Buffer {
    let mut buffer = Buffer::empty(Rect::new(0, 0, cols, rows));
    let fitted_origin = fit_origin_for_columns(origin, cols);
    render_frame_into_buffer(state, &fitted_origin, cfg, colors, glyphs, now, &mut buffer);
    buffer
}

struct CachedRenderState {
    cols: u16,
    rows: u16,
    nerd_icons: bool,
    glyphs: Glyphs,
    fitted_origin: BootOrigin,
    current_buffer: Buffer,
    previous_buffer: Buffer,
    has_previous: bool,
}

impl CachedRenderState {
    fn new(
        origin: &BootOrigin,
        style: DisplayStyle,
        cols: u16,
        rows: u16,
        nerd_icons: bool,
    ) -> Self {
        let area = Rect::new(0, 0, cols, rows);
        Self {
            cols,
            rows,
            nerd_icons,
            glyphs: glyphs_for(style, nerd_icons),
            fitted_origin: fit_origin_for_columns(origin, cols),
            current_buffer: Buffer::empty(area),
            previous_buffer: Buffer::empty(area),
            has_previous: false,
        }
    }

    fn ensure_matching(
        &mut self,
        origin: &BootOrigin,
        style: DisplayStyle,
        cols: u16,
        rows: u16,
        nerd_icons: bool,
    ) {
        if self.cols != cols || self.nerd_icons != nerd_icons {
            self.glyphs = glyphs_for(style, nerd_icons);
            self.fitted_origin = fit_origin_for_columns(origin, cols);
            self.nerd_icons = nerd_icons;
        }
        if self.cols != cols || self.rows != rows {
            let area = Rect::new(0, 0, cols, rows);
            self.current_buffer = Buffer::empty(area);
            self.previous_buffer = Buffer::empty(area);
            self.cols = cols;
            self.rows = rows;
            self.has_previous = false;
        }
    }

    fn render_diff(
        &mut self,
        state: &BootState,
        cfg: &FullAndroidConfig,
        colors: Colors,
        now: Duration,
    ) -> Vec<u8> {
        render_frame_into_buffer(
            state,
            &self.fitted_origin,
            cfg,
            colors,
            &self.glyphs,
            now,
            &mut self.current_buffer,
        );
        let prev_ref = self.has_previous.then_some(&self.previous_buffer);
        encode_frame_diff(prev_ref, &self.current_buffer)
    }

    fn commit_sent(&mut self) {
        swap(&mut self.current_buffer, &mut self.previous_buffer);
        self.has_previous = true;
    }

    fn reset_diff(&mut self) {
        self.has_previous = false;
    }
}

fn glyphs_for(style: DisplayStyle, nerd_icons: bool) -> Glyphs {
    style.glyphs(nerd_icons)
}

fn read_origin_from_system(props_text: &str, cfg: &FullAndroidConfig) -> BootOrigin {
    let uname = run_command_stdout("/system/bin/uname", &["-r"]);
    let effective_props = supplement_props_from_partitions(props_text);
    extract_boot_origin_with_options(&effective_props, uname.trim(), &cfg.android.origin)
}

fn poll_incremental_file(
    path: &Path,
    cursor: &mut VendorProbeCursor,
    parser: fn(&str) -> Option<AndroidEvent>,
) -> Vec<AndroidEvent> {
    if cursor.missing {
        return Vec::new();
    }
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) => {
            if err.kind() == ErrorKind::NotFound {
                cursor.missing = true;
            }
            return Vec::new();
        }
    };
    if bytes.len() <= cursor.byte_offset {
        return Vec::new();
    }
    let delta = decode_utf8_lenient(&bytes[cursor.byte_offset..]);
    cursor.byte_offset = bytes.len();
    let mut events = Vec::new();
    for line in delta.lines() {
        if let Some(event) = parser(line) {
            events.push(event);
        }
    }
    events
}

fn poll_new_vendor_probe_events(offsets: &mut ProbeCursors) -> Vec<AndroidEvent> {
    let mut events = poll_incremental_file(
        Path::new("/proc/phoenix"),
        &mut offsets.phoenix,
        parse_phoenix_line,
    );
    events.extend(poll_incremental_file(
        Path::new("/proc/bootprof"),
        &mut offsets.bootprof,
        parse_bootprof_line,
    ));
    events.extend(poll_incremental_file(
        Path::new("/sys/kernel/boot_kpi/kpi_values"),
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

struct LiveBootInit {
    state: BootState,
    synth: AndroidBootSynthesizer,
    origin: BootOrigin,
    offsets: ProbeCursors,
    kmsg_fd: Option<OwnedFd>,
}

fn initialize_live_boot_state(cfg: &FullAndroidConfig) -> LiveBootInit {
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
    for prop_event in parse_boottime_properties(&props_text, boot_event_window(cfg)) {
        for change in synth.ingest(prop_event) {
            state.apply(change);
        }
    }

    let sources = cfg.android.effective_sources();
    let kmsg_fd = if sources.enable_kmsg {
        let mut backlog = Vec::new();
        let fd = drain_dev_kmsg_backlog(&mut backlog);
        for event in backlog {
            for change in synth.ingest(event) {
                state.apply(change);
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
                state.apply(change);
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
    bootanim_exited: bool,
}

fn pump_live_boot_events(
    rx: &Receiver<AndroidEvent>,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
    poll_state: &mut LivePollState,
    cfg: &FullAndroidConfig,
    now: Duration,
) {
    while let Ok(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            state.apply(change);
        }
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
                    state.apply(change);
                }
            }
        }

        let props_text = run_command_stdout("/system/bin/getprop", &[]);
        if is_bootanim_exited_in_props(&props_text) {
            poll_state.bootanim_exited = true;
        }
        if synth.is_stage_one() {
            for prop_event in parse_boottime_properties(&props_text, boot_event_window(cfg)) {
                for change in synth.ingest(prop_event) {
                    state.apply(change);
                }
            }
        }

        let zygote_running = is_zygote_running_in_props(&props_text);
        if synth.is_stage_one()
            && !sources.enable_logcat
            && now >= Duration::from_secs(8)
            && zygote_running
        {
            log_live_milestone("advancing to Stage 2 via Basic Edition property fallback");
            for change in synth.advance_basic_stage_two(now) {
                state.apply(change);
            }
        } else if synth.is_stage_one()
            && now >= Duration::from_secs(14)
            && zygote_running
            && is_bootanim_started_or_finished_in_props(&props_text)
        {
            log_live_milestone("advancing to Stage 2 via silent-logcat fallback");
            for change in synth.advance_basic_stage_two(now) {
                state.apply(change);
            }
        }

        if state.progress() != BootProgress::Finished && is_sys_boot_completed_in_props(&props_text)
        {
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

struct LiveLoopContext<'a> {
    module_dir: &'a Path,
    cfg: &'a FullAndroidConfig,
    zygote_env: &'a ZygoteRuntimeEnv,
    colors: Colors,
    origin: &'a BootOrigin,
    hard_deadline: Duration,
}

fn should_send_frame_packet(
    has_previous_buffer: bool,
    packet: &[u8],
    now: Duration,
    last_sent_at: Option<Duration>,
) -> bool {
    let is_unchanged_diff = has_previous_buffer && packet.len() == 13 && packet.get(8) == Some(&0);
    if !is_unchanged_diff {
        return true;
    }
    last_sent_at.is_none_or(|prev| {
        now.checked_sub(prev).unwrap_or(Duration::ZERO) >= IDLE_KEEPALIVE_INTERVAL
    })
}

const fn should_exit_after_boot_finished(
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

const fn should_exit_live_loop_after_render(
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

fn preview_wall_clock_limit(cfg: &FullAndroidConfig) -> Duration {
    Duration::from_secs(cfg.android.max_live_seconds)
        .checked_add(cfg.screen.timing.keep_final_frame_for)
        .and_then(|d| d.checked_add(Duration::from_secs(30)))
        .map_or(PREVIEW_WALL_CLOCK_CAP, |d| d.min(PREVIEW_WALL_CLOCK_CAP))
}

fn advance_frame_deadline(
    next_frame_at: Duration,
    now: Duration,
    frame_interval: Duration,
) -> (Duration, Duration) {
    if let Some(sleep_dur) = next_frame_at.checked_sub(now)
        && !sleep_dur.is_zero()
    {
        let next = next_frame_at
            .checked_add(frame_interval)
            .unwrap_or(Duration::MAX);
        (sleep_dur, next)
    } else {
        let next = now.checked_add(frame_interval).unwrap_or(Duration::MAX);
        (Duration::ZERO, next)
    }
}

fn sleep_until_next_frame(next_frame_at: &mut Duration, frame_interval: Duration) {
    let (sleep_dur, updated_next) =
        advance_frame_deadline(*next_frame_at, monotonic_now(), frame_interval);
    *next_frame_at = updated_next;
    if !sleep_dur.is_zero() {
        thread::sleep(sleep_dur);
    }
}

fn sync_render_cache(
    render_state: &mut Option<CachedRenderState>,
    ctx: &LiveLoopContext<'_>,
    session: &SurfaceSession,
) {
    match render_state.as_mut() {
        Some(cache) => {
            cache.ensure_matching(
                ctx.origin,
                ctx.cfg.display.style,
                session.cols,
                session.rows,
                session.nerd_icons,
            );
            cache.reset_diff();
        }
        None => {
            *render_state = Some(CachedRenderState::new(
                ctx.origin,
                ctx.cfg.display.style,
                session.cols,
                session.rows,
                session.nerd_icons,
            ));
        }
    }
}

fn apply_polled_grid_resize(
    session: &mut SurfaceSession,
    cache: &mut CachedRenderState,
    origin: &BootOrigin,
    display: &DisplayConfig,
    last_frame_sent: &mut Option<Duration>,
    log_resize: bool,
) {
    if session.poll_grid_resize(display.nerd_icons) {
        if log_resize {
            log_live_milestone(&format!(
                "SurfaceHost grid resized -> {}x{} (nerd={})",
                session.cols, session.rows, session.nerd_icons
            ));
        }
        cache.ensure_matching(
            origin,
            display.style,
            session.cols,
            session.rows,
            session.nerd_icons,
        );
        *last_frame_sent = None;
    }
}

fn drive_live_render_loop(
    ctx: &LiveLoopContext<'_>,
    rx: &Receiver<AndroidEvent>,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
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
        bootanim_exited: false,
    };
    let mut next_frame_at = monotonic_now()
        .checked_add(frame_interval)
        .unwrap_or(Duration::MAX);

    while monotonic_now() < ctx.hard_deadline {
        let now = monotonic_now();
        pump_live_boot_events(rx, synth, state, &mut poll_state, ctx.cfg, now);

        if surface.is_none() {
            if state.progress() == BootProgress::Finished || spawn_attempts >= MAX_SURFACE_RETRIES {
                log_live_milestone("stopping without active SurfaceHost session");
                break;
            }
            let Some(session) = try_open_live_surface(
                ctx.module_dir,
                ctx.cfg,
                ctx.zygote_env,
                ctx.hard_deadline,
                &mut spawn_attempts,
            ) else {
                thread::sleep(SURFACE_RETRY_DELAY);
                next_frame_at = monotonic_now()
                    .checked_add(frame_interval)
                    .unwrap_or(Duration::MAX);
                continue;
            };
            sync_render_cache(&mut render_state, ctx, &session);
            last_frame_sent = None;
            surface = Some(session);
        }

        if let (Some(active_surface), Some(cache)) = (surface.as_mut(), render_state.as_mut()) {
            apply_polled_grid_resize(
                active_surface,
                cache,
                ctx.origin,
                &ctx.cfg.display,
                &mut last_frame_sent,
                true,
            );
            let packet = cache.render_diff(state, ctx.cfg, ctx.colors, now);
            if should_send_frame_packet(cache.has_previous, &packet, now, last_frame_sent) {
                if let Err(err) = active_surface.send_frame(&packet) {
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
                    thread::sleep(SURFACE_RETRY_DELAY);
                    next_frame_at = monotonic_now()
                        .checked_add(frame_interval)
                        .unwrap_or(Duration::MAX);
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

const fn should_persist_live_report(progress: BootProgress, sys_boot_completed: bool) -> bool {
    matches!(progress, BootProgress::Finished) || sys_boot_completed
}

fn spawn_live_watchers(
    cfg: &FullAndroidConfig,
    kmsg_fd: Option<OwnedFd>,
) -> (Receiver<AndroidEvent>, LiveWatchers) {
    let sources = cfg.android.effective_sources();
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx): (Sender<AndroidEvent>, Receiver<AndroidEvent>) = mpsc::channel();
    let kmsg_handle = if sources.enable_kmsg {
        kmsg_fd.map(|fd| spawn_live_kmsg_watcher(fd, tx.clone(), Arc::clone(&stop)))
    } else {
        None
    };
    let logcat_handle = if sources.enable_logcat {
        Some(spawn_live_logcat_watcher(
            tx,
            sources.enable_vendor_probe,
            Arc::clone(&stop),
        ))
    } else {
        drop(tx);
        None
    };
    let watchers = LiveWatchers {
        stop,
        kmsg_handle,
        logcat_handle,
    };
    (rx, watchers)
}

fn run_live_boot(module_dir: &Path, cfg: &FullAndroidConfig) {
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
        }
        SurfaceWait::TimedOut => {
            log_live_milestone("timed out waiting for SurfaceFlinger; exiting");
            watchers.stop();
            return;
        }
    }

    watchers.stop();
    while let Ok(event) = rx.try_recv() {
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }

    let sys_completed = boot_completed_before_sf || is_sys_boot_completed();
    if should_persist_live_report(state.progress(), sys_completed) {
        if state.progress() != BootProgress::Finished {
            for change in synth.finish_boot(monotonic_now()) {
                state.apply(change);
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
    let prov = verify_module_provenance(module_dir);
    log_live_milestone(&format!(
        "build provenance: status={}, channel={}, commit={}, official_sig={}, integrity={}",
        prov.status.as_str(),
        prov.channel,
        prov.commit,
        prov.official_signature_valid,
        prov.live_integrity_ok
    ));
    log_live_milestone("live mode finished cleanly");
}

fn read_kernel_boot_id_for(root_prefix: &Path) -> String {
    let path = if root_prefix == Path::new("/") {
        PathBuf::from("/proc/sys/kernel/random/boot_id")
    } else {
        root_prefix.join("proc/sys/kernel/random/boot_id")
    };
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_owned())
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
        for line in live_dump.lines() {
            if let Some(ev) = parse_monotonic_logcat_line(line)
                && ev.timestamp().is_some_and(|ts| ts <= max_window)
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

fn pump_preview_events(
    events: &[AndroidEvent],
    cursor: &mut usize,
    simulated_now: Duration,
    end_boot_ts: Duration,
    synth: &mut AndroidBootSynthesizer,
    state: &mut BootState,
) {
    while *cursor < events.len() {
        let ev_ts = events[*cursor].timestamp().unwrap_or(Duration::ZERO);
        if ev_ts > simulated_now {
            break;
        }
        for change in synth.ingest(events[*cursor].clone()) {
            state.apply(change);
        }
        *cursor += 1;
    }

    if synth.is_stage_one() && simulated_now >= end_boot_ts / 2 && simulated_now < end_boot_ts {
        for change in synth.advance_basic_stage_two(simulated_now) {
            state.apply(change);
        }
    }

    if simulated_now >= end_boot_ts && state.progress() != BootProgress::Finished {
        for change in synth.finish_boot(end_boot_ts) {
            state.apply(change);
        }
    }
}

fn run_preview(module_dir: &Path, root_prefix: &Path, cfg: &FullAndroidConfig) -> io::Result<()> {
    let Some(_instance_guard) = SingleInstanceGuard::try_acquire(
        Path::new(INSTANCE_LOCK_PATH),
        Path::new(INSTANCE_PID_PATH),
    ) else {
        log_live_milestone("another bootvine-android instance holds the flock; skipping preview");
        return Ok(());
    };
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
    }

    let zygote_env = discover_zygote_runtime_env();
    let mut surface =
        SurfaceSession::spawn(module_dir, cfg, &zygote_env, Duration::from_secs(5), false)?;
    let colors = resolve_runtime_colors(cfg, true);
    let mut render_state = CachedRenderState::new(
        &origin,
        cfg.display.style,
        surface.cols,
        surface.rows,
        surface.nerd_icons,
    );
    let mut last_frame_sent: Option<Duration> = None;

    let mut cursor = 0usize;
    while cursor < events.len() && events[cursor].timestamp().is_none() {
        for change in synth.ingest(events[cursor].clone()) {
            state.apply(change);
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
            &events,
            &mut cursor,
            simulated_now,
            end_boot_ts,
            &mut synth,
            &mut state,
        );

        let display_now = simulated_now.min(end_boot_ts);
        apply_polled_grid_resize(
            &mut surface,
            &mut render_state,
            &origin,
            &cfg.display,
            &mut last_frame_sent,
            false,
        );
        let packet = render_state.render_diff(&state, cfg, colors, display_now);
        if should_send_frame_packet(
            render_state.has_previous,
            &packet,
            real_elapsed,
            last_frame_sent,
        ) {
            if surface.send_frame(&packet).is_err() {
                break;
            }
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
    state: &mut BootState,
) {
    let basic_stage_two_mark = end_boot_ts / 2;
    for event in events {
        if matches!(event, AndroidEvent::BootCompleted { .. }) && synth.is_stage_one() {
            for change in synth.advance_basic_stage_two(basic_stage_two_mark) {
                state.apply(change);
            }
        }
        for change in synth.ingest(event) {
            state.apply(change);
        }
    }
    if synth.is_stage_one() {
        for change in synth.advance_basic_stage_two(basic_stage_two_mark) {
            state.apply(change);
        }
    }
    if state.progress() != BootProgress::Finished {
        for change in synth.finish_boot(end_boot_ts) {
            state.apply(change);
        }
    }
}

fn resolve_dump_text_dimensions(display: &DisplayConfig) -> (u16, u16) {
    let base_cols = display.columns.max(48);
    if display.orientation == DisplayOrientation::Landscape {
        (compute_effective_columns(2560, 1600, base_cols), 34)
    } else {
        (base_cols, 40)
    }
}

fn dump_text_snapshot(root_prefix: &Path, cfg: &FullAndroidConfig) -> io::Result<()> {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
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

fn build_reconstructed_report_json(root_prefix: &Path, cfg: &FullAndroidConfig) -> String {
    let (origin, events, end_boot_ts) = collect_recorded_boot_events(root_prefix, cfg);
    let vocabulary = android_vocabulary();
    let mut state = BootState::new(Phase::Initrd, &vocabulary);
    let mut synth = AndroidBootSynthesizer::with_options(build_synth_options(cfg));
    for change in synth.opening_changes() {
        state.apply(change);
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

fn emit_boot_report_json(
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
            let output = format_json_report(&report, &config);
            match stdout
                .write_all(output.as_bytes())
                .and_then(|()| stdout.flush())
            {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[bootvine] probe-json: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        RunMode::ReportJson => {
            match emit_boot_report_json(&cli.root_prefix, &config, cli.reconstruct) {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[bootvine] report-json: {err}");
                    ExitCode::FAILURE
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        parse_grid_handshake, parse_init_environ_exports, parse_zygote_rc_setenv,
        sanitize_preload_entries,
    };

    #[test]
    fn parses_valid_grid_handshake_and_rejects_broken_pipe_lines() {
        assert_eq!(parse_grid_handshake("GRID 76 58 1\n"), Some((76, 58, true)));
        assert_eq!(parse_grid_handshake("GRID 30 12 0"), Some((40, 20, false)));
        assert_eq!(parse_grid_handshake(""), None);
        assert_eq!(parse_grid_handshake("FATAL EXCEPTION"), None);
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
            BootState, Phase,
            boot_origin::{BootOrigin, OriginDetail},
        };
        use ratatui_core::style::Color;

        let vocabulary = android_vocabulary();
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        for change in synth.ingest(AndroidEvent::NativeServiceStarting {
            at: Duration::from_millis(500),
            name: "ueventd".to_owned(),
        }) {
            state.apply(change);
        }
        let origin = BootOrigin {
            host: "Phone".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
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
        let kmscon_buf = super::render_frame_buffer(
            &state,
            &origin,
            &cfg,
            colors,
            &kmscon_glyphs,
            now,
            (72, 24),
        );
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
        use std::{
            io::Cursor,
            sync::{atomic::AtomicBool, mpsc},
            time::Duration,
        };

        use bootvine_android::boot_events::AndroidEvent;

        use super::read_logcat_stream;

        let mut payload = Vec::new();
        payload.extend_from_slice(b"12.000 1000 100 100 I VendorTag: garbage \xff\xfe\xfd bytes\n");
        payload.extend_from_slice(
            b"13.250 1000 1234 1234 I SystemServiceManager: Starting phase 500\n",
        );

        let (tx, rx) = mpsc::channel();
        let stop = AtomicBool::new(false);
        let mut reader = Cursor::new(payload);
        let keep_going = read_logcat_stream(&mut reader, &tx, true, &stop);
        assert!(keep_going);

        let events: Vec<AndroidEvent> = rx.try_iter().collect();
        assert_eq!(
            events,
            vec![AndroidEvent::BootPhase {
                at: Duration::from_millis(13_250),
                phase: 500,
            }]
        );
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
        let err =
            await_surface_handshake(&mut slow_proc, &slow_rx, Duration::from_millis(80), false)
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
        let grid =
            await_surface_handshake(&mut noisy_proc, &noisy_rx, Duration::from_secs(2), false)
                .expect("handshake should succeed after non-UTF-8 noise");
        assert_eq!(grid, (72, 44, true));
        noisy_proc.close_gracefully();
        assert!(noisy_proc.exited);
    }

    #[test]
    fn build_synth_options_allows_clearing_ignored_failures() {
        use bootvine_android::android_config::FullAndroidConfig;

        use super::build_synth_options;

        let default_opts = build_synth_options(&FullAndroidConfig::default());
        assert!(default_opts.ignored_failures.contains("wifisar"));
        assert!(default_opts.ignored_failures.contains("catSuspendMode"));
        assert!(default_opts.ignored_failures.contains("dump_mem_info"));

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
            frame_protocol::decode_frame_packet, synthesizer::AndroidBootSynthesizer,
        };
        use bootvine_screen::boot_model::{
            BootState, Phase,
            boot_origin::{BootOrigin, OriginDetail},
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
        let mut state = BootState::new(Phase::Initrd, &vocabulary);
        let mut synth = AndroidBootSynthesizer::new();
        for change in synth.opening_changes() {
            state.apply(change);
        }
        let origin = BootOrigin {
            host: "Phone (ModelX)".to_owned(),
            system: OriginDetail::Known("Android 16".to_owned()),
            generation: OriginDetail::Unknown,
            kernel: "Linux 6.6".to_owned(),
        };
        let cfg = FullAndroidConfig::default();
        let colors = cfg.resolved_colors();
        let mut cache = CachedRenderState::new(&origin, cfg.display.style, 68, 24, true);

        let first_pkt = cache.render_diff(&state, &cfg, colors, Duration::from_secs(1));
        let first_decoded = decode_frame_packet(&first_pkt).expect("valid first frame");
        assert!(first_decoded.full_clear);
        cache.commit_sent();

        // Identical frame at same timestamp produces 0 dirty cells using swapped pre-allocated buffers.
        let second_pkt = cache.render_diff(&state, &cfg, colors, Duration::from_secs(1));
        let second_decoded = decode_frame_packet(&second_pkt).expect("valid diff frame");
        assert!(!second_decoded.full_clear);
        assert!(second_decoded.cells.is_empty());

        cache.reset_diff();
        let third_pkt = cache.render_diff(&state, &cfg, colors, Duration::from_secs(1));
        assert!(
            decode_frame_packet(&third_pkt)
                .expect("valid reset frame")
                .full_clear
        );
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
            let guard =
                SingleInstanceGuard::try_acquire(&lock_path, &pid_path).expect("acquire lock");
            assert!(
                SingleInstanceGuard::try_acquire(&lock_path, &pid_path).is_none(),
                "second non-blocking flock acquire must fail while held"
            );
            fs::write(&pid_path, format!("{}\n", current_pid())).expect("write own pid");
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
            || true,
            |_| {},
        );
        assert_eq!(ready, SurfaceWait::Ready);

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

        let cfg = FullAndroidConfig::parse_toml_str(
            "[display]\norientation = \"landscape\"\ncolumns = 68\n",
        );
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

        assert_eq!(resolve_dump_text_dimensions(&cfg.display), (106, 34));
        let portrait_cfg = FullAndroidConfig::parse_toml_str(
            "[display]\norientation = \"portrait\"\ncolumns = 68\n",
        );
        assert_eq!(
            resolve_dump_text_dimensions(&portrait_cfg.display),
            (68, 40)
        );
    }
}
