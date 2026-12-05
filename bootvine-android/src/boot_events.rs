use std::{fmt::Write as _, fs, str::from_utf8, time::Duration};

use bootvine_screen::boot_model::boot_origin::{BootOrigin, OriginDetail};

use crate::android_config::OriginOverrides;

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
            | Self::BootCompleted { at } => Some(*at),
            Self::BoottimeProperty { started_at, .. } => Some(*started_at),
            Self::ModuleDiscovered { .. } => None,
        }
    }
}

fn parse_decimal_seconds(raw: &str) -> Option<Duration> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (secs_part, frac_part) = trimmed.split_once('.').unwrap_or((trimmed, "0"));
    let secs: u64 = secs_part.parse().inspect_err(|_| ()).ok()?;
    let mut nanos_digits = String::with_capacity(9);
    for ch in frac_part.chars().take(9) {
        if !ch.is_ascii_digit() {
            return None;
        }
        nanos_digits.push(ch);
    }
    while nanos_digits.len() < 9 {
        nanos_digits.push('0');
    }
    let nanos: u32 = nanos_digits.parse().inspect_err(|_| ()).ok()?;
    Some(Duration::new(secs, nanos))
}

fn parse_decimal_millis(raw: &str) -> Option<Duration> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (ms_part, frac_part) = trimmed.split_once('.').unwrap_or((trimmed, "0"));
    let millis: u64 = ms_part.parse().inspect_err(|_| ()).ok()?;
    let mut sub_ns_digits = String::with_capacity(6);
    for ch in frac_part.chars().take(6) {
        if !ch.is_ascii_digit() {
            return None;
        }
        sub_ns_digits.push(ch);
    }
    while sub_ns_digits.len() < 6 {
        sub_ns_digits.push('0');
    }
    let sub_nanos: u64 = sub_ns_digits.parse().inspect_err(|_| ()).ok()?;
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
    if let Some(rest) = init_msg.strip_prefix("Service '")
        && let Some((name, after_name)) = rest.split_once("' (pid ")
        && let Some((pid_str, exit_rest)) = after_name.split_once(") exited with status ")
    {
        let pid = pid_str.trim().parse().inspect_err(|_| ()).ok()?;
        let mut tokens = exit_rest.split_whitespace();
        let status: i32 = tokens.next()?.parse().inspect_err(|_| ()).ok()?;
        let oneshot = exit_rest.contains("oneshot");
        let took = exit_rest
            .split_once("took ")
            .and_then(|(_, after_took)| after_took.split_whitespace().next())
            .and_then(parse_decimal_seconds);
        return Some(AndroidEvent::NativeServiceExited {
            at,
            name: name.to_owned(),
            pid,
            status,
            oneshot,
            took,
        });
    }
    None
}

#[must_use]
pub fn has_kernel_timestamp(line: &str) -> bool {
    split_kernel_timestamp(line).is_some()
}

fn split_kernel_timestamp(line: &str) -> Option<(Duration, &str)> {
    let trimmed = line.trim_start();
    if let Some((header, message)) = trimmed.split_once(';') {
        let mut parts = header.split(',');
        let _priority = parts.next()?;
        let _seq = parts.next()?;
        let usec_str = parts.next()?;
        let usec: u64 = usec_str.parse().inspect_err(|_| ()).ok()?;
        return Some((Duration::from_micros(usec), message));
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
    let mut parts = line.splitn(3, ':');
    let ms_str = parts.next()?.trim();
    let proc_str = parts.next()?.trim();
    let stage = parts.next()?.trim();
    if stage.is_empty() {
        return None;
    }
    let at = parse_decimal_millis(ms_str)?;
    let pid_str = proc_str
        .split_once('-')
        .map_or(proc_str, |(pid_part, _)| pid_part.trim());
    let pid = pid_str.parse().unwrap_or(0);
    if stage == "STAGE_ANDROID_BOOT_COMPLETED" {
        return Some(AndroidEvent::BootCompleted { at });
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
        return Some(AndroidEvent::BootCompleted { at });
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
        });
    }
    if label.contains("init_second_stage") {
        return Some(AndroidEvent::InitStage {
            at,
            stage: "second".to_owned(),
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
        return Some(AndroidEvent::BootCompleted { at });
    } else {
        return None;
    };
    Some(AndroidEvent::VendorProbe {
        at,
        milestone,
        source: ProbeSource::BootKpi,
    })
}

#[must_use]
pub fn parse_monotonic_logcat_line(line: &str) -> Option<AndroidEvent> {
    let trimmed = line.trim_start();
    if trimmed.is_empty() || trimmed.starts_with("---------") {
        return None;
    }
    let (header, message_raw) = trimmed.split_once(':')?;
    let tokens: Vec<&str> = header.split_whitespace().collect();
    if tokens.len() < 5 {
        return None;
    }
    let at = parse_decimal_seconds(tokens[0])?;
    let tag = *tokens.last()?;
    let level = tokens[tokens.len().checked_sub(2)?];
    let tid_str = tokens[tokens.len().checked_sub(3)?];
    let tid: u32 = tid_str.parse().unwrap_or(0);
    let message = message_raw.trim();
    parse_logcat_payload(at, tid, level, tag, message)
}

#[must_use]
pub fn parse_wallclock_logcat_lines(
    text: &str,
    mut system_server_anchor: Duration,
) -> Vec<AndroidEvent> {
    let mut anchor_wall_ms: Option<u64> = None;
    let mut events = Vec::new();
    for line in text.lines() {
        let Some((wall_ms, tid, level, tag, message)) = split_threadtime_logcat_line(line) else {
            continue;
        };

        if let Some(uptime_event) = parse_aosp_event_uptime_tag(tag, message) {
            if tag == "boot_progress_system_run"
                && let Some(exact_at) = uptime_event.timestamp()
            {
                system_server_anchor = exact_at;
                anchor_wall_ms = Some(wall_ms);
            }
            if uptime_event
                .timestamp()
                .is_some_and(|ts| ts <= Duration::from_secs(90))
            {
                events.push(uptime_event);
            }
            continue;
        }

        if anchor_wall_ms.is_none()
            && (tag == "SystemServerTiming" || tag == "SystemServiceManager")
        {
            anchor_wall_ms = Some(wall_ms);
        }
        let Some(base_wall) = anchor_wall_ms else {
            continue;
        };
        let Some(delta_ms) = wall_ms.checked_sub(base_wall) else {
            continue;
        };
        if delta_ms > 60_000 {
            continue;
        }
        let Some(at) = system_server_anchor.checked_add(Duration::from_millis(delta_ms)) else {
            continue;
        };
        if let Some(event) = parse_logcat_payload(at, tid, level, tag, message) {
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
    let wall_ms = parse_hms_millis(time_str)?;
    let (meta_before_colon, message_raw) = after_time.split_once(':')?;
    let meta_tokens: Vec<&str> = meta_before_colon.split_whitespace().collect();
    if meta_tokens.len() < 4 {
        return None;
    }
    let tag = *meta_tokens.last()?;
    let level = meta_tokens[meta_tokens.len().checked_sub(2)?];
    let tid_str = meta_tokens[meta_tokens.len().checked_sub(3)?];
    let tid: u32 = tid_str.parse().unwrap_or(0);
    Some((wall_ms, tid, level, tag, message_raw.trim()))
}

fn parse_hms_millis(hms: &str) -> Option<u64> {
    let (hms_part, ms_part) = hms.split_once('.')?;
    let mut clock = hms_part.split(':');
    let hours: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    let minutes: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    let seconds: u64 = clock.next()?.parse().inspect_err(|_| ()).ok()?;
    let millis: u64 = ms_part.parse().inspect_err(|_| ()).ok()?;
    let total_secs = hours
        .checked_mul(3600)?
        .checked_add(minutes.checked_mul(60)?)?
        .checked_add(seconds)?;
    total_secs.checked_mul(1000)?.checked_add(millis)
}

fn parse_uptime_millis_payload(message: &str, fallback_at: Duration) -> Duration {
    let token = message
        .trim()
        .trim_start_matches('[')
        .split([',', ']', ' '])
        .next()
        .unwrap_or("");
    token
        .parse::<u64>()
        .ok()
        .filter(|ms| *ms > 0 && *ms <= 300_000)
        .map_or(fallback_at, Duration::from_millis)
}

fn parse_aosp_event_uptime_tag(tag: &str, message: &str) -> Option<AndroidEvent> {
    let exact_ms = message
        .trim()
        .trim_start_matches('[')
        .split([',', ']', ' '])
        .next()?
        .parse::<u64>()
        .ok()?;
    if exact_ms == 0 || exact_ms > 300_000 {
        return None;
    }
    let at = Duration::from_millis(exact_ms);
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
            return Some(AndroidEvent::BootCompleted { at });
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
    if tag.starts_with("boot_progress_")
        || tag == "wm_boot_animation_done"
        || tag == "sf_stop_bootanim"
    {
        let resolved_at = parse_uptime_millis_payload(message, at);
        if let Some(ev) = map_aosp_boot_event_tag(tag, resolved_at) {
            return Some(ev);
        }
    }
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
        return Some(AndroidEvent::BootCompleted { at });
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

fn is_placeholder_identifier(val: &str) -> bool {
    let lower = val.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "" | "android"
            | "unknown"
            | "generic"
            | "mainline"
            | "missi"
            | "qssi"
            | "mssi"
            | "essi"
            | "ssi"
            | "gsi"
    ) || lower.starts_with("missi_")
        || lower.starts_with("qssi_")
        || lower.starts_with("mssi_")
        || lower.starts_with("essi_")
        || lower.starts_with("gsi_")
        || lower.starts_with("aosp_")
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
        match key {
            "ro.product.model" if !is_placeholder_identifier(value) => {
                out.model = Some(value.to_owned());
            }
            "ro.product.odm.model"
            | "ro.product.my_manifest.model"
            | "ro.product.vendor.model"
            | "ro.product.product.model"
            | "ro.product.system_ext.model"
            | "ro.product.system.model"
                if out.model.is_none() && !is_placeholder_identifier(value) =>
            {
                out.model = Some(value.to_owned());
            }
            "ro.product.device" if !is_placeholder_identifier(value) => {
                out.device = Some(value.to_owned());
            }
            "ro.product.odm.device"
            | "ro.product.my_manifest.device"
            | "ro.product.vendor.device"
            | "ro.product.product.device"
            | "ro.product.system_ext.device"
            | "ro.product.system.device"
            | "ro.build.product"
                if out.device.is_none() && !is_placeholder_identifier(value) =>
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
                if out.market_name.is_none() && !is_placeholder_identifier(value) =>
            {
                out.market_name = Some(value.to_owned());
            }
            "ro.product.brand" if !is_placeholder_identifier(value) => {
                out.brand = Some(value.to_owned());
            }
            "ro.product.odm.brand"
            | "ro.product.my_manifest.brand"
            | "ro.product.vendor.brand"
            | "ro.product.product.brand"
            | "ro.product.system_ext.brand"
            | "ro.product.system.brand"
                if out.brand.is_none() && !is_placeholder_identifier(value) =>
            {
                out.brand = Some(value.to_owned());
            }
            "ro.build.display.id" => out.display_id = Some(value.to_owned()),
            "ro.system.build.version.release" => out.android_release = Some(value.to_owned()),
            "ro.build.version.release" if out.android_release.is_none() => {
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
            "ro.mi.os.version.name" | "ro.mi.os.version.incremental"
                if out.hyperos_name.is_none() =>
            {
                out.hyperos_name = Some(value.to_owned());
            }
            "ro.miui.ui.version.name" => out.miui_name = Some(value.to_owned()),
            "ro.vivo.os.build.display.id" => out.vivo_os_display = Some(value.to_owned()),
            "ro.build.version.oneui" => out.oneui_ver = Some(value.to_owned()),
            "ro.magic.version" | "msc.config.magic.version" if out.magic_ver.is_none() => {
                out.magic_ver = Some(value.to_owned());
            }
            "ro.lineage.version" => out.lineage_ver = Some(value.to_owned()),
            "ro.build.version.oplusrom" => out.oplus_rom = Some(value.to_owned()),
            _ => {}
        }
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

    let kernel_ver = if overrides.hide_kernel_suffix {
        uname_release
            .split('-')
            .take(2)
            .collect::<Vec<_>>()
            .join("-")
    } else {
        uname_release.trim().to_owned()
    };
    let kernel = if kernel_ver.is_empty() {
        "Linux".to_owned()
    } else {
        format!("Linux {kernel_ver}")
    };

    BootOrigin {
        host,
        system: system.map_or(OriginDetail::Unknown, OriginDetail::Known),
        generation: OriginDetail::Unknown,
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
                oneshot: true,
                took: Some(Duration::from_millis(58_152)),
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
            OriginDetail::Known("ColorOS 16.0.7.201(EX01)".to_owned())
        );
        assert_eq!(origin.kernel, "Linux 6.6.144-android15");

        let mi_props = "[ro.product.brand]: [Xiaomi]\n[ro.product.model]: [2410DPN6CC]\n[ro.product.marketname]: [Xiaomi 15 Pro]\n[ro.mi.os.version.name]: [OS2.0.102.0.VOBCNXM]\n";
        let mi_origin = extract_boot_origin(mi_props, "6.6.50-android15");
        assert_eq!(mi_origin.host, "Xiaomi 15 Pro (2410DPN6CC)");
        assert_eq!(
            mi_origin.system,
            OriginDetail::Known("Xiaomi HyperOS OS2.0.102.0.VOBCNXM".to_owned())
        );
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
            OriginDetail::Known("Xiaomi HyperOS OS4.0.4.0.WOBCNXM".to_owned())
        );

        let mixed_bytes = b"[ro.good.one]: [ok]\n[ro.bad]: [\xff\xfe]\n[ro.good.two]: [37]";
        assert_eq!(
            decode_utf8_lines(mixed_bytes),
            "[ro.good.one]: [ok]\n[ro.good.two]: [37]"
        );
    }
}
