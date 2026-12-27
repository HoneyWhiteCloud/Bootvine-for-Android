use std::{fmt::Write as _, fs, str::from_utf8, time::Duration};

use bootvine_screen::boot_model::boot_origin::{BootOrigin, BootedGeneration, SystemName};

use crate::{android_config::OriginOverrides, boot_report::TimeSource};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProbeSource {
    Bootprof,
    BootKpi,
    EventLog,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VendorMilestone {
    MountAllStart,
    MountAllEnd,
    FsCheckStart,
    FsCheckEnd,
    RestoreconDataStart,
    RestoreconDataEnd,
    PostFsDataTriggered,
    ZygotePreloadStart,
    ZygotePreloadEnd,
    ZygoteGcInitStart,
    ZygoteGcInitEnd,
    SystemServerStart,
    PmsStart,
    PmsSystemScanStart,
    PmsDataScanStart,
    PmsScanEnd,
    AmsReady,
    EnableScreen,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AndroidEvent {
    KernelSuReady {
        at: Duration,
        version: String,
    },
    InitStage {
        at: Duration,
        stage: String,
        source: TimeSource,
    },
    InitAction {
        at: Duration,
        action: String,
    },
    NativeServiceStarting {
        at: Duration,
        name: String,
    },
    NativeServiceStarted {
        at: Duration,
        name: String,
        pid: u32,
    },
    NativeServiceExited {
        at: Duration,
        name: String,
        pid: u32,
        status: i32,
        signal: Option<i32>,
        oneshot: bool,
        took: Option<Duration>,
    },
    KsudExec {
        at: Duration,
        pid: u32,
    },
    PhoenixStage {
        at: Duration,
        stage: String,
        pid: u32,
    },
    VendorProbe {
        at: Duration,
        milestone: VendorMilestone,
        source: ProbeSource,
    },
    BootPhase {
        at: Duration,
        phase: u32,
    },
    SystemServiceStarting {
        at: Duration,
        class_name: String,
        tid: u32,
    },
    SystemTimingBegin {
        at: Duration,
        tag: String,
        tid: u32,
    },
    SystemTimingComplete {
        at: Duration,
        tag: String,
        took: Duration,
        tid: u32,
    },
    SystemFailure {
        at: Duration,
        unit: String,
        reason: String,
        log_line: String,
    },
    BoottimeProperty {
        service: String,
        started_at: Duration,
    },
    ModuleDiscovered {
        id: String,
        name: String,
    },
    BootCompleted {
        at: Duration,
        source: TimeSource,
    },
}

impl AndroidEvent {
    #[must_use]
    pub fn timestamp(&self) -> Option<Duration> {
        match self {
            Self::KernelSuReady { at, .. }
            | Self::InitStage { at, .. }
            | Self::InitAction { at, .. }
            | Self::NativeServiceStarting { at, .. }
            | Self::NativeServiceStarted { at, .. }
            | Self::NativeServiceExited { at, .. }
            | Self::KsudExec { at, .. }
            | Self::PhoenixStage { at, .. }
            | Self::VendorProbe { at, .. }
            | Self::BootPhase { at, .. }
            | Self::SystemServiceStarting { at, .. }
            | Self::SystemTimingBegin { at, .. }
            | Self::SystemTimingComplete { at, .. }
            | Self::SystemFailure { at, .. }
            | Self::BootCompleted { at, .. } => Some(*at),
            Self::BoottimeProperty { started_at, .. } => Some(*started_at),
            Self::ModuleDiscovered { .. } => None,
        }
    }
}

fn parse_scaled_fraction(frac: &str, max_digits: usize, initial_scale: u64) -> Option<u64> {
    if frac.is_empty() || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut value = 0_u64;
    let mut scale = initial_scale;
    for byte in frac.bytes().take(max_digits) {
        let digit = u64::from(byte - b'0');
        value = value.checked_add(digit.checked_mul(scale)?)?;
        scale /= 10;
    }
    Some(value)
}

fn parse_decimal_seconds(raw: &str) -> Option<Duration> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (secs_part, frac_part) = trimmed.split_once('.').unwrap_or((trimmed, "0"));
    let secs: u64 = secs_part.parse().inspect_err(|_| ()).ok()?;
    let nanos_u64 = parse_scaled_fraction(frac_part, 9, 100_000_000)?;
    let nanos = u32::try_from(nanos_u64).ok()?;
    Some(Duration::new(secs, nanos))
}

fn parse_signed_decimal_seconds_nanos(raw: &str) -> Option<i128> {
    let trimmed = raw.trim();
    let (negative, unsigned) = if let Some(rest) = trimmed.strip_prefix('-') {
        (true, rest)
    } else if let Some(rest) = trimmed.strip_prefix('+') {
        (false, rest)
    } else {
        (false, trimmed)
    };
    if unsigned.is_empty() || !unsigned.bytes().next()?.is_ascii_digit() {
        return None;
    }
    let dur = parse_decimal_seconds(unsigned)?;
    let nanos = i128::try_from(dur.as_nanos()).ok()?;
    if negative {
        nanos.checked_neg()
    } else {
        Some(nanos)
    }
}

fn duration_from_signed_nanos(nanos: i128) -> Option<Duration> {
    if nanos < 0 {
        return None;
    }
    let secs = u64::try_from(nanos / 1_000_000_000).ok()?;
    let subsec_nanos = u32::try_from(nanos % 1_000_000_000).ok()?;
    Some(Duration::new(secs, subsec_nanos))
}

fn parse_decimal_millis(raw: &str) -> Option<Duration> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (ms_part, frac_part) = trimmed.split_once('.').unwrap_or((trimmed, "0"));
    let millis: u64 = ms_part.parse().inspect_err(|_| ()).ok()?;
    let sub_nanos = parse_scaled_fraction(frac_part, 6, 100_000)?;
    let total_nanos = millis.checked_mul(1_000_000)?.checked_add(sub_nanos)?;
    Some(Duration::from_nanos(total_nanos))
}

#[must_use]
pub fn parse_kmsg_or_dmesg_line(line: &str) -> Option<AndroidEvent> {
    let (at, message) = split_kernel_timestamp(line)?;
    let msg = message.trim();
    if let Some(rest) = msg.strip_prefix("KernelSU: Initialized with driver version: ") {
        let version = rest
            .split(',')
            .next()
            .unwrap_or("unknown")
            .trim()
            .to_owned();
        return Some(AndroidEvent::KernelSuReady { at, version });
    }
    if let Some(pid_str) =
        msg.strip_prefix("KernelSU: hook_manager: escape to root for init executing ksud: ")
    {
        let pid = pid_str.trim().parse().inspect_err(|_| ()).ok()?;
        return Some(AndroidEvent::KsudExec { at, pid });
    }
    let init_msg = msg.strip_prefix("init: ")?;
    if let Some(rest) = init_msg.strip_prefix("init ")
        && let Some(stage) = rest.strip_suffix(" stage started!")
    {
        return Some(AndroidEvent::InitStage {
            at,
            stage: stage.trim().to_owned(),
            source: TimeSource::Kmsg,
        });
    }
    if let Some(rest) = init_msg.strip_prefix("processing action (")
        && let Some((action, _)) = rest.split_once(')')
    {
        return Some(AndroidEvent::InitAction {
            at,
            action: action.trim().to_owned(),
        });
    }
    if let Some(rest) = init_msg.strip_prefix("starting service '")
        && let Some((name, _)) = rest.split_once('\'')
    {
        return Some(AndroidEvent::NativeServiceStarting {
            at,
            name: name.to_owned(),
        });
    }
    if let Some(rest) = init_msg.strip_prefix("... started service '")
        && let Some((name, after_name)) = rest.split_once("' has pid ")
    {
        let pid = after_name.trim().parse().inspect_err(|_| ()).ok()?;
        return Some(AndroidEvent::NativeServiceStarted {
            at,
            name: name.to_owned(),
            pid,
        });
    }
    parse_init_service_exit(at, init_msg)
}

fn parse_init_service_exit(at: Duration, init_msg: &str) -> Option<AndroidEvent> {
    let rest = init_msg.strip_prefix("Service '")?;
    let (name, after_name) = rest.split_once("' (pid ")?;
    let (pid_str, detail_rest, is_signal) =
        if let Some((pid_part, exit_part)) = after_name.split_once(") exited with status ") {
            (pid_part, exit_part, false)
        } else if let Some((pid_part, sig_part)) = after_name.split_once(") received signal ") {
            (pid_part, sig_part, true)
        } else {
            return None;
        };
    let pid = pid_str.trim().parse().inspect_err(|_| ()).ok()?;
    let code: i32 = detail_rest
        .split_whitespace()
        .next()?
        .parse()
        .inspect_err(|_| ())
        .ok()?;
    let (status, signal) = if is_signal {
        if code <= 0 {
            return None;
        }
        (128_i32.checked_add(code).unwrap_or(i32::MAX), Some(code))
    } else {
        (code, None)
    };
    let oneshot = detail_rest.contains("oneshot");
    let took = detail_rest
        .split_once("took ")
        .and_then(|(_, after_took)| after_took.split_whitespace().next())
        .and_then(parse_decimal_seconds);
    Some(AndroidEvent::NativeServiceExited {
        at,
        name: name.to_owned(),
        pid,
        status,
        signal,
        oneshot,
        took,
    })
}

#[must_use]
pub fn has_kernel_timestamp(line: &str) -> bool {
    split_kernel_timestamp(line).is_some()
}

fn try_parse_dev_kmsg_header(header: &str) -> Option<Duration> {
    let without_prio = if header.starts_with('<') {
        let (_, rest) = header.split_once('>')?;
        rest.trim_start()
    } else {
        header
    };
    if without_prio.starts_with('[') {
        return None;
    }
    let mut parts = without_prio.split(',');
    let prio_str = parts.next()?;
    let seq_str = parts.next()?;
    let usec_str = parts.next()?;
    let _prio: u64 = prio_str.parse().inspect_err(|_| ()).ok()?;
    let _seq: u64 = seq_str.parse().inspect_err(|_| ()).ok()?;
    let usec: u64 = usec_str.parse().inspect_err(|_| ()).ok()?;
    Some(Duration::from_micros(usec))
}

fn split_kernel_timestamp(line: &str) -> Option<(Duration, &str)> {
    let first_line = line.split('\n').next().unwrap_or(line);
    let trimmed = first_line.trim_start();
    if let Some((header, message)) = trimmed.split_once(';')
        && let Some(duration) = try_parse_dev_kmsg_header(header)
    {
        return Some((duration, message));
    }
    let without_prio = if trimmed.starts_with('<') {
        let (_, rest) = trimmed.split_once('>')?;
        rest.trim_start()
    } else {
        trimmed
    };
    let inside = without_prio.strip_prefix('[')?;
    let (sec_str, message) = inside.split_once(']')?;
    let duration = parse_decimal_seconds(sec_str)?;
    Some((duration, message))
}

#[must_use]
pub fn parse_phoenix_line(line: &str) -> Option<AndroidEvent> {
    let (ms_raw, rest) = line.split_once(':')?;
    let (proc_raw, stage_raw) = rest.rsplit_once(':')?;
    let ms_str = ms_raw.trim();
    let proc_str = proc_raw.trim();
    let stage = stage_raw.trim();
    if stage.is_empty() {
        return None;
    }
    let at = parse_decimal_millis(ms_str)?;
    let pid_str = proc_str
        .split_once('-')
        .map_or(proc_str, |(pid_part, _)| pid_part.trim());
    let pid = pid_str.parse().unwrap_or(0);
    if stage == "STAGE_ANDROID_BOOT_COMPLETED" {
        return Some(AndroidEvent::BootCompleted {
            at,
            source: TimeSource::Phoenix,
        });
    }
    Some(AndroidEvent::PhoenixStage {
        at,
        stage: stage.to_owned(),
        pid,
    })
}

/// Parses `MediaTek` / Xiaomi / Redmi / vivo / Honor `/proc/bootprof` lines.
#[must_use]
pub fn parse_bootprof_line(line: &str) -> Option<AndroidEvent> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return None;
    }
    let (ms_str, payload_raw) = trimmed.split_once(':')?;
    let at = parse_decimal_millis(ms_str)?;
    let payload = payload_raw.trim();
    if payload.is_empty() {
        return None;
    }

    if payload.contains("BOOT_COMPLETED") || payload.eq_ignore_ascii_case("BOOT_Animation:END") {
        return Some(AndroidEvent::BootCompleted {
            at,
            source: TimeSource::Bootprof,
        });
    }

    let milestone = if payload.contains("INIT:Mount_START") || payload == "Mount_START" {
        VendorMilestone::MountAllStart
    } else if payload.contains("INIT:Mount_END") || payload == "Mount_END" {
        VendorMilestone::MountAllEnd
    } else if payload.contains("on-post-fs-data") || payload.contains("INIT:post-fs-data") {
        VendorMilestone::PostFsDataTriggered
    } else if payload.contains("Zygote:Preload Start") || payload.contains("Preload_Start") {
        VendorMilestone::ZygotePreloadStart
    } else if payload.contains("Zygote:Preload End") || payload.contains("Preload_End") {
        VendorMilestone::ZygotePreloadEnd
    } else if payload.contains("SysServerInit_START") || payload.contains("SystemServer_Start") {
        VendorMilestone::SystemServerStart
    } else if payload.contains("PackageManagerService_Start") {
        VendorMilestone::PmsStart
    } else if payload.contains("PMS_scan_START")
        || payload.contains("PMS_Scan_Start")
        || payload.contains("PMS_system_scan_START")
    {
        VendorMilestone::PmsSystemScanStart
    } else if payload.contains("PMS_data_scan_START") {
        VendorMilestone::PmsDataScanStart
    } else if payload.contains("PMS_scan_END")
        || payload.contains("PMS_Scan_End")
        || payload.contains("PMS_READY")
    {
        VendorMilestone::PmsScanEnd
    } else if payload.contains("AMS_READY") || payload.contains("SysServerInit_END") {
        VendorMilestone::AmsReady
    } else if payload.contains("ENABLE_SCREEN") || payload.contains("AMS_ENABLE_SCREEN") {
        VendorMilestone::EnableScreen
    } else {
        return None;
    };

    Some(AndroidEvent::VendorProbe {
        at,
        milestone,
        source: ProbeSource::Bootprof,
    })
}

/// Parses Qualcomm `/sys/kernel/boot_kpi/kpi_values` lines (`<marker_name>  <sec>`).
#[must_use]
pub fn parse_boot_kpi_line(line: &str) -> Option<AndroidEvent> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with("KPI_NAME") {
        return None;
    }
    let (label_part, sec_token) = trimmed.rsplit_once(char::is_whitespace)?;
    let at = parse_decimal_seconds(sec_token)?;
    let label = label_part.trim();
    if label.contains("init_first_stage") {
        return Some(AndroidEvent::InitStage {
            at,
            stage: "first".to_owned(),
            source: TimeSource::BootKpi,
        });
    }
    if label.contains("init_second_stage") {
        return Some(AndroidEvent::InitStage {
            at,
            stage: "second".to_owned(),
            source: TimeSource::BootKpi,
        });
    }
    let milestone = if label.contains("mount_all_start") || label.contains("Mount_START") {
        VendorMilestone::MountAllStart
    } else if label.contains("mount_all_end") || label.contains("Mount_END") {
        VendorMilestone::MountAllEnd
    } else if label.contains("zygot") && label.contains("preload_start") {
        VendorMilestone::ZygotePreloadStart
    } else if label.contains("zygot") && label.contains("preload_end") {
        VendorMilestone::ZygotePreloadEnd
    } else if label.contains("boot_complete") || label.contains("BOOT_COMPLETED") {
        return Some(AndroidEvent::BootCompleted {
            at,
            source: TimeSource::BootKpi,
        });
    } else {
        return None;
    };
    Some(AndroidEvent::VendorProbe {
        at,
        milestone,
        source: ProbeSource::BootKpi,
    })
}

fn is_relevant_logcat_tag(tag: &str) -> bool {
    matches!(
        tag,
        "SystemServiceManager"
            | "SystemServerTiming"
            | "SystemServerTimingAsync"
            | "ActivityManagerTiming"
            | "SystemServer"
            | "ActivityTaskManager"
            | "wm_boot_animation_done"
            | "sf_stop_bootanim"
    ) || tag.starts_with("boot_progress_")
}

fn split_monotonic_logcat_line(line: &str) -> Option<(i128, u32, &str, &str, &str)> {
    let trimmed = line.trim_start();
    if trimmed.is_empty() || trimmed.starts_with("---------") {
        return None;
    }
    let (header, message_raw) = trimmed.split_once(':')?;
    let mut tokens = header.split_whitespace();
    let tag = tokens.next_back()?;
    if !is_relevant_logcat_tag(tag) {
        return None;
    }
    let level = tokens.next_back()?;
    let tid_str = tokens.next_back()?;
    let ts_str = tokens.next()?;
    let _pid = tokens.next()?;
    let raw_ns = parse_signed_decimal_seconds_nanos(ts_str)?;
    let tid: u32 = tid_str.parse().unwrap_or(0);
    Some((raw_ns, tid, level, tag, message_raw.trim()))
}

#[must_use]
pub fn parse_monotonic_logcat_line(line: &str) -> Option<AndroidEvent> {
    let (raw_ns, tid, level, tag, message) = split_monotonic_logcat_line(line)?;
    if is_aosp_boot_event_tag(tag) {
        return parse_aosp_event_uptime_tag(tag, message);
    }
    let at = duration_from_signed_nanos(raw_ns)?;
    if at > Duration::from_millis(AOSP_UPTIME_MAX_MS) {
        return None;
    }
    parse_logcat_payload(at, tid, level, tag, message)
}

const MILLIS_PER_DAY: u64 = 86_400_000;
const WALLCLOCK_MAX_DELTA_MS: u64 = 60_000;
const WALLCLOCK_REANCHOR_DRIFT_MS: u64 = 2_000;
const WALLCLOCK_MAX_BACKWARD_JITTER_MS: u64 = 2_000;
const AOSP_UPTIME_MAX_MS: u64 = 300_000;
const MONOTONIC_REANCHOR_DRIFT_NS: u128 = 2_000_000_000;
const MONOTONIC_TIGHTEN_DRIFT_NS: u128 = 20_000_000;
const MONOTONIC_BACKWARD_RECALIBRATE_NS: i128 = 2_000_000_000;
const MAX_STALE_NEGATIVE_REJECTS: u8 = 8;
const LIVE_FUTURE_DRIFT_NS: i128 = 5_000_000_000;
const AOSP_UPTIME_MAX_NS: u128 = 300_000_000_000;
const EPOCH_JUMP_MIN_NS: i128 = 365_i128 * 86_400 * 1_000_000_000;

/// Tracks and rebases `logcat -v monotonic` header timestamps when `CLOCK_REALTIME`
/// jumps mid-boot after `logcat` initialized `liblog`'s `convertMonotonic` table
/// (common on Qualcomm platforms where `time_daemon` steps wall time from 1970 RTC).
#[derive(Clone, Debug, Default)]
pub struct MonotonicLogcatRebaser {
    offset_ns: i128,
    offset_source: OffsetSource,
    last_aosp_anchor_uptime: Option<Duration>,
    seen_unshifted_live: bool,
    high_water_ns: Option<i128>,
    stale_negative_rejects: u8,
}

/// How the current rebase offset was obtained.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum OffsetSource {
    /// No rebase applied yet (offset is zero).
    #[default]
    None,
    /// Estimated from the live reader clock (includes pipe / scheduling latency).
    LiveClockApprox,
    /// Pinned by an exact AOSP `boot_progress_*` uptime payload.
    AospAnchorExact,
}

impl MonotonicLogcatRebaser {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn parse_live_line(&mut self, line: &str, now: Duration) -> Option<AndroidEvent> {
        self.parse_live_line_with(line, || now)
    }

    #[must_use]
    pub fn parse_live_line_with(
        &mut self,
        line: &str,
        now_fn: impl FnOnce() -> Duration,
    ) -> Option<AndroidEvent> {
        let (raw_ns, tid, level, tag, message) = split_monotonic_logcat_line(line)?;
        if is_aosp_boot_event_tag(tag) {
            let exact_uptime = parse_aosp_uptime_payload(message)?;
            if self
                .last_aosp_anchor_uptime
                .is_none_or(|prev| exact_uptime >= prev)
            {
                self.last_aosp_anchor_uptime = Some(exact_uptime);
                self.apply_aosp_anchor(raw_ns, exact_uptime);
            }
            return map_aosp_boot_event_tag(tag, exact_uptime);
        }

        let now = now_fn();
        let now_ns = i128::try_from(now.as_nanos()).ok()?;
        let max_live_ns = now_ns.checked_add(LIVE_FUTURE_DRIFT_NS)?;
        let candidate_ns = raw_ns.checked_sub(self.offset_ns);
        let candidate_in_range = candidate_ns.filter(|cand| (0..=max_live_ns).contains(cand));
        let accepted_candidate = candidate_in_range.filter(|cand| !self.is_backward_jump(*cand));

        let effective_ns = if let Some(cand) = accepted_candidate {
            if self.offset_ns == 0 {
                self.seen_unshifted_live = true;
            }
            self.stale_negative_rejects = 0;
            self.note_live_high_water(cand);
            cand
        } else if self.offset_ns != 0
            && candidate_in_range.is_none()
            && (0..=max_live_ns).contains(&raw_ns)
        {
            // Stale pre-jump line that still carries a plain small monotonic stamp.
            raw_ns
        } else if self.is_isolated_stale_negative(raw_ns) {
            self.stale_negative_rejects += 1;
            return None;
        } else {
            self.stale_negative_rejects = 0;
            self.offset_ns = raw_ns.checked_sub(now_ns)?;
            self.offset_source = OffsetSource::LiveClockApprox;
            self.high_water_ns = Some(self.high_water_ns.map_or(now_ns, |hw| hw.max(now_ns)));
            now_ns
        };
        let at = duration_from_signed_nanos(effective_ns)?;
        parse_logcat_payload(at, tid, level, tag, message)
    }

    fn apply_aosp_anchor(&mut self, raw_ns: i128, exact_uptime: Duration) {
        let Ok(exact_ns) = i128::try_from(exact_uptime.as_nanos()) else {
            return;
        };
        let Some(candidate_ns) = raw_ns.checked_sub(self.offset_ns) else {
            return;
        };
        // An offset estimated from the live reader clock carries read latency, so the
        // first exact anchor tightens it aggressively; otherwise only re-anchor on a
        // large drift to avoid jitter.
        let threshold = if self.offset_source == OffsetSource::LiveClockApprox {
            MONOTONIC_TIGHTEN_DRIFT_NS
        } else {
            MONOTONIC_REANCHOR_DRIFT_NS
        };
        if candidate_ns.abs_diff(exact_ns) > threshold
            && let Some(new_offset) = raw_ns.checked_sub(exact_ns)
        {
            self.offset_ns = new_offset;
            self.offset_source = OffsetSource::AospAnchorExact;
            self.high_water_ns = Some(exact_ns);
        } else if self.offset_source == OffsetSource::LiveClockApprox {
            self.offset_source = OffsetSource::AospAnchorExact;
        }
    }

    fn note_live_high_water(&mut self, effective_ns: i128) {
        self.high_water_ns = Some(
            self.high_water_ns
                .map_or(effective_ns, |hw| hw.max(effective_ns)),
        );
    }

    fn is_backward_jump(&self, candidate_ns: i128) -> bool {
        self.high_water_ns.is_some_and(|hw| {
            hw.checked_sub(candidate_ns)
                .is_some_and(|behind| behind > MONOTONIC_BACKWARD_RECALIBRATE_NS)
        })
    }

    fn is_isolated_stale_negative(&self, raw_ns: i128) -> bool {
        self.seen_unshifted_live
            && self.offset_ns == 0
            && raw_ns < -EPOCH_JUMP_MIN_NS
            && self.stale_negative_rejects < MAX_STALE_NEGATIVE_REJECTS
    }
}

fn nearest_monotonic_anchor(anchors: &[(i128, i128)], raw_ns: i128) -> Option<(i128, i128)> {
    let mut best: Option<(u128, i128, i128)> = None;
    for &(anchor_raw_ns, anchor_mono_ns) in anchors {
        let dist = raw_ns.abs_diff(anchor_raw_ns);
        if dist > AOSP_UPTIME_MAX_NS {
            continue;
        }
        if best.is_none_or(|(best_dist, _, _)| dist <= best_dist) {
            best = Some((dist, anchor_raw_ns, anchor_mono_ns));
        }
    }
    best.map(|(_, anchor_raw_ns, anchor_mono_ns)| (anchor_raw_ns, anchor_mono_ns))
}

#[must_use]
pub fn parse_monotonic_logcat_lines(
    text: &str,
    system_server_anchor: Duration,
    max_window: Duration,
) -> Vec<AndroidEvent> {
    let max_allowed = max_window.min(Duration::from_millis(AOSP_UPTIME_MAX_MS));
    let Ok(max_allowed_ns) = i128::try_from(max_allowed.as_nanos()) else {
        return Vec::new();
    };
    let Ok(anchor_fallback_ns) = i128::try_from(system_server_anchor.as_nanos()) else {
        return Vec::new();
    };

    let mut anchors: Vec<(i128, i128)> = Vec::new();
    for line in text.lines() {
        if let Some((raw_ns, _tid, _level, tag, message)) = split_monotonic_logcat_line(line)
            && is_aosp_boot_event_tag(tag)
            && let Some(exact_uptime) = parse_aosp_uptime_payload(message)
            && let Ok(exact_ns) = i128::try_from(exact_uptime.as_nanos())
        {
            anchors.push((raw_ns, exact_ns));
        }
    }
    // Direction of the clock shift (sign of raw - exact uptime) for every shifted AOSP
    // anchor, so a lone pre-jump negative anchor cannot suppress fallback rebasing of
    // post-jump positive epoch-shifted framework lines (and vice versa).
    let mut has_shifted_negative_anchor = false;
    let mut has_shifted_positive_anchor = false;
    for &(raw_ns, exact_ns) in &anchors {
        if raw_ns.abs_diff(exact_ns) > MONOTONIC_REANCHOR_DRIFT_NS {
            if raw_ns < exact_ns {
                has_shifted_negative_anchor = true;
            } else {
                has_shifted_positive_anchor = true;
            }
        }
    }

    let mut seen_unshifted_framework = false;
    let mut fallback_offset_ns: Option<i128> = None;
    let mut events = Vec::new();

    for line in text.lines() {
        let Some((raw_ns, tid, level, tag, message)) = split_monotonic_logcat_line(line) else {
            continue;
        };
        if is_aosp_boot_event_tag(tag) {
            if let Some(exact_uptime) = parse_aosp_uptime_payload(message)
                && exact_uptime <= max_allowed
                && let Some(ev) = map_aosp_boot_event_tag(tag, exact_uptime)
            {
                events.push(ev);
            }
            continue;
        }

        let shifted_same_direction = if raw_ns < 0 {
            has_shifted_negative_anchor
        } else {
            has_shifted_positive_anchor
        };
        let effective_ns = if let Some((anchor_raw_ns, anchor_mono_ns)) =
            nearest_monotonic_anchor(&anchors, raw_ns)
        {
            if anchor_raw_ns.abs_diff(anchor_mono_ns) <= MONOTONIC_REANCHOR_DRIFT_NS {
                seen_unshifted_framework = true;
                raw_ns
            } else {
                let Some(offset_ns) = anchor_raw_ns.checked_sub(anchor_mono_ns) else {
                    continue;
                };
                let Some(rebased) = raw_ns.checked_sub(offset_ns) else {
                    continue;
                };
                rebased
            }
        } else if raw_ns >= 0 && raw_ns <= max_allowed_ns {
            seen_unshifted_framework = true;
            raw_ns
        } else if !shifted_same_direction && !seen_unshifted_framework {
            let offset = if let Some(existing) = fallback_offset_ns {
                existing
            } else if !(0..EPOCH_JUMP_MIN_NS).contains(&raw_ns)
                && (tag == "SystemServerTiming" || tag == "SystemServiceManager")
            {
                let Some(new_offset) = raw_ns.checked_sub(anchor_fallback_ns) else {
                    continue;
                };
                fallback_offset_ns = Some(new_offset);
                new_offset
            } else {
                continue;
            };
            let Some(rebased) = raw_ns.checked_sub(offset) else {
                continue;
            };
            rebased
        } else {
            continue;
        };

        if effective_ns < 0 || effective_ns > max_allowed_ns {
            continue;
        }
        let Some(at) = duration_from_signed_nanos(effective_ns) else {
            continue;
        };
        if let Some(ev) = parse_logcat_payload(at, tid, level, tag, message) {
            events.push(ev);
        }
    }
    events
}

fn wallclock_delta_ms(base_wall: u64, wall_ms: u64) -> Option<u64> {
    if let Some(delta) = wall_ms.checked_sub(base_wall) {
        return (delta <= WALLCLOCK_MAX_DELTA_MS).then_some(delta);
    }
    let wrapped = MILLIS_PER_DAY
        .checked_sub(base_wall)?
        .checked_add(wall_ms)?;
    (wrapped <= WALLCLOCK_MAX_DELTA_MS).then_some(wrapped)
}

fn wallclock_step_ms(base_wall: u64, wall_ms: u64) -> Option<u64> {
    if let Some(forward) = wallclock_delta_ms(base_wall, wall_ms) {
        return Some(forward);
    }
    let backward = if let Some(diff) = base_wall.checked_sub(wall_ms) {
        diff
    } else {
        MILLIS_PER_DAY
            .checked_sub(wall_ms)?
            .checked_add(base_wall)?
    };
    (backward <= WALLCLOCK_MAX_BACKWARD_JITTER_MS).then_some(0)
}

fn is_aosp_boot_event_tag(tag: &str) -> bool {
    tag.starts_with("boot_progress_")
        || tag == "wm_boot_animation_done"
        || tag == "sf_stop_bootanim"
}

fn should_reanchor_wallclock(
    tag: &str,
    exact_at: Duration,
    wall_ms: u64,
    anchor_mono: Duration,
    anchor_wall_ms: Option<u64>,
) -> bool {
    let Some(base_wall) = anchor_wall_ms else {
        return true;
    };
    if tag == "boot_progress_system_run" {
        return true;
    }
    let Some(mono_delta) = exact_at.checked_sub(anchor_mono) else {
        return false;
    };
    let Some(wall_delta) = wallclock_delta_ms(base_wall, wall_ms) else {
        return true;
    };
    let mono_delta_ms = u64::try_from(mono_delta.as_millis()).unwrap_or(u64::MAX);
    wall_delta.abs_diff(mono_delta_ms) > WALLCLOCK_REANCHOR_DRIFT_MS
}

#[must_use]
pub fn parse_wallclock_logcat_lines(
    text: &str,
    system_server_anchor: Duration,
) -> Vec<AndroidEvent> {
    let mut cursor_mono = system_server_anchor;
    let mut cursor_wall_ms: Option<u64> = None;
    let max_uptime = Duration::from_millis(AOSP_UPTIME_MAX_MS);
    let mut events = Vec::new();
    for line in text.lines() {
        let Some((wall_ms, tid, level, tag, message)) = split_threadtime_logcat_line(line) else {
            continue;
        };

        if is_aosp_boot_event_tag(tag) {
            if let Some(uptime_event) = parse_aosp_event_uptime_tag(tag, message)
                && let Some(exact_at) = uptime_event.timestamp()
            {
                if should_reanchor_wallclock(tag, exact_at, wall_ms, cursor_mono, cursor_wall_ms)
                    || exact_at >= cursor_mono
                {
                    cursor_mono = exact_at;
                    cursor_wall_ms = Some(wall_ms);
                }
                events.push(uptime_event);
            }
            continue;
        }

        let initialized_here = cursor_wall_ms.is_none()
            && (tag == "SystemServerTiming" || tag == "SystemServiceManager");
        let base_wall = if let Some(prev_wall) = cursor_wall_ms {
            prev_wall
        } else if initialized_here {
            wall_ms
        } else {
            continue;
        };
        let Some(delta_ms) = wallclock_step_ms(base_wall, wall_ms) else {
            continue;
        };
        let Some(at) = cursor_mono.checked_add(Duration::from_millis(delta_ms)) else {
            continue;
        };
        if at > max_uptime {
            continue;
        }
        if let Some(event) = parse_logcat_payload(at, tid, level, tag, message) {
            if initialized_here || delta_ms > 0 {
                cursor_wall_ms = Some(wall_ms);
                cursor_mono = at;
            }
            events.push(event);
        }
    }
    events
}

fn split_threadtime_logcat_line(line: &str) -> Option<(u64, u32, &str, &str, &str)> {
    let trimmed = line.trim_start();
    let (date_tok, after_date) = trimmed.split_once(char::is_whitespace)?;
    if !date_tok.contains('-') {
        return None;
    }
    let after_date = after_date.trim_start();
    let (time_str, after_time) = after_date.split_once(char::is_whitespace)?;
    let (meta_before_colon, message_raw) = after_time.split_once(':')?;
    let mut meta_tokens = meta_before_colon.split_whitespace();
    let tag = meta_tokens.next_back()?;
    if !is_relevant_logcat_tag(tag) {
        return None;
    }
    let level = meta_tokens.next_back()?;
    let tid_str = meta_tokens.next_back()?;
    let _pid = meta_tokens.next()?;
    let wall_ms = parse_hms_millis(time_str)?;
    let tid: u32 = tid_str.parse().unwrap_or(0);
    Some((wall_ms, tid, level, tag, message_raw.trim()))
}

fn parse_fractional_millis(frac: &str) -> Option<u64> {
    parse_scaled_fraction(frac, 3, 100)
}

fn parse_hms_millis(hms: &str) -> Option<u64> {
    let (hms_part, frac_part) = hms.split_once('.')?;
    let mut clock = hms_part.split(':');
    let hours: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    let minutes: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    let seconds: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    if clock.next().is_some() || hours >= 24 || minutes >= 60 || seconds >= 60 {
        return None;
    }
    let millis = parse_fractional_millis(frac_part)?;
    let total_secs = hours
        .checked_mul(3600)?
        .checked_add(minutes.checked_mul(60)?)?
        .checked_add(seconds)?;
    total_secs.checked_mul(1000)?.checked_add(millis)
}

fn parse_aosp_uptime_payload(message: &str) -> Option<Duration> {
    let exact_ms = message
        .trim()
        .trim_start_matches('[')
        .split([',', ']', ' '])
        .next()?
        .parse::<u64>()
        .ok()?;
    if exact_ms == 0 || exact_ms > AOSP_UPTIME_MAX_MS {
        return None;
    }
    Some(Duration::from_millis(exact_ms))
}

fn parse_aosp_event_uptime_tag(tag: &str, message: &str) -> Option<AndroidEvent> {
    let at = parse_aosp_uptime_payload(message)?;
    map_aosp_boot_event_tag(tag, at)
}

fn map_aosp_boot_event_tag(tag: &str, at: Duration) -> Option<AndroidEvent> {
    let milestone = match tag {
        "boot_progress_preload_start" => VendorMilestone::ZygotePreloadStart,
        "boot_progress_preload_end" => VendorMilestone::ZygotePreloadEnd,
        "boot_progress_system_run" => VendorMilestone::SystemServerStart,
        "boot_progress_pms_start" => VendorMilestone::PmsStart,
        "boot_progress_pms_system_scan_start" => VendorMilestone::PmsSystemScanStart,
        "boot_progress_pms_data_scan_start" => VendorMilestone::PmsDataScanStart,
        "boot_progress_pms_scan_end" | "boot_progress_pms_ready" => VendorMilestone::PmsScanEnd,
        "boot_progress_ams_ready" => VendorMilestone::AmsReady,
        "boot_progress_enable_screen" => VendorMilestone::EnableScreen,
        "wm_boot_animation_done" | "sf_stop_bootanim" => {
            return Some(AndroidEvent::BootCompleted {
                at,
                source: TimeSource::EventLog,
            });
        }
        _ => return None,
    };
    Some(AndroidEvent::VendorProbe {
        at,
        milestone,
        source: ProbeSource::EventLog,
    })
}

fn parse_logcat_payload(
    at: Duration,
    tid: u32,
    level: &str,
    tag: &str,
    message: &str,
) -> Option<AndroidEvent> {
    if tag == "SystemServiceManager" {
        if let Some(rest) = message.strip_prefix("Starting phase ") {
            let phase_token = rest.split_whitespace().next()?;
            let phase: u32 = phase_token.parse().inspect_err(|_| ()).ok()?;
            return Some(AndroidEvent::BootPhase { at, phase });
        }
        if let Some(class_name) = message.strip_prefix("Starting ") {
            return Some(AndroidEvent::SystemServiceStarting {
                at,
                class_name: class_name.trim().to_owned(),
                tid,
            });
        }
        if let Some(rest) = message.strip_prefix("Failure starting ") {
            return Some(AndroidEvent::SystemFailure {
                at,
                unit: rest.trim().to_owned(),
                reason: "SystemServiceManager reported startup failure".to_owned(),
                log_line: message.to_owned(),
            });
        }
    }
    if tag == "SystemServerTiming"
        || tag == "SystemServerTimingAsync"
        || tag == "ActivityManagerTiming"
    {
        if let Some((step_name, ms_part)) = message.split_once(" took to complete: ")
            && let Some(ms_str) = ms_part.strip_suffix("ms")
            && let Some(ms) = ms_str.trim().parse::<u64>().inspect_err(|_| ()).ok()
        {
            return Some(AndroidEvent::SystemTimingComplete {
                at,
                tag: step_name.trim().to_owned(),
                took: Duration::from_millis(ms),
                tid,
            });
        }
        if let Some(class_name) = message.strip_prefix("starting ") {
            return Some(AndroidEvent::SystemServiceStarting {
                at,
                class_name: class_name.trim().to_owned(),
                tid,
            });
        }
        if tag == "SystemServerTiming"
            && !message.is_empty()
            && !matches!(level, "W" | "E" | "F")
            && !message.contains(" took to complete:")
            && !message.starts_with("getUserSwitchability")
            && !message.starts_with("TM.")
            && !message.starts_with("hasUserRestriction")
            && !message.starts_with("getInt-")
            && !message.starts_with("isUserUnlocked")
        {
            return Some(AndroidEvent::SystemTimingBegin {
                at,
                tag: message.to_owned(),
                tid,
            });
        }
    }
    if tag == "SystemServer" && (level == "E" || level == "F") && message.contains("Failure") {
        return Some(AndroidEvent::SystemFailure {
            at,
            unit: "system_server.service".to_owned(),
            reason: message.to_owned(),
            log_line: message.to_owned(),
        });
    }
    if tag == "ActivityTaskManager" && message.contains("enableScreenAfterBoot") {
        return Some(AndroidEvent::BootCompleted {
            at,
            source: TimeSource::Logcat,
        });
    }
    None
}

#[must_use]
pub fn parse_boottime_properties(props_text: &str, max_boot_window: Duration) -> Vec<AndroidEvent> {
    props_text
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            let (key_part, val_part) = trimmed.split_once("]: [")?;
            let key = key_part.strip_prefix('[')?;
            let val = val_part.strip_suffix(']')?;
            let service = key.strip_prefix("ro.boottime.")?;
            if service == "init" || service.starts_with("init.") {
                return None;
            }
            let nanos: u64 = val.parse().inspect_err(|_| ()).ok()?;
            let started_at = Duration::from_nanos(nanos);
            (started_at <= max_boot_window).then(|| AndroidEvent::BoottimeProperty {
                service: service.to_owned(),
                started_at,
            })
        })
        .collect()
}

const SYSTEM_BUILD_PROP_PATHS: &[&str] = &["/system/build.prop", "/system/etc/build.prop"];

// Ordered from most hardware-specific to generic shared system image,
// matching Android init's RO_PRODUCT_PROPS_DEFAULT_SOURCE_ORDER so ODM/vendor
// identifiers win over shared GSI/MiSSI/QSSI/MSSI placeholders on /system.
const PARTITION_BUILD_PROP_PATHS: &[&str] = &[
    "/odm/etc/build.prop",
    "/odm/build.prop",
    "/my_manifest/build.prop",
    "/my_product/build.prop",
    "/vendor/etc/build.prop",
    "/vendor/build.prop",
    "/mi_ext/etc/build.prop",
    "/product/etc/build.prop",
    "/system_ext/etc/build.prop",
    "/system/build.prop",
    "/system/etc/build.prop",
];

#[must_use]
pub fn decode_utf8_lines(bytes: &[u8]) -> String {
    if let Ok(valid) = from_utf8(bytes) {
        return valid.to_owned();
    }
    let mut out = String::with_capacity(bytes.len());
    for raw_line in bytes.split(|&b| b == b'\n') {
        if let Ok(valid_line) = from_utf8(raw_line) {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(valid_line);
        }
    }
    out
}

#[must_use]
pub fn format_build_prop_as_getprop(build_prop_text: &str) -> String {
    let mut out = String::new();
    for line in build_prop_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((raw_key, raw_val)) = trimmed.split_once('=') else {
            continue;
        };
        let key = raw_key.trim();
        let val = raw_val.trim();
        if key.is_empty() || val.is_empty() {
            continue;
        }
        let _ = writeln!(out, "[{key}]: [{val}]");
    }
    out
}

#[must_use]
pub fn read_system_build_prop_sdk() -> Option<String> {
    let mut fallback_build_sdk = None;
    for path in SYSTEM_BUILD_PROP_PATHS {
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        let content = decode_utf8_lines(&bytes);
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let Some((k, v)) = trimmed.split_once('=') else {
                continue;
            };
            let key = k.trim();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            if key == "ro.system.build.version.sdk" {
                return Some(val.to_owned());
            }
            if key == "ro.build.version.sdk" && fallback_build_sdk.is_none() {
                fallback_build_sdk = Some(val.to_owned());
            }
        }
    }
    fallback_build_sdk
}

const PLACEHOLDER_EXACT: [&str; 11] = [
    "", "android", "unknown", "generic", "mainline", "missi", "qssi", "mssi", "essi", "ssi", "gsi",
];

const PLACEHOLDER_PREFIXES: [&str; 6] = ["missi_", "qssi_", "mssi_", "essi_", "gsi_", "aosp_"];

fn starts_with_ignore_ascii_case(haystack: &str, prefix: &str) -> bool {
    haystack
        .as_bytes()
        .get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix.as_bytes()))
}

fn is_placeholder_identifier(val: &str) -> bool {
    let trimmed = val.trim();
    PLACEHOLDER_EXACT
        .iter()
        .any(|&exact| trimmed.eq_ignore_ascii_case(exact))
        || PLACEHOLDER_PREFIXES
            .iter()
            .any(|&prefix| starts_with_ignore_ascii_case(trimmed, prefix))
}

#[must_use]
pub fn is_masked_or_incomplete_getprop(props_text: &str) -> bool {
    if props_text.trim().is_empty() {
        return true;
    }
    let mut sdk = None;
    let mut model = None;
    let mut market = None;
    for line in props_text.lines() {
        let Some((k, v)) = line.trim().split_once("]: [") else {
            continue;
        };
        let key = k.strip_prefix('[').unwrap_or(k);
        let val = v.strip_suffix(']').unwrap_or(v).trim();
        if val.is_empty() {
            continue;
        }
        match key {
            "ro.build.version.sdk" => sdk = val.parse::<u32>().ok(),
            "ro.product.model" if !is_placeholder_identifier(val) => model = Some(val),
            "ro.product.marketname" if !is_placeholder_identifier(val) => market = Some(val),
            _ => {}
        }
    }
    sdk.is_none_or(|n| n < 29) || (model.is_none() && market.is_none())
}

#[must_use]
pub fn merge_unmasked_build_props(props_text: &str, build_prop_dump: &str) -> String {
    if build_prop_dump.trim().is_empty() {
        return props_text.to_owned();
    }
    let mut merged = String::with_capacity(build_prop_dump.len() + props_text.len() + 2);
    merged.push_str(build_prop_dump);
    if !merged.ends_with('\n') {
        merged.push('\n');
    }
    for line in props_text.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once("]: [") {
            let key = k.strip_prefix('[').unwrap_or(k);
            let val = v.strip_suffix(']').unwrap_or(v).trim();
            // Skip HyperOS privacy-masking / shared-image placeholder properties
            // so real partition build.prop values placed earlier stay authoritative.
            if (key == "ro.build.version.sdk" && val == "21")
                || (key == "ro.build.version.release" && val == "6.0.1")
                || ((key == "ro.product.model"
                    || key == "ro.product.marketname"
                    || key == "ro.product.device")
                    && is_placeholder_identifier(val))
            {
                continue;
            }
        }
        merged.push_str(line);
        merged.push('\n');
    }
    merged
}

#[must_use]
pub fn supplement_props_from_partitions(props_text: &str) -> String {
    if !is_masked_or_incomplete_getprop(props_text) {
        return props_text.to_owned();
    }
    let mut dump = String::new();
    for path in PARTITION_BUILD_PROP_PATHS {
        if let Ok(bytes) = fs::read(path) {
            let content = decode_utf8_lines(&bytes);
            dump.push_str(&format_build_prop_as_getprop(&content));
        }
    }
    merge_unmasked_build_props(props_text, &dump)
}

#[derive(Default)]
struct ParsedOriginProps {
    model: Option<String>,
    device: Option<String>,
    market_name: Option<String>,
    brand: Option<String>,
    display_id: Option<String>,
    android_release: Option<String>,
    hyperos_name: Option<String>,
    miui_name: Option<String>,
    vivo_os_display: Option<String>,
    oneui_ver: Option<String>,
    magic_ver: Option<String>,
    lineage_ver: Option<String>,
    oplus_rom: Option<String>,
}

fn apply_product_origin_prop(out: &mut ParsedOriginProps, key: &str, value: &str) {
    if is_placeholder_identifier(value) {
        return;
    }
    match key {
        "ro.product.model"
        | "ro.product.odm.model"
        | "ro.product.my_manifest.model"
        | "ro.product.vendor.model"
        | "ro.product.product.model"
        | "ro.product.system_ext.model"
        | "ro.product.system.model"
            if out.model.is_none() =>
        {
            out.model = Some(value.to_owned());
        }
        "ro.product.device"
        | "ro.product.odm.device"
        | "ro.product.my_manifest.device"
        | "ro.product.vendor.device"
        | "ro.product.product.device"
        | "ro.product.system_ext.device"
        | "ro.product.system.device"
        | "ro.build.product"
            if out.device.is_none() =>
        {
            out.device = Some(value.to_owned());
        }
        "ro.product.marketname"
        | "ro.product.odm.marketname"
        | "ro.product.my_manifest.marketname"
        | "ro.product.vendor.marketname"
        | "ro.product.product.marketname"
        | "ro.product.system_ext.marketname"
        | "ro.product.system.marketname"
        | "ro.vendor.oplus.market.name"
        | "ro.config.marketing_name"
        | "ro.vivo.market.name"
            if out.market_name.is_none() =>
        {
            out.market_name = Some(value.to_owned());
        }
        "ro.product.brand"
        | "ro.product.odm.brand"
        | "ro.product.my_manifest.brand"
        | "ro.product.vendor.brand"
        | "ro.product.product.brand"
        | "ro.product.system_ext.brand"
        | "ro.product.system.brand"
            if out.brand.is_none() =>
        {
            out.brand = Some(value.to_owned());
        }
        _ => {}
    }
}

fn apply_system_origin_prop(out: &mut ParsedOriginProps, key: &str, value: &str) {
    match key {
        "ro.build.display.id" if out.display_id.is_none() => {
            out.display_id = Some(value.to_owned());
        }
        "ro.system.build.version.release" | "ro.build.version.release"
            if out.android_release.is_none() =>
        {
            out.android_release = Some(value.to_owned());
        }
        "ro.mi.os.version.incremental"
            if value.starts_with("OS")
                && out
                    .hyperos_name
                    .as_deref()
                    .is_none_or(|cur| value.len() > cur.len()) =>
        {
            out.hyperos_name = Some(value.to_owned());
        }
        "ro.mi.os.version.name" | "ro.mi.os.version.incremental" if out.hyperos_name.is_none() => {
            out.hyperos_name = Some(value.to_owned());
        }
        "ro.miui.ui.version.name" if out.miui_name.is_none() => {
            out.miui_name = Some(value.to_owned());
        }
        "ro.vivo.os.build.display.id" if out.vivo_os_display.is_none() => {
            out.vivo_os_display = Some(value.to_owned());
        }
        "ro.build.version.oneui" if out.oneui_ver.is_none() => {
            out.oneui_ver = Some(value.to_owned());
        }
        "ro.magic.version" | "msc.config.magic.version" if out.magic_ver.is_none() => {
            out.magic_ver = Some(value.to_owned());
        }
        "ro.lineage.version" if out.lineage_ver.is_none() => {
            out.lineage_ver = Some(value.to_owned());
        }
        "ro.build.version.oplusrom" if out.oplus_rom.is_none() => {
            out.oplus_rom = Some(value.to_owned());
        }
        _ => {}
    }
}

fn collect_origin_props(props_text: &str) -> ParsedOriginProps {
    let mut out = ParsedOriginProps::default();
    for line in props_text.lines() {
        let Some((k, v)) = line.trim().split_once("]: [") else {
            continue;
        };
        let key = k.strip_prefix('[').unwrap_or(k);
        let value = v.strip_suffix(']').unwrap_or(v).trim();
        if value.is_empty() {
            continue;
        }
        apply_product_origin_prop(&mut out, key, value);
        apply_system_origin_prop(&mut out, key, value);
    }
    out
}

fn format_friendly_host(p: &ParsedOriginProps) -> String {
    if let Some(code) = p.model.as_deref()
        && code == "CPH2653"
    {
        return "OnePlus 13 (CPH2653)".to_owned();
    }
    let is_mi_family = p.brand.as_deref().is_some_and(|b| {
        b.eq_ignore_ascii_case("xiaomi")
            || b.eq_ignore_ascii_case("redmi")
            || b.eq_ignore_ascii_case("poco")
    });
    let distinct_from_market = |cand: &str| {
        p.market_name
            .as_deref()
            .is_none_or(|mk| !mk.eq_ignore_ascii_case(cand))
    };
    let preferred_code = if is_mi_family {
        p.device
            .as_deref()
            .filter(|d| distinct_from_market(d))
            .or_else(|| p.model.as_deref().filter(|m| distinct_from_market(m)))
    } else {
        p.model
            .as_deref()
            .filter(|m| distinct_from_market(m))
            .or_else(|| p.device.as_deref().filter(|d| distinct_from_market(d)))
    };

    match (p.market_name.as_deref(), preferred_code) {
        (Some(market), Some(code)) => format!("{market} ({code})"),
        (Some(market), None) => market.to_owned(),
        (None, Some(code)) => {
            if let Some(brand) = p.brand.as_deref()
                && !code
                    .to_ascii_lowercase()
                    .starts_with(&brand.to_ascii_lowercase())
                && !brand.eq_ignore_ascii_case("android")
            {
                let mut chars = brand.chars();
                let pretty_brand = chars.next().map_or_else(String::new, |first| {
                    format!("{}{}", first.to_ascii_uppercase(), chars.as_str())
                });
                format!("{pretty_brand} {code}")
            } else {
                code.to_owned()
            }
        }
        (None, None) => "Android".to_owned(),
    }
}

fn format_friendly_system(p: &ParsedOriginProps) -> Option<String> {
    if let Some(raw) = p.display_id.as_deref()
        && raw.starts_with("CPH2653_")
    {
        return Some(format!("ColorOS {}", raw.trim_start_matches("CPH2653_")));
    }
    if let Some(hyper) = p.hyperos_name.as_deref() {
        return Some(format!("Xiaomi HyperOS {hyper}"));
    }
    if let Some(miui) = p.miui_name.as_deref() {
        return Some(format!("MIUI {miui}"));
    }
    if let Some(vivo) = p.vivo_os_display.as_deref() {
        return Some(vivo.to_owned());
    }
    if let Some(magic) = p.magic_ver.as_deref() {
        return Some(format!("MagicOS {magic}"));
    }
    if let Some(lineage) = p.lineage_ver.as_deref() {
        return Some(format!("LineageOS {lineage}"));
    }
    if let Some(oplus) = p.oplus_rom.as_deref() {
        let brand_lower = p.brand.as_deref().unwrap_or("").to_ascii_lowercase();
        let skin = if brand_lower == "realme" {
            "RealmeUI"
        } else {
            "ColorOS"
        };
        return Some(format!("{skin} {oplus}"));
    }
    if let Some(oneui) = p.oneui_ver.as_deref() {
        if let Ok(num) = oneui.parse::<u32>() {
            let major = num / 10_000;
            let minor = (num % 10_000) / 100;
            if major > 0 {
                return Some(format!("One UI {major}.{minor}"));
            }
        }
        return Some(format!("One UI {oneui}"));
    }
    match (p.display_id.as_deref(), p.android_release.as_deref()) {
        (Some(disp), _) => Some(disp.to_owned()),
        (None, Some(rel)) => Some(format!("Android {rel}")),
        (None, None) => None,
    }
}

pub(crate) fn system_label(system: &SystemName) -> String {
    match system {
        SystemName::OsRelease { pretty_name } => pretty_name.clone(),
        SystemName::NixOs { version } => format!("NixOS {version}"),
        SystemName::Unknown => "Android".to_owned(),
    }
}

#[must_use]
pub fn extract_boot_origin(props_text: &str, uname_release: &str) -> BootOrigin {
    extract_boot_origin_with_options(props_text, uname_release, &OriginOverrides::default())
}

#[must_use]
pub fn extract_boot_origin_with_options(
    props_text: &str,
    uname_release: &str,
    overrides: &OriginOverrides,
) -> BootOrigin {
    let parsed = collect_origin_props(props_text);
    let host = if overrides.custom_host.trim().is_empty() {
        format_friendly_host(&parsed)
    } else {
        overrides.custom_host.trim().to_owned()
    };

    let system = if overrides.custom_system.trim().is_empty() {
        format_friendly_system(&parsed)
    } else {
        Some(overrides.custom_system.trim().to_owned())
    };

    let trimmed_uname = uname_release.trim();
    let kernel_ver = if overrides.hide_kernel_suffix {
        let mut parts = trimmed_uname.split('-');
        match (parts.next(), parts.next()) {
            (Some(first), Some(second)) => format!("{first}-{second}"),
            (Some(first), None) => first.to_owned(),
            (None, _) => String::new(),
        }
    } else {
        trimmed_uname.to_owned()
    };
    let kernel = if kernel_ver.is_empty() {
        "Linux".to_owned()
    } else {
        format!("Linux {kernel_ver}")
    };

    BootOrigin {
        host,
        system: system.map_or(SystemName::Unknown, |pretty_name| SystemName::OsRelease {
            pretty_name,
        }),
        generation: BootedGeneration::Unknown,
        kernel,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dmesg_and_dev_kmsg_lines() {
        let dmesg = "<6>[    4.527387] KernelSU: hook_manager: escape to root for init executing ksud: 1751";
        assert_eq!(
            parse_kmsg_or_dmesg_line(dmesg),
            Some(AndroidEvent::KsudExec {
                at: Duration::from_micros(4_527_387),
                pid: 1751,
            })
        );

        let kmsg = "14,210,591874410,-;init: Service 'artd' (pid 1741) exited with status 0 oneshot service took 58.152000 seconds in background";
        assert_eq!(
            parse_kmsg_or_dmesg_line(kmsg),
            Some(AndroidEvent::NativeServiceExited {
                at: Duration::from_micros(591_874_410),
                name: "artd".to_owned(),
                pid: 1741,
                status: 0,
                signal: None,
                oneshot: true,
                took: Some(Duration::from_millis(58_152)),
            })
        );

        let sig_line =
            "<11>[   11.250000] init: Service 'surfaceflinger' (pid 1120) received signal 11";
        assert_eq!(
            parse_kmsg_or_dmesg_line(sig_line),
            Some(AndroidEvent::NativeServiceExited {
                at: Duration::from_millis(11_250),
                name: "surfaceflinger".to_owned(),
                pid: 1120,
                status: 139,
                signal: Some(11),
                oneshot: false,
                took: None,
            })
        );

        let sig_oneshot = "14,211,12300000,-;init: Service 'vold' (pid 890) received signal 6 oneshot service took 0.420000 seconds in background";
        assert_eq!(
            parse_kmsg_or_dmesg_line(sig_oneshot),
            Some(AndroidEvent::NativeServiceExited {
                at: Duration::from_millis(12_300),
                name: "vold".to_owned(),
                pid: 890,
                status: 134,
                signal: Some(6),
                oneshot: true,
                took: Some(Duration::from_millis(420)),
            })
        );

        let dmesg_with_semicolon = "<14>[    1.500000] init: processing action (post-fs-data) (/vendor/etc/init/foo;bar.rc:10)";
        assert_eq!(
            parse_kmsg_or_dmesg_line(dmesg_with_semicolon),
            Some(AndroidEvent::InitAction {
                at: Duration::from_millis(1_500),
                action: "post-fs-data".to_owned(),
            })
        );

        let dmesg_no_prio_commas_and_semicolon = "[    0.353057] KernelSU: Initialized with driver version: 35285, build: 1, tag: 999; extra";
        assert_eq!(
            parse_kmsg_or_dmesg_line(dmesg_no_prio_commas_and_semicolon),
            Some(AndroidEvent::KernelSuReady {
                at: Duration::from_micros(353_057),
                version: "35285".to_owned(),
            })
        );

        let multiline_kmsg = "14,210,591874410,-;init: ... started service 'zygote' has pid 1998\n SUBSYSTEM=platform\n DEVICE=+platform:init\n";
        assert_eq!(
            parse_kmsg_or_dmesg_line(multiline_kmsg),
            Some(AndroidEvent::NativeServiceStarted {
                at: Duration::from_micros(591_874_410),
                name: "zygote".to_owned(),
                pid: 1998,
            })
        );
    }

    #[test]
    fn parses_oneplus_phoenix_stages() {
        let line = "     10138.849405 : 3744-system_server   : STAGE_ANDROID_PMS_SCAN_START";
        let parsed = parse_phoenix_line(line).expect("valid phoenix stage");
        assert_eq!(
            parsed,
            AndroidEvent::PhoenixStage {
                at: Duration::from_nanos(10_138_849_405),
                stage: "STAGE_ANDROID_PMS_SCAN_START".to_owned(),
                pid: 3744,
            }
        );

        let binder_line =
            "      2808.373445 : 1246-Binder:vold     : STAGE_NATIVE_FSMGR_CHECKFS_START";
        let parsed_binder = parse_phoenix_line(binder_line).expect("binder comm with colon");
        assert_eq!(
            parsed_binder,
            AndroidEvent::PhoenixStage {
                at: Duration::from_nanos(2_808_373_445),
                stage: "STAGE_NATIVE_FSMGR_CHECKFS_START".to_owned(),
                pid: 1246,
            }
        );
    }

    #[test]
    fn parses_mtk_and_xiaomi_bootprof_stages() {
        let mount = "   2310.500000 : INIT:Mount_START";
        assert_eq!(
            parse_bootprof_line(mount),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_micros(2_310_500),
                milestone: VendorMilestone::MountAllStart,
                source: ProbeSource::Bootprof,
            })
        );

        let pms = "  10420.125000 : Android:PMS_scan_START";
        assert_eq!(
            parse_bootprof_line(pms),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_micros(10_420_125),
                milestone: VendorMilestone::PmsSystemScanStart,
                source: ProbeSource::Bootprof,
            })
        );

        let done = "  18250.000000 : AP_Init:BOOT_COMPLETED";
        assert_eq!(
            parse_bootprof_line(done),
            Some(AndroidEvent::BootCompleted {
                at: Duration::from_millis(18_250),
                source: TimeSource::Bootprof,
            })
        );
    }

    #[test]
    fn parses_aosp_boot_progress_events_in_monotonic_and_threadtime_logcat() {
        let preload = "     6.402  1000  1985  1985 I boot_progress_preload_start: 6402";
        assert_eq!(
            parse_monotonic_logcat_line(preload),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(6402),
                milestone: VendorMilestone::ZygotePreloadStart,
                source: ProbeSource::EventLog,
            })
        );

        let threadtime = "\
01-01 08:00:09.412  1000  3657  3657 I boot_progress_system_run: 9412
01-01 08:00:10.082  1000  3657  3657 I boot_progress_pms_system_scan_start: 10082
01-01 08:00:11.256  1000  3657  3657 I boot_progress_pms_scan_end: 11256
";
        let events = parse_wallclock_logcat_lines(threadtime, Duration::from_secs(9));
        assert_eq!(events.len(), 3);
        assert_eq!(
            events[1],
            AndroidEvent::VendorProbe {
                at: Duration::from_millis(10_082),
                milestone: VendorMilestone::PmsSystemScanStart,
                source: ProbeSource::EventLog,
            }
        );
    }

    #[test]
    fn wallclock_logcat_handles_usec_midnight_rollover_ntp_jump_and_slow_boot() {
        assert_eq!(parse_hms_millis("08:00:09.412"), Some(28_809_412));
        assert_eq!(parse_hms_millis("08:00:09.412500"), Some(28_809_412));
        assert_eq!(parse_hms_millis("08:00:09.5"), Some(28_809_500));
        assert_eq!(parse_hms_millis("08:00:09.05"), Some(28_809_050));
        assert_eq!(parse_hms_millis("08:00:09.412abc"), None);

        let midnight_and_usec = "\
12-31 23:59:55.000123  1000  3657  3657 I boot_progress_system_run: 9000
01-01 00:00:02.500999  1000  3657  3657 I SystemServiceManager: Starting phase 200
";
        let midnight_events =
            parse_wallclock_logcat_lines(midnight_and_usec, Duration::from_secs(8));
        assert_eq!(midnight_events.len(), 2);
        assert_eq!(
            midnight_events[1],
            AndroidEvent::BootPhase {
                at: Duration::from_millis(16_500),
                phase: 200,
            }
        );

        let ntp_jump_and_slow = "\
01-01 08:00:09.412  1000  3657  3657 I boot_progress_system_run: 9412
12-06 15:40:12.256  1000  3657  3657 I boot_progress_pms_scan_end: 11256
12-06 15:40:12.400  1000  3657  3657 I SystemServiceManager: Starting phase 500
12-06 15:42:00.000  1000  3657  3657 I boot_progress_enable_screen: 125000
";
        let jump_events = parse_wallclock_logcat_lines(ntp_jump_and_slow, Duration::from_secs(9));
        assert_eq!(jump_events.len(), 4);
        assert_eq!(
            jump_events[2],
            AndroidEvent::BootPhase {
                at: Duration::from_millis(11_400),
                phase: 500,
            }
        );
        assert_eq!(
            jump_events[3],
            AndroidEvent::VendorProbe {
                at: Duration::from_secs(125),
                milestone: VendorMilestone::EnableScreen,
                source: ProbeSource::EventLog,
            }
        );
    }

    #[test]
    fn wallclock_logcat_rolling_cursor_handles_slow_boot_jitter_and_rejects_bad_aosp_tags() {
        // Without events-buffer anchors: >60s slow boot, small negative cross-buffer jitter,
        // rejected 0ms / >300s AOSP event tags, and total 300s synthetic cap.
        let slow_and_jitter = "\
01-01 08:00:10.000  1000  3000  3000 D SystemServerTiming: StartPackageManagerService
01-01 08:00:50.000  1000  3000  3000 I SystemServiceManager: Starting phase 200
01-01 08:01:30.000  1000  3000  3000 I SystemServiceManager: Starting phase 500
01-01 08:01:29.500  1000  3000  3000 D SystemServerTiming: CrossBufferService
01-01 08:01:30.250  1000  3000  3000 I SystemServiceManager: Starting phase 600
01-01 08:01:31.000  1000  3000  3000 I boot_progress_enable_screen: 0
01-01 08:01:32.000  1000  3000  3000 I boot_progress_enable_screen: 450000
01-01 08:01:33.000  1000  3000  3000 I sf_stop_bootanim: 0
01-01 08:01:34.000  1000  3000  3000 I wm_boot_animation_done: 999999
";
        let events = parse_wallclock_logcat_lines(slow_and_jitter, Duration::from_secs(10));
        assert_eq!(events.len(), 5);
        assert_eq!(events[0].timestamp(), Some(Duration::from_secs(10)));
        assert_eq!(events[1].timestamp(), Some(Duration::from_secs(50)));
        // >60s total elapsed (80s from initial anchor) accepted via rolling cursor.
        assert_eq!(events[2].timestamp(), Some(Duration::from_secs(90)));
        // -500ms cross-buffer jitter clamped to 0ms delta without rewinding cursor.
        assert_eq!(events[3].timestamp(), Some(Duration::from_secs(90)));
        // Next forward line advances cleanly from the 08:01:30.000 high-water mark (+250ms).
        assert_eq!(events[4].timestamp(), Some(Duration::from_millis(90_250)));

        // Synthetic uptime rolling past 300s is bounded by AOSP_UPTIME_MAX_MS.
        let past_cap = "\
01-01 08:00:10.000  1000  3000  3000 I SystemServiceManager: Starting phase 100
01-01 08:01:00.000  1000  3000  3000 I SystemServiceManager: Starting phase 200
01-01 08:01:50.000  1000  3000  3000 I SystemServiceManager: Starting phase 300
01-01 08:02:40.000  1000  3000  3000 I SystemServiceManager: Starting phase 400
01-01 08:03:30.000  1000  3000  3000 I SystemServiceManager: Starting phase 500
01-01 08:04:20.000  1000  3000  3000 I SystemServiceManager: Starting phase 600
01-01 08:05:10.000  1000  3000  3000 I SystemServiceManager: Starting phase 1000
";
        let capped = parse_wallclock_logcat_lines(past_cap, Duration::from_secs(20));
        // 20, 70, 120, 170, 220, 270 accepted; 320s rejected.
        assert_eq!(capped.len(), 6);
        assert_eq!(
            capped.last().and_then(AndroidEvent::timestamp),
            Some(Duration::from_secs(270))
        );
    }

    #[test]
    fn parses_monotonic_logcat_lines() {
        let phase_line = "    10.104  1000  3744  3744 I SystemServiceManager: Starting phase 100";
        assert_eq!(
            parse_monotonic_logcat_line(phase_line),
            Some(AndroidEvent::BootPhase {
                at: Duration::from_millis(10_104),
                phase: 100,
            })
        );

        let timing_line =
            "    10.131  1000  3744  3744 D SystemServerTiming: StartPackageManagerService";
        assert_eq!(
            parse_monotonic_logcat_line(timing_line),
            Some(AndroidEvent::SystemTimingBegin {
                at: Duration::from_millis(10_131),
                tag: "StartPackageManagerService".to_owned(),
                tid: 3744,
            })
        );

        let done_line = "    18.113  1000  3744  4426 V ActivityManagerTiming: TotalBootTime took to complete: 8535ms";
        assert_eq!(
            parse_monotonic_logcat_line(done_line),
            Some(AndroidEvent::SystemTimingComplete {
                at: Duration::from_millis(18_113),
                tag: "TotalBootTime".to_owned(),
                took: Duration::from_millis(8535),
                tid: 4426,
            })
        );

        // Irrelevant tags, empty messages, W/E/F levels, and malformed completion lines are rejected.
        assert_eq!(
            parse_monotonic_logcat_line("    10.200  1000  1234  1234 D SurfaceFlinger: vsync"),
            None
        );
        assert_eq!(
            parse_monotonic_logcat_line("    10.200  1000  3744  3744 D SystemServerTiming:   "),
            None
        );
        assert_eq!(
            parse_monotonic_logcat_line(
                "    10.200  1000  3744  3744 W SystemServerTiming: Unfinished trace"
            ),
            None
        );
        assert_eq!(
            parse_monotonic_logcat_line(
                "    10.200  1000  3744  3744 D SystemServerTiming: Foo took to complete: 1.5s"
            ),
            None
        );
        assert_eq!(
            parse_boot_kpi_line("init_first_stage_start  0.412"),
            Some(AndroidEvent::InitStage {
                at: Duration::from_millis(412),
                stage: "first".to_owned(),
                source: TimeSource::BootKpi,
            })
        );
        assert_eq!(
            parse_phoenix_line(
                "     17927.054169 : 4426-android.display : STAGE_ANDROID_BOOT_COMPLETED"
            ),
            Some(AndroidEvent::BootCompleted {
                at: Duration::from_nanos(17_927_054_169),
                source: TimeSource::Phoenix,
            })
        );
    }

    #[test]
    fn extracts_oneplus_13_and_xiaomi_hyperos_boot_origin() {
        let props =
            "[ro.product.model]: [CPH2653]\n[ro.build.display.id]: [CPH2653_16.0.7.201(EX01)]\n";
        let origin = extract_boot_origin(
            props,
            "6.6.144-android15-8-g93e223c276e7-abogki500782043-4k",
        );
        assert_eq!(origin.host, "OnePlus 13 (CPH2653)");
        assert_eq!(
            origin.system,
            SystemName::OsRelease {
                pretty_name: "ColorOS 16.0.7.201(EX01)".to_owned()
            }
        );
        assert_eq!(origin.kernel, "Linux 6.6.144-android15");

        let mi_props = "[ro.product.brand]: [Xiaomi]\n[ro.product.model]: [2410DPN6CC]\n[ro.product.marketname]: [Xiaomi 15 Pro]\n[ro.mi.os.version.name]: [OS2.0.102.0.VOBCNXM]\n";
        let mi_origin = extract_boot_origin(mi_props, "6.6.50-android15");
        assert_eq!(mi_origin.host, "Xiaomi 15 Pro (2410DPN6CC)");
        assert_eq!(
            mi_origin.system,
            SystemName::OsRelease {
                pretty_name: "Xiaomi HyperOS OS2.0.102.0.VOBCNXM".to_owned()
            }
        );

        let trimmed_origin = extract_boot_origin(mi_props, "  6.6.50-android15\n");
        assert_eq!(trimmed_origin.kernel, "Linux 6.6.50-android15");
        let empty_kernel = extract_boot_origin(mi_props, "   \n");
        assert_eq!(empty_kernel.kernel, "Linux");
    }

    #[test]
    fn recovers_origin_when_hyperos_masks_getprop_and_preserves_valid_utf8_lines() {
        let masked_getprop = "[ro.product.model]: [missi]\n[ro.product.device]: [missi]\n[ro.build.version.release]: [6.0.1]\n[ro.build.version.sdk]: [21]\n";
        assert!(is_masked_or_incomplete_getprop(masked_getprop));

        let raw_build_prop = concat!(
            "# ODM hardware props\n",
            "ro.product.odm.brand=Xiaomi\n",
            "ro.product.odm.device=haotian\n",
            "ro.product.odm.model=2410DPN6CC\n",
            "ro.product.odm.marketname=Xiaomi 15 Pro\n",
            "# MiSSI shared system props\n",
            "ro.product.system.model=missi\n",
            "ro.product.system.device=missi\n",
            "ro.system.build.version.sdk=37\n",
            "ro.system.build.version.release=17\n",
            "ro.mi.os.version.name=OS4.0\n",
            "ro.mi.os.version.incremental=OS4.0.4.0.WOBCNXM\n",
        );
        let converted = format_build_prop_as_getprop(raw_build_prop);
        let merged = merge_unmasked_build_props(masked_getprop, &converted);
        let origin = extract_boot_origin(&merged, "6.6.118-android15");
        assert_eq!(origin.host, "Xiaomi 15 Pro (haotian)");
        assert_eq!(
            origin.system,
            SystemName::OsRelease {
                pretty_name: "Xiaomi HyperOS OS4.0.4.0.WOBCNXM".to_owned()
            }
        );

        let mixed_bytes = b"[ro.good.one]: [ok]\n[ro.bad]: [\xff\xfe]\n[ro.good.two]: [37]";
        assert_eq!(
            decode_utf8_lines(mixed_bytes),
            "[ro.good.one]: [ok]\n[ro.good.two]: [37]"
        );

        // Earlier ODM/vendor build.prop values must not be clobbered by later /system or getprop lines.
        let layered = concat!(
            "[ro.product.odm.model]: [2410DPN6CC]\n",
            "[ro.product.odm.device]: [haotian]\n",
            "[ro.product.odm.brand]: [Xiaomi]\n",
            "[ro.build.display.id]: [ODM_DISPLAY_1.0]\n",
            "[ro.product.model]: [GenericSystemModel]\n",
            "[ro.product.device]: [generic_sys]\n",
            "[ro.product.brand]: [GenericBrand]\n",
            "[ro.build.display.id]: [SYSTEM_DISPLAY_0.1]\n",
        );
        let layered_origin = extract_boot_origin(layered, "6.6.118-android15");
        assert_eq!(layered_origin.host, "Xiaomi haotian");
        assert_eq!(
            layered_origin.system,
            SystemName::OsRelease {
                pretty_name: "ODM_DISPLAY_1.0".to_owned()
            }
        );
    }

    #[test]
    fn monotonic_logcat_rebaser_recovers_from_qualcomm_clock_jump() {
        let mut rebaser = MonotonicLogcatRebaser::new();

        // Pre-jump normal event.
        assert_eq!(
            rebaser.parse_live_line(
                "     5.964  1000  1985  1985 I boot_progress_preload_start: 5964",
                Duration::from_millis(5_970),
            ),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(5964),
                milestone: VendorMilestone::ZygotePreloadStart,
                source: ProbeSource::EventLog,
            })
        );

        // Qualcomm time_daemon jumps CLOCK_REALTIME forward by ~56.85 years after logcat started.
        assert_eq!(
            rebaser.parse_live_line(
                "1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices",
                Duration::from_millis(9_440),
            ),
            Some(AndroidEvent::SystemTimingBegin {
                at: Duration::from_millis(9_440),
                tag: "InitBeforeStartServices".to_owned(),
                tid: 3657,
            })
        );
        // Subsequent lines preserve exact millisecond deltas relative to the rebased offset.
        assert_eq!(
            rebaser.parse_live_line(
                "1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig",
                Duration::from_millis(9_444),
            ),
            Some(AndroidEvent::SystemTimingBegin {
                at: Duration::from_millis(9_444),
                tag: "ReadingSystemConfig".to_owned(),
                tid: 3657,
            })
        );
        assert_eq!(
            rebaser.parse_live_line(
                "1793960237.417  1000  3657  3657 D SystemServerTiming: StartPackageManagerService",
                Duration::from_millis(9_919),
            ),
            Some(AndroidEvent::SystemTimingBegin {
                at: Duration::from_millis(9_919),
                tag: "StartPackageManagerService".to_owned(),
                tid: 3657,
            })
        );
        // AOSP boot_progress_* within 2s of current rebased offset keeps offset steady (zero jitter).
        assert_eq!(
            rebaser.parse_live_line(
                "1793960237.536  1000  3657  3657 I boot_progress_pms_system_scan_start: 10036",
                Duration::from_millis(10_038),
            ),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(10_036),
                milestone: VendorMilestone::PmsSystemScanStart,
                source: ProbeSource::EventLog,
            })
        );
        // A stale out-of-order pre-jump AOSP event must not clobber the active post-jump offset.
        assert_eq!(
            rebaser.parse_live_line(
                "     6.873  1000  1985  1985 I boot_progress_preload_end: 6873",
                Duration::from_millis(10_050),
            ),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(6_873),
                milestone: VendorMilestone::ZygotePreloadEnd,
                source: ProbeSource::EventLog,
            })
        );
        assert_eq!(
            rebaser.parse_live_line(
                "1793960238.975  1000  3657  3657 V SystemServerTiming: StartPackageManagerService took to complete: 1558ms",
                Duration::from_millis(11_477),
            ),
            Some(AndroidEvent::SystemTimingComplete {
                at: Duration::from_millis(11_477),
                tag: "StartPackageManagerService".to_owned(),
                took: Duration::from_millis(1_558),
                tid: 3657,
            })
        );
    }

    #[test]
    fn monotonic_logcat_handles_backward_shift_and_uncalibrated_single_lines() {
        // Stateless single-line parser rejects uncalibrated epoch-scale framework lines,
        // while still extracting exact uptime payloads from AOSP boot_progress_* tags.
        assert_eq!(
            parse_monotonic_logcat_line(
                "1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig"
            ),
            None
        );
        assert_eq!(
            parse_monotonic_logcat_line(
                "-1793960221.536  1000  1985  1985 I boot_progress_preload_start: 5964"
            ),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(5964),
                milestone: VendorMilestone::ZygotePreloadStart,
                source: ProbeSource::EventLog,
            })
        );

        let mut rebaser = MonotonicLogcatRebaser::new();
        // Backward clock jump yielding negative timestamps re-anchors cleanly.
        assert_eq!(
            rebaser.parse_live_line(
                "-3590.250  1000  3657  3657 I SystemServiceManager: Starting phase 500",
                Duration::from_millis(12_500),
            ),
            Some(AndroidEvent::BootPhase {
                at: Duration::from_millis(12_500),
                phase: 500,
            })
        );
        assert_eq!(
            rebaser.parse_live_line(
                "-3589.500  1000  3657  3657 I SystemServiceManager: Starting phase 600",
                Duration::from_millis(13_250),
            ),
            Some(AndroidEvent::BootPhase {
                at: Duration::from_millis(13_250),
                phase: 600,
            })
        );
    }

    #[test]
    fn parse_monotonic_logcat_lines_rebases_batch_dump_and_drops_post_boot_noise() {
        let shifted_dump = "\
-1793960221.536  1000  1985  1985 I boot_progress_preload_start: 5964
1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices
1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig
1793960237.536  1000  3657  3657 I boot_progress_pms_system_scan_start: 10036
1793960242.703  1000  3657  3657 D SystemServerTiming: UpdateWatchdogTimeout
1793967436.938  1000  3657  3657 D SystemServerTiming: LateRuntimeTaskTwoHoursLater
";
        let events = parse_monotonic_logcat_lines(
            shifted_dump,
            Duration::from_millis(9_400),
            Duration::from_secs(90),
        );
        assert_eq!(events.len(), 5);
        assert_eq!(events[0].timestamp(), Some(Duration::from_millis(5_964)));
        assert_eq!(events[1].timestamp(), Some(Duration::from_millis(9_438)));
        assert_eq!(events[2].timestamp(), Some(Duration::from_millis(9_442)));
        assert_eq!(events[3].timestamp(), Some(Duration::from_millis(10_036)));
        assert_eq!(events[4].timestamp(), Some(Duration::from_millis(15_203)));

        // Without AOSP events buffer, epoch-scale framework lines fall back to system_server_anchor
        // while post-boot lines hours later are still excluded by max_window.
        let no_events_dump = "\
1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices
1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig
1793967436.938  1000  3657  3657 D SystemServerTiming: LateRuntimeTaskTwoHoursLater
";
        let fallback_events = parse_monotonic_logcat_lines(
            no_events_dump,
            Duration::from_millis(9_400),
            Duration::from_secs(90),
        );
        assert_eq!(fallback_events.len(), 2);
        assert_eq!(
            fallback_events[0].timestamp(),
            Some(Duration::from_millis(9_400))
        );
        assert_eq!(
            fallback_events[1].timestamp(),
            Some(Duration::from_millis(9_404))
        );

        // Multi-day post-boot runtime logs (3 days uptime, no boot_progress_* anchors)
        // must not be fabricated into Stage 2 boot events.
        let day_three_dump =
            "259200.000  1000  3657  3657 D SystemServerTiming: PostBootRuntimeTask\n";
        assert!(
            parse_monotonic_logcat_lines(
                day_three_dump,
                Duration::from_millis(9_400),
                Duration::from_secs(90),
            )
            .is_empty()
        );
    }

    #[test]
    fn rebaser_tightens_latency_skewed_offset_on_first_exact_aosp_anchor() {
        let mut rebaser = MonotonicLogcatRebaser::new();
        // First post-jump framework line is read 160ms late, so the live-clock offset
        // overestimates the true uptime (9440ms) by 160ms.
        assert_eq!(
            rebaser
                .parse_live_line(
                    "1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices",
                    Duration::from_millis(9_600),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_millis(9_600))
        );
        // Exact anchor says this moment (raw +160ms) is 9600ms uptime: drift is 160ms > 20ms.
        assert_eq!(
            rebaser.parse_live_line(
                "1793960237.098  1000  3657  3657 I boot_progress_pms_start: 9600",
                Duration::from_millis(9_760),
            ),
            Some(AndroidEvent::VendorProbe {
                at: Duration::from_millis(9_600),
                milestone: VendorMilestone::PmsStart,
                source: ProbeSource::EventLog,
            })
        );
        // Subsequent framework lines now use the tightened offset (not read-latency skewed).
        assert_eq!(
            rebaser
                .parse_live_line(
                    "1793960237.198  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig",
                    Duration::from_millis(9_800),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_millis(9_700))
        );
    }

    #[test]
    fn rebaser_rejects_isolated_stale_negative_epoch_line_after_unshifted_lines() {
        let mut rebaser = MonotonicLogcatRebaser::new();
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    10.000  1000  3744  3744 I SystemServiceManager: Starting phase 200",
                    Duration::from_millis(10_010),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_millis(10_000))
        );
        // Stale pre-jump line from another ring buffer must neither be stamped at `now`
        // nor clobber the (zero) offset.
        assert_eq!(
            rebaser.parse_live_line(
                "-1793960221.536  1000  3744  3744 I SystemServiceManager: Starting phase 100",
                Duration::from_millis(10_500),
            ),
            None
        );
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    11.000  1000  3744  3744 I SystemServiceManager: Starting phase 500",
                    Duration::from_millis(11_010),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_secs(11))
        );
    }

    #[test]
    fn rebaser_recalibrates_on_backward_clock_jump_below_live_high_water() {
        let mut rebaser = MonotonicLogcatRebaser::new();
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    20.000  1000  3744  3744 I SystemServiceManager: Starting phase 200",
                    Duration::from_millis(20_010),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_secs(20))
        );
        // Wall clock stepped back ~10s: this plausible-looking small stamp must not rewind
        // Stage 2 timestamps; it is re-anchored to the live clock instead.
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    10.000  1000  3744  3744 I SystemServiceManager: Starting phase 500",
                    Duration::from_secs(21),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_secs(21))
        );
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    10.500  1000  3744  3744 I SystemServiceManager: Starting phase 600",
                    Duration::from_millis(21_500),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_millis(21_500))
        );
        // Small (<= 2s) out-of-order jitter does not trigger recalibration.
        assert_eq!(
            rebaser
                .parse_live_line(
                    "    10.000  1000  3744  3744 D SystemServerTiming: LateStep",
                    Duration::from_millis(21_600),
                )
                .and_then(|ev| ev.timestamp()),
            Some(Duration::from_secs(21))
        );
    }

    #[test]
    fn monotonic_single_line_rejects_out_of_range_aosp_payloads_like_other_parsers() {
        for line in [
            "    10.200  1000  1200  1200 I sf_stop_bootanim: 0",
            "    10.200  1000  3000  3000 I boot_progress_enable_screen: 999999",
            "    10.200  1000  3000  3000 I wm_boot_animation_done: not-a-number",
        ] {
            assert_eq!(parse_monotonic_logcat_line(line), None, "{line}");
        }
    }

    #[test]
    fn batch_rebase_falls_back_for_post_jump_lines_when_only_pre_jump_negative_anchor_exists() {
        let dump = "\
-1793960221.536  1000  1985  1985 I boot_progress_preload_start: 5964
1793960236.938  1000  3657  3657 D SystemServerTiming: InitBeforeStartServices
1793960236.942  1000  3657  3657 D SystemServerTiming: ReadingSystemConfig
";
        let events = parse_monotonic_logcat_lines(
            dump,
            Duration::from_millis(9_400),
            Duration::from_secs(90),
        );
        let stamps: Vec<Option<Duration>> = events.iter().map(AndroidEvent::timestamp).collect();
        assert_eq!(
            stamps,
            vec![
                Some(Duration::from_millis(5_964)),
                Some(Duration::from_millis(9_400)),
                Some(Duration::from_millis(9_404)),
            ]
        );
    }
}
