use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, ErrorKind, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio, id as current_pid},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering as AtomicOrdering},
        mpsc::{self, Receiver, SyncSender, TrySendError},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use bootvine_android::{
    android_config::{FullAndroidConfig, decode_utf8_lenient_cow},
    boot_events::{
        AndroidEvent, MonotonicLogcatRebaser, parse_boot_kpi_line, parse_bootprof_line,
        parse_kmsg_or_dmesg_line, parse_phoenix_line,
    },
    monotonic_clock::monotonic_now,
};
use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    fd::OwnedFd,
    fs::{FlockOperation, Mode, OFlags, flock, open},
    io::{Errno, read},
};

const KMSG_POLL_TIMEOUT: Timespec = Timespec {
    tv_sec: 0,
    tv_nsec: 120_000_000,
};
pub(super) const MAX_STREAM_LINE_BYTES: usize = 64 * 1024;
pub(super) const LIVE_EVENT_QUEUE_CAPACITY: usize = 4096;
const HIGH_PRIORITY_RESERVE_CAPACITY: usize = 512;

#[expect(
    clippy::disallowed_methods,
    reason = "clamping discarded byte count at usize::MAX preserves non-zero length on overlong streams"
)]
pub(super) fn read_bounded_line<R: BufRead>(
    reader: &mut R,
    out: &mut Vec<u8>,
    max_bytes: usize,
) -> io::Result<usize> {
    out.clear();
    let mut total_read = 0_usize;
    loop {
        let available = match reader.fill_buf() {
            Ok([]) => return Ok(total_read),
            Ok(buf) => buf,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        };
        if let Some(nl_pos) = available.iter().position(|&b| b == b'\n') {
            let chunk_len = nl_pos + 1;
            if out.len() < max_bytes {
                let room = max_bytes - out.len();
                out.extend_from_slice(&available[..chunk_len.min(room)]);
            }
            reader.consume(chunk_len);
            total_read = total_read.saturating_add(chunk_len);
            return Ok(total_read);
        }
        let chunk_len = available.len();
        if out.len() < max_bytes {
            let room = max_bytes - out.len();
            out.extend_from_slice(&available[..chunk_len.min(room)]);
        }
        reader.consume(chunk_len);
        total_read = total_read.saturating_add(chunk_len);
    }
}

const fn is_high_priority_event(event: &AndroidEvent) -> bool {
    match event {
        AndroidEvent::KernelSuReady { .. }
        | AndroidEvent::InitStage { .. }
        | AndroidEvent::KsudExec { .. }
        | AndroidEvent::PhoenixStage { .. }
        | AndroidEvent::VendorProbe { .. }
        | AndroidEvent::BootPhase { .. }
        | AndroidEvent::SystemFailure { .. }
        | AndroidEvent::BoottimeProperty { .. }
        | AndroidEvent::ModuleDiscovered { .. }
        | AndroidEvent::BootCompleted { .. } => true,
        AndroidEvent::NativeServiceExited { status, signal, .. } => {
            *status != 0 || signal.is_some()
        }
        AndroidEvent::InitAction { .. }
        | AndroidEvent::NativeServiceStarting { .. }
        | AndroidEvent::NativeServiceStarted { .. }
        | AndroidEvent::SystemServiceStarting { .. }
        | AndroidEvent::SystemTimingBegin { .. }
        | AndroidEvent::SystemTimingComplete { .. } => false,
    }
}

#[derive(Default)]
struct QueueState {
    pending: AtomicUsize,
    dropped: AtomicU64,
    closed: AtomicBool,
}

#[derive(Clone)]
pub(super) struct LiveEventSender {
    tx: SyncSender<AndroidEvent>,
    capacity: usize,
    state: Arc<QueueState>,
}

impl LiveEventSender {
    pub(super) fn send_event(&self, event: AndroidEvent) -> bool {
        // Reserve space before sending so concurrent producers cannot fill the
        // milestone reserve with ordinary events. All accepted events share one
        // FIFO: BootCompleted must never overtake an earlier failure.
        let pending = self.state.pending.fetch_add(1, AtomicOrdering::Relaxed);
        let connected = if pending < self.capacity || is_high_priority_event(&event) {
            match self.tx.try_send(event) {
                Ok(()) => return true,
                Err(TrySendError::Disconnected(_)) => false,
                Err(TrySendError::Full(_)) => true,
            }
        } else {
            !self.state.closed.load(AtomicOrdering::Acquire)
        };
        self.state.pending.fetch_sub(1, AtomicOrdering::Relaxed);
        if connected {
            self.state.dropped.fetch_add(1, AtomicOrdering::Relaxed);
        }
        connected
    }
}

pub(super) struct LiveEventReceiver {
    rx: Receiver<AndroidEvent>,
    state: Arc<QueueState>,
}

impl LiveEventReceiver {
    pub(super) fn try_recv(&self) -> Option<AndroidEvent> {
        let event = self.rx.try_recv().ok()?;
        self.state.pending.fetch_sub(1, AtomicOrdering::Relaxed);
        Some(event)
    }

    pub(super) fn take_dropped_count(&self) -> u64 {
        self.state.dropped.swap(0, AtomicOrdering::Relaxed)
    }
}

impl Drop for LiveEventReceiver {
    fn drop(&mut self) {
        // Above the ordinary quota, senders skip try_send and need this signal.
        self.state.closed.store(true, AtomicOrdering::Release);
    }
}

pub(super) fn bounded_live_event_channel(capacity: usize) -> (LiveEventSender, LiveEventReceiver) {
    let (tx, rx) = mpsc::sync_channel(capacity + HIGH_PRIORITY_RESERVE_CAPACITY);
    let state = Arc::new(QueueState::default());
    (
        LiveEventSender {
            tx,
            capacity,
            state: Arc::clone(&state),
        },
        LiveEventReceiver { rx, state },
    )
}

#[derive(Default)]
pub(super) struct VendorProbeCursor {
    pub(super) byte_offset: usize,
    pub(super) missing: bool,
    /// Length of an unterminated trailing line seen on the previous poll (0 if none).
    pub(super) pending_tail_len: usize,
    read_buf: Vec<u8>,
}

#[derive(Default)]
pub(super) struct ProbeCursors {
    phoenix: VendorProbeCursor,
    bootprof: VendorProbeCursor,
    kpi: VendorProbeCursor,
}

pub(super) struct SingleInstanceGuard {
    lock_fd: Option<OwnedFd>,
    pid_path: PathBuf,
    expected_pid: String,
}

impl SingleInstanceGuard {
    pub(super) fn try_acquire(lock_path: &Path, pid_path: &Path) -> Option<Self> {
        let expected_pid = current_pid().to_string();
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
                    Err(err) => {
                        eprintln!(
                            "[bootvine] flock unavailable on {} ({err}); proceeding without flock",
                            lock_path.display()
                        );
                        break None;
                    }
                }
            },
            Err(err) => {
                eprintln!(
                    "[bootvine] failed to open lock {} ({err}); proceeding without flock",
                    lock_path.display()
                );
                None
            }
        };
        if lock_fd.is_some()
            && let Err(err) = fs::write(pid_path, format!("{expected_pid}\n"))
        {
            eprintln!(
                "[bootvine] failed to write pid file {}: {err}",
                pid_path.display()
            );
        }
        Some(Self {
            lock_fd,
            pid_path: pid_path.to_path_buf(),
            expected_pid,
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

pub(super) fn discover_enabled_ksu_modules(modules_root: &Path) -> Vec<AndroidEvent> {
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

pub(super) fn drain_dev_kmsg_backlog(events: &mut Vec<AndroidEvent>) -> Option<OwnedFd> {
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
                let line = decode_utf8_lenient_cow(&buf[..len]);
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
    sender: LiveEventSender,
    stop: Arc<AtomicBool>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while !stop.load(AtomicOrdering::Acquire) {
            match read(&fd, &mut buf) {
                Ok(0) => break,
                Ok(len) => {
                    let line = decode_utf8_lenient_cow(&buf[..len]);
                    if let Some(event) = parse_kmsg_or_dmesg_line(&line)
                        && !sender.send_event(event)
                    {
                        break;
                    }
                }
                Err(Errno::PIPE | Errno::INTR) => {}
                Err(Errno::AGAIN) => {
                    let mut fds = [PollFd::new(&fd, PollFlags::IN | PollFlags::PRI)];
                    match poll(&mut fds, Some(&KMSG_POLL_TIMEOUT)) {
                        Ok(_) => {
                            let revents = fds[0].revents();
                            if revents.contains(PollFlags::NVAL)
                                || (revents.contains(PollFlags::HUP)
                                    && !revents.intersects(
                                        PollFlags::IN | PollFlags::PRI | PollFlags::ERR,
                                    ))
                            {
                                break;
                            }
                        }
                        Err(Errno::INTR) => {}
                        Err(_) => break,
                    }
                }
                Err(_) => break,
            }
        }
    })
}

pub(super) fn read_logcat_stream_with_clock<R: BufRead>(
    reader: &mut R,
    sender: &LiveEventSender,
    allow_vendor_probe: bool,
    stop: &AtomicBool,
    mut now_fn: impl FnMut() -> Duration,
) -> bool {
    let mut raw_line = Vec::new();
    let mut rebaser = MonotonicLogcatRebaser::new();
    while !stop.load(AtomicOrdering::Acquire) {
        match read_bounded_line(reader, &mut raw_line, MAX_STREAM_LINE_BYTES) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let decoded = decode_utf8_lenient_cow(&raw_line);
                let line = decoded.trim_end_matches(['\r', '\n']);
                if let Some(event) = rebaser.parse_live_line_with(line, &mut now_fn) {
                    if !allow_vendor_probe && matches!(event, AndroidEvent::VendorProbe { .. }) {
                        continue;
                    }
                    if !sender.send_event(event) {
                        return false;
                    }
                }
            }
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
    pub(super) fn stop(&mut self) {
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
    sender: LiveEventSender,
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
                read_logcat_stream_with_clock(
                    &mut reader,
                    &sender,
                    allow_vendor_probe,
                    &thread_stop,
                    monotonic_now,
                )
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

pub(super) struct LiveWatchers {
    stop: Arc<AtomicBool>,
    kmsg_handle: Option<JoinHandle<()>>,
    logcat_handle: Option<LogcatWatcherHandle>,
}

impl LiveWatchers {
    pub(super) fn stop(&mut self) {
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

pub(super) fn poll_incremental_file(
    path: &Path,
    cursor: &mut VendorProbeCursor,
    parser: fn(&str) -> Option<AndroidEvent>,
) -> Vec<AndroidEvent> {
    if cursor.missing {
        return Vec::new();
    }
    let VendorProbeCursor {
        byte_offset,
        missing,
        pending_tail_len,
        read_buf,
    } = cursor;
    read_buf.clear();
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(err) => {
            if err.kind() == ErrorKind::NotFound {
                *missing = true;
            }
            return Vec::new();
        }
    };
    if let Err(err) = file.read_to_end(read_buf) {
        if err.kind() == ErrorKind::NotFound {
            *missing = true;
        }
        return Vec::new();
    }
    if read_buf.len() <= *byte_offset {
        return Vec::new();
    }
    let unread = &read_buf[*byte_offset..];
    // Hold back an unterminated trailing line for one poll so a line that is still
    // being written is not parsed (and permanently skipped) half-way; if the tail is
    // unchanged on the next poll the file simply has no trailing newline, so consume it.
    let complete_len = unread
        .iter()
        .rposition(|&b| b == b'\n')
        .map_or(0, |pos| pos + 1);
    let tail_len = unread.len() - complete_len;
    let take = if tail_len == 0 || tail_len == *pending_tail_len {
        *pending_tail_len = 0;
        unread.len()
    } else {
        *pending_tail_len = tail_len;
        complete_len
    };
    if take == 0 {
        return Vec::new();
    }
    let delta = decode_utf8_lenient_cow(&unread[..take]);
    *byte_offset += take;
    let mut events = Vec::new();
    for line in delta.lines() {
        if let Some(event) = parser(line) {
            events.push(event);
        }
    }
    events
}

pub(super) fn poll_new_vendor_probe_events(offsets: &mut ProbeCursors) -> Vec<AndroidEvent> {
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

pub(super) fn spawn_live_watchers(
    cfg: &FullAndroidConfig,
    kmsg_fd: Option<OwnedFd>,
) -> (LiveEventReceiver, LiveWatchers) {
    let sources = cfg.android.effective_sources();
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = bounded_live_event_channel(LIVE_EVENT_QUEUE_CAPACITY);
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
