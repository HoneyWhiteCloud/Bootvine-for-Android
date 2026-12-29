use std::{
    env,
    ffi::OsStr,
    fs,
    io::{self, BufReader, ErrorKind},
    mem::take,
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    str::from_utf8,
    sync::mpsc::{self, Receiver, RecvTimeoutError, TrySendError},
    thread,
    time::{Duration, Instant},
};

use bootvine_android::{
    android_config::{FullAndroidConfig, IconMode, decode_utf8_lenient},
    frame_protocol::MAX_GRID_CELLS,
    monotonic_clock::monotonic_now,
};
use bootvine_screen::screen_glyphs::Glyphs;
use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    fd::AsFd,
    fs::{OFlags, fcntl_getfl, fcntl_setfl},
    io::{Errno, write as rustix_write},
};

use super::{
    is_sys_boot_completed,
    watchers::{MAX_STREAM_LINE_BYTES, read_bounded_line},
};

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
const FRAME_WRITE_TIMEOUT: Duration = Duration::from_millis(250);
const MAX_HANDSHAKE_COLS: u16 = 512;
const MAX_HANDSHAKE_ROWS: u16 = 512;
const FRAME_WRITE_FALLBACK_POLL: Timespec = Timespec {
    tv_sec: 0,
    tv_nsec: 250_000_000,
};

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

pub(super) fn set_fd_nonblocking(fd: impl AsFd) -> io::Result<()> {
    let flags = fcntl_getfl(&fd).map_err(io::Error::from)?;
    fcntl_setfl(&fd, flags | OFlags::NONBLOCK).map_err(io::Error::from)
}

pub(super) fn write_all_nonblocking_with_timeout(
    fd: impl AsFd,
    mut packet: &[u8],
    timeout: Duration,
) -> io::Result<()> {
    let deadline = monotonic_now()
        .checked_add(timeout)
        .unwrap_or(Duration::MAX);

    while !packet.is_empty() {
        match rustix_write(&fd, packet) {
            Ok(0) => {
                return Err(io::Error::new(
                    ErrorKind::WriteZero,
                    "SurfaceHost stdin write returned 0 bytes",
                ));
            }
            Ok(written) => {
                packet = &packet[written..];
            }
            Err(Errno::INTR) => {
                if monotonic_now() >= deadline {
                    return Err(io::Error::new(
                        ErrorKind::TimedOut,
                        "SurfaceHost stdin write timed out",
                    ));
                }
            }
            Err(err) if err == Errno::AGAIN || err == Errno::WOULDBLOCK => {
                let Some(remaining) = deadline
                    .checked_sub(monotonic_now())
                    .filter(|dur| !dur.is_zero())
                else {
                    return Err(io::Error::new(
                        ErrorKind::TimedOut,
                        "SurfaceHost stdin write timed out",
                    ));
                };
                let ts = Timespec::try_from(remaining).unwrap_or(FRAME_WRITE_FALLBACK_POLL);
                let mut fds = [PollFd::new(&fd, PollFlags::OUT)];
                match poll(&mut fds, Some(&ts)) {
                    Ok(0) => {
                        if monotonic_now() >= deadline {
                            return Err(io::Error::new(
                                ErrorKind::TimedOut,
                                "SurfaceHost stdin write timed out",
                            ));
                        }
                    }
                    Ok(_) => {
                        let revents = fds[0].revents();
                        if revents.contains(PollFlags::NVAL) {
                            return Err(io::Error::new(
                                ErrorKind::InvalidInput,
                                "SurfaceHost stdin fd invalid",
                            ));
                        }
                        if revents.intersects(PollFlags::ERR | PollFlags::HUP)
                            && !revents.contains(PollFlags::OUT)
                        {
                            return Err(io::Error::new(
                                ErrorKind::BrokenPipe,
                                "SurfaceHost stdin closed",
                            ));
                        }
                    }
                    Err(Errno::INTR) => {}
                    Err(poll_err) => return Err(io::Error::from(poll_err)),
                }
            }
            Err(other_err) => return Err(io::Error::from(other_err)),
        }
    }
    Ok(())
}

pub(super) struct SurfaceHostProcess {
    pub(super) child: Child,
    pub(super) stdin: Option<ChildStdin>,
    pub(super) fade_out_ms: u16,
    pub(super) exited: bool,
}

impl SurfaceHostProcess {
    pub(super) fn close_gracefully(&mut self) {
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

    pub(super) fn send_frame_with_timeout(
        &mut self,
        packet: &[u8],
        timeout: Duration,
    ) -> io::Result<()> {
        let result = {
            let stdin = self
                .stdin
                .as_ref()
                .ok_or_else(|| io::Error::new(ErrorKind::BrokenPipe, "SurfaceHost stdin closed"))?;
            write_all_nonblocking_with_timeout(stdin, packet, timeout)
        };
        match result {
            Ok(()) => Ok(()),
            Err(err) => {
                let status_note = self.kill_and_reap();
                Err(io::Error::new(err.kind(), format!("{err} ({status_note})")))
            }
        }
    }

    pub(super) fn kill_and_reap(&mut self) -> String {
        drop(self.stdin.take());
        if self.exited {
            return "already exited".to_owned();
        }
        // Report the real exit status when the child already died on its own, instead of
        // racing it with a kill that would surface as SIGKILL.
        if let Ok(Some(status)) = self.child.try_wait() {
            self.exited = true;
            return format!("{status}");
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

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct SurfaceBootState {
    pub(super) boot_completed: bool,
    pub(super) bootanim_exited: bool,
    pub(super) received_any: bool,
}

pub(super) struct SurfaceSession {
    proc: SurfaceHostProcess,
    line_rx: Receiver<String>,
    pub(super) cols: u16,
    pub(super) rows: u16,
    pub(super) nerd_icons: bool,
    connected_at: Duration,
    boot_state: SurfaceBootState,
    pending_grid_changed: bool,
}

#[derive(Default)]
pub(super) struct ZygoteRuntimeEnv {
    pub(super) ld_preload: Option<String>,
    pub(super) ld_library_path: Option<String>,
    pub(super) fallback_vars: Vec<(String, String)>,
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

pub(super) fn parse_zygote_rc_setenv(rc_text: &str, want_64bit: bool) -> Vec<(String, String)> {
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

pub(super) fn parse_init_environ_exports(rc_text: &str) -> Vec<(String, String)> {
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

pub(super) fn sanitize_preload_entries(
    raw: &str,
    file_exists: impl Fn(&str) -> bool,
) -> Vec<String> {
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

pub(super) fn is_matching_running_zygote(
    exe_path: Option<&Path>,
    args: &[&str],
    want_64bit: bool,
) -> bool {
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

pub(super) fn discover_zygote_runtime_env() -> ZygoteRuntimeEnv {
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

// Use ASCII hex across app_process so supplementary glyphs survive JNI argv decoding.
fn nerd_glyph_codepoints() -> String {
    let mut symbols: Vec<_> = Glyphs::fitting(|_| true).drawn_symbols().collect();
    symbols.sort_unstable();
    symbols.dedup();
    symbols
        .into_iter()
        .map(|symbol| format!("{:x}", u32::from(symbol)))
        .collect::<Vec<_>>()
        .join(",")
}

pub(super) fn build_surface_host_command(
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
        .arg("--nerd-glyphs")
        .arg(nerd_glyph_codepoints())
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

const SURFACE_STDOUT_QUEUE_CAPACITY: usize = 512;

pub(super) fn spawn_surface_stdout_reader(stdout: ChildStdout) -> Receiver<String> {
    let (line_tx, line_rx) = mpsc::sync_channel(SURFACE_STDOUT_QUEUE_CAPACITY);
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut raw = Vec::new();
        let mut forward = true;
        loop {
            match read_bounded_line(&mut reader, &mut raw, MAX_STREAM_LINE_BYTES) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if forward {
                        let decoded = decode_utf8_lenient(&raw);
                        match line_tx.try_send(decoded) {
                            Ok(()) => {}
                            Err(TrySendError::Disconnected(_)) => {
                                forward = false;
                            }
                            Err(TrySendError::Full(msg)) => {
                                if (parse_grid_handshake(&msg).is_some()
                                    || parse_state_line(&msg).is_some())
                                    && line_tx.send(msg).is_err()
                                {
                                    forward = false;
                                }
                            }
                        }
                    }
                }
            }
        }
    });
    line_rx
}

pub(super) fn await_surface_handshake(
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
    pub(super) fn spawn(
        module_dir: &Path,
        cfg: &FullAndroidConfig,
        zygote_env: &ZygoteRuntimeEnv,
        handshake_timeout: Duration,
        check_boot_completed: bool,
    ) -> io::Result<Self> {
        let mut command = build_surface_host_command(module_dir, cfg, zygote_env);
        let child = command.spawn()?;
        Self::from_child(child, cfg, handshake_timeout, check_boot_completed)
    }

    pub(super) fn from_child(
        mut child: Child,
        cfg: &FullAndroidConfig,
        handshake_timeout: Duration,
        check_boot_completed: bool,
    ) -> io::Result<Self> {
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
        if let Err(err) = set_fd_nonblocking(&stdin) {
            drop(stdin);
            let _ = child.kill();
            let _ = child.wait();
            return Err(err);
        }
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
            connected_at: monotonic_now(),
            boot_state: SurfaceBootState::default(),
            pending_grid_changed: false,
        })
    }

    pub(super) fn drain_messages(&mut self, icon_mode: IconMode) {
        while let Ok(line) = self.line_rx.try_recv() {
            if let Some((cols, rows, surface_nerd)) = parse_grid_handshake(&line) {
                let nerd_icons = icon_mode.resolve(surface_nerd);
                if self.cols != cols || self.rows != rows || self.nerd_icons != nerd_icons {
                    self.cols = cols;
                    self.rows = rows;
                    self.nerd_icons = nerd_icons;
                    self.pending_grid_changed = true;
                }
            } else if let Some((boot_completed, bootanim_exited)) = parse_state_line(&line) {
                self.boot_state.boot_completed = boot_completed;
                self.boot_state.bootanim_exited = bootanim_exited;
                self.boot_state.received_any = true;
            }
        }
    }

    pub(super) fn poll_grid_resize(&mut self, icon_mode: IconMode) -> bool {
        self.drain_messages(icon_mode);
        take(&mut self.pending_grid_changed)
    }

    pub(super) const fn boot_state(&self) -> SurfaceBootState {
        self.boot_state
    }

    pub(super) const fn connected_at(&self) -> Duration {
        self.connected_at
    }

    pub(super) fn send_frame(&mut self, packet: &[u8]) -> io::Result<()> {
        self.proc
            .send_frame_with_timeout(packet, FRAME_WRITE_TIMEOUT)
    }

    pub(super) fn close(mut self) {
        self.proc.close_gracefully();
    }
}

pub(super) fn parse_grid_handshake(line: &str) -> Option<(u16, u16, bool)> {
    let rest = line.trim().strip_prefix("GRID ")?;
    let mut parts = rest.split_whitespace();
    let cols: u16 = parts.next()?.parse().inspect_err(|_| ()).ok()?;
    let rows: u16 = parts.next()?.parse().inspect_err(|_| ()).ok()?;
    if cols == 0 || rows == 0 || cols > MAX_HANDSHAKE_COLS || rows > MAX_HANDSHAKE_ROWS {
        return None;
    }
    let nerd = match parts.next()? {
        "0" => false,
        "1" => true,
        _ => return None,
    };
    if parts.next().is_some() {
        return None;
    }
    let clamped_cols = cols.max(40);
    let clamped_rows = rows.max(20);
    let total_cells = usize::from(clamped_cols).checked_mul(usize::from(clamped_rows))?;
    if total_cells > MAX_GRID_CELLS {
        return None;
    }
    Some((clamped_cols, clamped_rows, nerd))
}

pub(super) fn parse_state_line(line: &str) -> Option<(bool, bool)> {
    let rest = line.trim().strip_prefix("STATE ")?;
    let mut parts = rest.split_whitespace();
    let boot_completed = match parts.next()? {
        "0" => false,
        "1" => true,
        _ => return None,
    };
    let bootanim_exited = match parts.next()? {
        "0" => false,
        "1" => true,
        _ => return None,
    };
    if parts.next().is_some() {
        return None;
    }
    Some((boot_completed, bootanim_exited))
}
