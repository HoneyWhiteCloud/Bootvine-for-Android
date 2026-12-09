use std::{env, fmt::Write as _, fs, path::Path, time::Duration};

use bootvine_screen::boot_model::boot_origin::OriginDetail;
use rustix::fs::{Mode, OFlags, open};

use crate::{
    android_config::{
        DEFAULT_CMD_TIMEOUT, EditionMode, FullAndroidConfig, MAX_TIMING_DURATION,
        decode_utf8_lenient, format_rgb_hex, probe_system_monet_rgb, run_command_with_timeout,
    },
    boot_events::{
        decode_utf8_lines, extract_boot_origin, has_kernel_timestamp, parse_boottime_properties,
        read_system_build_prop_sdk, supplement_props_from_partitions,
    },
    build_provenance::verify_module_provenance,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UiLang {
    #[default]
    ZhCn,
    ZhTw,
    En,
}

impl UiLang {
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::ZhCn => "zh-CN",
            Self::ZhTw => "zh-TW",
            Self::En => "en",
        }
    }

    #[must_use]
    pub fn from_locale_tag(raw: &str) -> Self {
        let lower = raw.trim().to_ascii_lowercase();
        if lower.is_empty() {
            return Self::En;
        }
        if lower.contains("hant")
            || lower.contains("zh-tw")
            || lower.contains("zh_tw")
            || lower.contains("zh-hk")
            || lower.contains("zh_hk")
            || lower.contains("zh-mo")
            || lower.contains("zh_mo")
        {
            Self::ZhTw
        } else if lower.starts_with("zh") {
            Self::ZhCn
        } else {
            Self::En
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum BootvineTier {
    Unsupported,
    Basic,
    Advanced,
    Full,
}

impl BootvineTier {
    #[must_use]
    pub const fn id(self) -> &'static str {
        match self {
            Self::Unsupported => "unsupported",
            Self::Basic => "basic",
            Self::Advanced => "advanced",
            Self::Full => "full",
        }
    }

    #[must_use]
    pub const fn label(self, lang: UiLang) -> &'static str {
        match (self, lang) {
            (Self::Unsupported, UiLang::ZhCn) => "不兼容环境",
            (Self::Basic, UiLang::ZhCn) => "基础版 (Basic)",
            (Self::Advanced, UiLang::ZhCn) => "进阶版 (Advanced)",
            (Self::Full, UiLang::ZhCn | UiLang::ZhTw) => "完整版 (Full)",
            (Self::Unsupported, UiLang::ZhTw) => "不相容環境",
            (Self::Basic, UiLang::ZhTw) => "基礎版 (Basic)",
            (Self::Advanced, UiLang::ZhTw) => "進階版 (Advanced)",
            (Self::Unsupported, UiLang::En) => "Unsupported",
            (Self::Basic, UiLang::En) => "Basic Edition",
            (Self::Advanced, UiLang::En) => "Advanced Edition",
            (Self::Full, UiLang::En) => "Full Edition",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FeatureCategory {
    System,
    Kernel,
    Device,
}

impl FeatureCategory {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Kernel => "kernel",
            Self::Device => "device",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FeatureCheck {
    pub id: &'static str,
    pub category: FeatureCategory,
    pub name: String,
    pub short_name: String,
    pub supported: bool,
    pub required: bool,
    pub detail: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SystemMetadata {
    pub module_version: String,
    pub build_channel: String,
    pub build_commit: String,
    pub build_official_sig: bool,
    pub build_integrity_ok: bool,
    pub build_status: String,
    pub detected_lang: String,
    pub arch: String,
    pub sdk_int: u32,
    pub sdk_diagnostics: String,
    pub android_release: String,
    pub host_label: String,
    pub rom_label: String,
    pub kernel_release: String,
    pub selinux_mode: String,
    pub root_provider: String,
    pub display_resolution: String,
    pub display_modes: Vec<String>,
    pub vendor_probe_id: String,
    pub vendor_probe_name: String,
    pub printk_devkmsg: String,
    pub boottime_count: usize,
    pub log_file_present: bool,
    pub monet_seed: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CoreCapabilities {
    pub hard_requirements_met: bool,
    pub kmsg_with_timestamps: bool,
    pub framework_logcat_ok: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ProbeCapabilities {
    pub vendor_kernel_probe: bool,
    pub aosp_event_probe: bool,
    pub ksu_hooks_present: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompatReport {
    pub lang: UiLang,
    pub meta: SystemMetadata,
    pub core: CoreCapabilities,
    pub probes: ProbeCapabilities,
    pub checks: Vec<FeatureCheck>,
    pub hardware_tier: BootvineTier,
    pub hardware_summary: String,
    pub effective_tier: BootvineTier,
    pub effective_summary: String,
}

fn tr<'a>(lang: UiLang, cn: &'a str, tw: &'a str, en: &'a str) -> &'a str {
    match lang {
        UiLang::ZhCn => cn,
        UiLang::ZhTw => tw,
        UiLang::En => en,
    }
}

fn run_cmd(program: &str, args: &[&str]) -> Option<String> {
    let out = run_command_with_timeout(program, args, DEFAULT_CMD_TIMEOUT)?;
    if !out.status.success() && out.stdout.is_empty() {
        return None;
    }
    Some(decode_utf8_lines(&out.stdout))
}

struct SdkReadings<'a> {
    installer: Option<&'a str>,
    build_prop: Option<&'a str>,
    system: Option<&'a str>,
    build: Option<&'a str>,
    dump: Option<&'a str>,
}

fn resolve_sdk(inp: &SdkReadings<'_>) -> (u32, String) {
    let readings = [
        ("installer_api", inp.installer),
        ("system_build_prop", inp.build_prop),
        ("ro.system.build.version.sdk", inp.system),
        ("ro.build.version.sdk", inp.build),
        ("getprop_dump_sdk", inp.dump),
    ];
    let mut preferred_supported = None;
    let mut fallback_any = None;
    let mut diagnostics = String::new();
    for (source, raw) in readings {
        let value = raw.unwrap_or_default().trim();
        let parsed = value
            .parse::<u32>()
            .ok()
            .filter(|n| *n > 0 && !value.starts_with('+'));
        let label = match parsed {
            Some(level) => {
                fallback_any.get_or_insert((level, source));
                if level >= 29 {
                    preferred_supported.get_or_insert((level, source));
                }
                value
            }
            None if value.is_empty() => "-",
            None => "invalid",
        };
        let _ = write!(diagnostics, "{source}={label} ");
    }
    let (level, source) = preferred_supported
        .or(fallback_any)
        .unwrap_or((0, "unknown"));
    let _ = write!(diagnostics, "source={source}");
    (level, diagnostics)
}

fn lookup_prop(props_text: &str, key: &str) -> Option<String> {
    let prefix = format!("[{key}]: [");
    for line in props_text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix(&prefix)
            && let Some(val) = rest.strip_suffix(']')
        {
            let clean = val.trim();
            if !clean.is_empty() {
                return Some(clean.to_owned());
            }
        }
    }
    None
}

#[must_use]
pub fn detect_system_language(props_text: &str, explicit: Option<UiLang>) -> UiLang {
    if let Some(chosen) = explicit {
        return chosen;
    }
    for key in [
        "persist.sys.locale",
        "ro.SetupWizard.locale",
        "ro.product.locale",
    ] {
        if let Some(val) = lookup_prop(props_text, key) {
            return UiLang::from_locale_tag(&val);
        }
    }
    if let Some(lang) = lookup_prop(props_text, "persist.sys.language") {
        let country = lookup_prop(props_text, "persist.sys.country").unwrap_or_default();
        let combined = if country.is_empty() {
            lang
        } else {
            format!("{lang}-{country}")
        };
        return UiLang::from_locale_tag(&combined);
    }
    if let Ok(env_lang) = env::var("LANG")
        && !env_lang.trim().is_empty()
    {
        return UiLang::from_locale_tag(&env_lang);
    }
    UiLang::ZhCn
}

fn detect_root_provider() -> String {
    if env::var_os("KSU").is_some() || Path::new("/data/adb/ksud").exists() {
        if let Ok(ver) = env::var("KSU_KERNEL_VER_CODE") {
            return format!("KernelSU / BakaSU ({ver})");
        }
        return "KernelSU / BakaSU / SukiSU".to_owned();
    }
    if env::var_os("APATCH").is_some() || Path::new("/data/adb/apd").exists() {
        return "APatch".to_owned();
    }
    if Path::new("/data/adb/magisk").exists() {
        return "Magisk".to_owned();
    }
    "Root (UID 0)".to_owned()
}

fn detect_selinux_mode() -> String {
    if let Ok(enforce) = fs::read_to_string("/sys/fs/selinux/enforce") {
        return match enforce.trim() {
            "1" => "Enforcing".to_owned(),
            "0" => "Permissive".to_owned(),
            other => other.to_owned(),
        };
    }
    run_cmd("/system/bin/getenforce", &[])
        .map_or_else(|| "Unknown".to_owned(), |s| s.trim().to_owned())
}

#[derive(Clone, Copy, Debug, Default)]
struct WmSizes {
    physical: Option<(u32, u32)>,
    override_size: Option<(u32, u32)>,
}

fn parse_wm_sizes(wm_out: Option<&str>) -> WmSizes {
    let Some(text) = wm_out else {
        return WmSizes::default();
    };
    let mut sizes = WmSizes::default();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("Physical size:") {
            sizes.physical = parse_res_pair(val);
        } else if let Some(val) = trimmed.strip_prefix("Override size:") {
            sizes.override_size = parse_res_pair(val);
        }
    }
    sizes
}

fn parse_res_pair(raw: &str) -> Option<(u32, u32)> {
    let head = raw.trim().split(['@', '(', ' ', '-']).next()?.trim();
    let (w_str, h_raw) = head.split_once(['x', '×', 'X'])?;
    let w: u32 = w_str.trim().parse().ok()?;
    let h_trimmed = h_raw.trim();
    let h_digits_end = h_trimmed.bytes().take_while(u8::is_ascii_digit).count();
    let h_str = &h_trimmed[..h_digits_end];
    let suffix = &h_trimmed[h_digits_end..];
    let suffix_ok = suffix.is_empty()
        || (suffix.starts_with(['p', 'P', 'i', 'I'])
            && suffix[1..].bytes().all(|b| b.is_ascii_digit()));
    if !suffix_ok {
        return None;
    }
    let h: u32 = h_str.parse().ok()?;
    if w > 100 && h > 100 && w <= 16_384 && h <= 16_384 {
        Some((w, h))
    } else {
        None
    }
}

fn collect_drm_modes_lines_from(drm_root: &Path) -> Vec<String> {
    let mut lines = Vec::new();
    let Ok(entries) = fs::read_dir(drm_root) else {
        return lines;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if let Ok(status) = fs::read_to_string(dir.join("status"))
            && status.trim().eq_ignore_ascii_case("disconnected")
        {
            continue;
        }
        let modes_path = dir.join("modes");
        if let Ok(modes_text) = fs::read_to_string(modes_path) {
            for line in modes_text.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    lines.push(trimmed.to_owned());
                }
            }
        }
    }
    lines
}

fn collect_drm_modes_lines() -> Vec<String> {
    collect_drm_modes_lines_from(Path::new("/sys/class/drm"))
}

fn extract_dumpsys_mode_pairs(dumpsys_display: &str) -> Vec<(u32, u32)> {
    let mut pairs = Vec::new();
    for line in dumpsys_display.lines() {
        if !(line.contains("Mode{") || line.contains("DisplayModeRecord")) {
            continue;
        }
        let mut rest = line;
        while let Some(w_idx) = rest.find("width=") {
            let after_w = &rest[w_idx + 6..];
            let w_digits: String = after_w.chars().take_while(char::is_ascii_digit).collect();
            let after_w_num = &after_w[w_digits.len()..];
            if let Some(h_idx) = after_w_num.find("height=") {
                let after_h = &after_w_num[h_idx + 7..];
                let h_digits: String = after_h.chars().take_while(char::is_ascii_digit).collect();
                if let (Ok(w), Ok(h)) = (w_digits.parse::<u32>(), h_digits.parse::<u32>())
                    && w > 100
                    && h > 100
                    && w <= 16_384
                    && h <= 16_384
                {
                    pairs.push((w, h));
                }
                rest = &after_h[h_digits.len()..];
            } else {
                rest = after_w_num;
            }
        }
    }
    pairs
}

fn normalize_and_match_aspect(cand: (u32, u32), reference: Option<(u32, u32)>) -> (u32, u32) {
    let Some((ref_w, ref_h)) = reference else {
        return cand;
    };
    let (cw, ch) = cand;
    if (ref_w > ref_h) == (cw > ch) {
        cand
    } else {
        (ch, cw)
    }
}

fn aspect_within_tolerance(cand: (u32, u32), reference: Option<(u32, u32)>) -> bool {
    let Some((ref_w, ref_h)) = reference else {
        return true;
    };
    let lhs = u64::from(cand.0) * u64::from(ref_h);
    let rhs = u64::from(ref_w) * u64::from(cand.1);
    lhs * 100 >= rhs * 94 && lhs * 100 <= rhs * 106
}

const fn canonical_dim(dim: (u32, u32)) -> (u32, u32) {
    if dim.0 <= dim.1 {
        (dim.0, dim.1)
    } else {
        (dim.1, dim.0)
    }
}

fn is_quarter_turn_orientation_prop(val: &str) -> bool {
    let norm = val.trim();
    norm.eq_ignore_ascii_case("ORIENTATION_90")
        || norm.eq_ignore_ascii_case("ORIENTATION_270")
        || norm == "90"
        || norm == "270"
}

fn has_installed_quarter_turn(props_text: &str) -> bool {
    [
        "ro.surface_flinger.primary_display_orientation",
        "ro.boot.primary_display_orientation",
    ]
    .into_iter()
    .filter_map(|key| lookup_prop(props_text, key))
    .any(|val| is_quarter_turn_orientation_prop(&val))
}

fn parse_spaced_or_compact_pair(raw: &str) -> Option<(u32, u32)> {
    let trimmed = raw.trim_start();
    let w_end = trimmed.bytes().take_while(u8::is_ascii_digit).count();
    if w_end == 0 {
        return None;
    }
    let w: u32 = trimmed[..w_end].parse().ok()?;
    let after_w = trimmed[w_end..].trim_start();
    let rest = after_w.strip_prefix(['x', '×', 'X'])?.trim_start();
    let h_end = rest.bytes().take_while(u8::is_ascii_digit).count();
    if h_end == 0 {
        return None;
    }
    let h: u32 = rest[..h_end].parse().ok()?;
    if w > 100 && h > 100 && w <= 16_384 && h <= 16_384 {
        Some((w, h))
    } else {
        None
    }
}

fn is_primary_display_info_line(line: &str) -> bool {
    if line.contains("type VIRTUAL")
        || line.contains("type EXTERNAL")
        || line.contains("type WIFI")
        || line.contains("type OVERLAY")
    {
        return false;
    }
    if let Some(idx) = line.find("displayId ") {
        let after = &line[idx + "displayId ".len()..];
        let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
        if !digits.is_empty() && digits != "0" {
            return false;
        }
    }
    true
}

fn extract_real_size_from_display_info(line: &str) -> Option<(u32, u32)> {
    let idx = line.find("real ")?;
    parse_spaced_or_compact_pair(&line[idx + "real ".len()..])
}

fn extract_primary_logical_size(dumpsys_display: &str) -> Option<(u32, u32)> {
    let mut base_candidate = None;
    let mut in_primary_logical_block = true;
    for raw_line in dumpsys_display.lines() {
        let line = raw_line.trim();
        if let Some(rest) = line.strip_prefix("LogicalDisplay:")
            && let Some(id_idx) = rest.find("id=")
        {
            let after = &rest[id_idx + 3..];
            let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
            in_primary_logical_block = digits.is_empty() || digits == "0";
        } else if let Some(id_idx) = line.find("mDisplayId=") {
            let after = &line[id_idx + "mDisplayId=".len()..];
            let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
            if !digits.is_empty() {
                in_primary_logical_block = digits == "0";
            }
        }

        if line.contains("DisplayInfo{")
            && is_primary_display_info_line(line)
            && let Some(real_pair) = extract_real_size_from_display_info(line)
        {
            if line.contains("mOverrideDisplayInfo=") || line.contains("mInfo=") {
                return Some(real_pair);
            }
            if line.contains("mBaseDisplayInfo=") {
                base_candidate.get_or_insert(real_pair);
            } else {
                return Some(real_pair);
            }
        }

        if in_primary_logical_block
            && let Some(w_idx) = line.find("logicalWidth=")
            && let Some(h_idx) = line.find("logicalHeight=")
            && h_idx > w_idx
        {
            let w_digits: String = line[w_idx + "logicalWidth=".len()..]
                .chars()
                .take_while(char::is_ascii_digit)
                .collect();
            let h_digits: String = line[h_idx + "logicalHeight=".len()..]
                .chars()
                .take_while(char::is_ascii_digit)
                .collect();
            if let (Ok(w), Ok(h)) = (w_digits.parse::<u32>(), h_digits.parse::<u32>())
                && w > 100
                && h > 100
                && w <= 16_384
                && h <= 16_384
            {
                base_candidate.get_or_insert((w, h));
            }
        }
    }
    base_candidate
}

const fn swap_if_portrait(dim: (u32, u32)) -> (u32, u32) {
    if dim.0 < dim.1 { (dim.1, dim.0) } else { dim }
}

#[derive(Clone, Copy, Debug, Default)]
struct OrientedDisplaySizes {
    active: Option<(u32, u32)>,
    distinct_native: Option<(u32, u32)>,
}

fn resolve_oriented_display_sizes(
    wm_out: Option<&str>,
    drm_modes: &[String],
    dumpsys_display: Option<&str>,
    installed_quarter_turn: bool,
) -> OrientedDisplaySizes {
    let sizes = parse_wm_sizes(wm_out);
    let live_logical = dumpsys_display.and_then(extract_primary_logical_size);
    let raw_active = sizes.override_size.or(sizes.physical);

    if let Some(raw_act) = raw_active {
        let active = if let Some(live) = live_logical
            && (canonical_dim(live) == canonical_dim(raw_act)
                || sizes
                    .physical
                    .is_some_and(|p| canonical_dim(live) == canonical_dim(p)))
        {
            normalize_and_match_aspect(raw_act, Some(live))
        } else if sizes.override_size.is_none() && installed_quarter_turn {
            swap_if_portrait(raw_act)
        } else {
            raw_act
        };

        let distinct_native = sizes
            .physical
            .filter(|phys| canonical_dim(*phys) != canonical_dim(active))
            .map(|phys| normalize_and_match_aspect(phys, Some(active)));
        return OrientedDisplaySizes {
            active: Some(active),
            distinct_native,
        };
    }

    if let Some(first_drm) = drm_modes.iter().find_map(|line| parse_res_pair(line)) {
        let active = if let Some(live) = live_logical
            && canonical_dim(live) == canonical_dim(first_drm)
        {
            live
        } else if installed_quarter_turn {
            (first_drm.1, first_drm.0)
        } else {
            first_drm
        };
        return OrientedDisplaySizes {
            active: Some(active),
            distinct_native: None,
        };
    }

    OrientedDisplaySizes {
        active: live_logical,
        distinct_native: None,
    }
}

fn collect_device_display_modes_with_orientation(
    wm_out: Option<&str>,
    drm_modes: &[String],
    dumpsys_display: Option<&str>,
    installed_quarter_turn: bool,
) -> Vec<String> {
    let resolved =
        resolve_oriented_display_sizes(wm_out, drm_modes, dumpsys_display, installed_quarter_turn);
    let active = resolved.active;
    let drm_pairs: Vec<(u32, u32)> = drm_modes
        .iter()
        .filter_map(|line| parse_res_pair(line))
        .collect();
    let reference = active.or_else(|| drm_pairs.first().copied());

    let mut extras = Vec::new();
    if let Some(norm_p) = resolved.distinct_native {
        extras.push(norm_p);
    }
    for cand in drm_pairs {
        let norm = normalize_and_match_aspect(cand, reference);
        if aspect_within_tolerance(norm, reference) {
            extras.push(norm);
        }
    }
    if let Some(dumpsys) = dumpsys_display {
        for cand in extract_dumpsys_mode_pairs(dumpsys) {
            let norm = normalize_and_match_aspect(cand, reference);
            if aspect_within_tolerance(norm, reference) {
                extras.push(norm);
            }
        }
    }

    extras.sort_unstable();
    extras.dedup();

    let mut ordered = Vec::new();
    if let Some((aw, ah)) = active {
        ordered.push(format!("{aw}x{ah}"));
    }
    for (w, h) in extras {
        if active.is_none_or(|act| canonical_dim((w, h)) != canonical_dim(act)) {
            let label = format!("{w}x{h}");
            if !ordered.contains(&label) {
                ordered.push(label);
            }
        }
    }
    ordered
}

#[cfg(test)]
fn collect_device_display_modes(
    wm_out: Option<&str>,
    drm_modes: &[String],
    dumpsys_display: Option<&str>,
) -> Vec<String> {
    collect_device_display_modes_with_orientation(wm_out, drm_modes, dumpsys_display, false)
}

fn detect_display_resolution_with_orientation(
    lang: UiLang,
    wm_out: Option<&str>,
    drm_modes: &[String],
    dumpsys_display: Option<&str>,
    installed_quarter_turn: bool,
) -> String {
    let resolved =
        resolve_oriented_display_sizes(wm_out, drm_modes, dumpsys_display, installed_quarter_turn);
    match (resolved.active, resolved.distinct_native) {
        (Some((aw, ah)), Some((pw, ph))) => {
            let tag = tr(lang, "原生", "原生", "native");
            return format!("{aw}x{ah} ({tag} {pw}x{ph})");
        }
        (Some((aw, ah)), None) => return format!("{aw}x{ah}"),
        (None, _) => {}
    }
    if let Some(first) = drm_modes.first() {
        return first.clone();
    }
    tr(lang, "动态自适应", "動態自適應", "Dynamic Auto").to_owned()
}

fn probe_display_metadata(lang: UiLang, props_text: &str) -> (String, Vec<String>) {
    let installed_quarter_turn = has_installed_quarter_turn(props_text);
    let wm_out = run_cmd("/system/bin/cmd", &["window", "size"]);
    let drm_modes = collect_drm_modes_lines();
    let dumpsys_display = run_cmd("/system/bin/dumpsys", &["display"]);
    let display_resolution = detect_display_resolution_with_orientation(
        lang,
        wm_out.as_deref(),
        &drm_modes,
        dumpsys_display.as_deref(),
        installed_quarter_turn,
    );
    let display_modes = collect_device_display_modes_with_orientation(
        wm_out.as_deref(),
        &drm_modes,
        dumpsys_display.as_deref(),
        installed_quarter_turn,
    );
    (display_resolution, display_modes)
}

fn hardware_tier_summary(lang: UiLang, hw_tier: BootvineTier, vendor_probe: bool) -> String {
    match hw_tier {
        BootvineTier::Full if vendor_probe => tr(
            lang,
            "内核 kmsg、Framework 日志与厂商探针全开，支持完整双阶段树与包扫描嵌套。",
            "核心 kmsg、Framework 日誌與廠商探針全開，支援完整雙階段樹與套件掃描巢狀顯示。",
            "Kernel kmsg, Framework logs, and vendor boot probes are all active for the full two-stage tree.",
        )
        .to_owned(),
        BootvineTier::Full => tr(
            lang,
            "内核 kmsg、Framework 日志与 AOSP 阶段探针齐备，支持完整双阶段树与慢任务时间轴。",
            "核心 kmsg、Framework 日誌與 AOSP 階段探針齊備，支援完整雙階段樹與慢任務時間軸。",
            "Kernel kmsg, Framework logs, and AOSP stage probes are ready for the full two-stage tree.",
        )
        .to_owned(),
        BootvineTier::Advanced => tr(
            lang,
            "部分内核或系统探针未开启，缺失源将自动隐藏降级，仍可渲染服务等待树与时间轴。",
            "部分核心或系統探針未開啟，缺失來源將自動隱藏降級，仍可渲染服務等待樹與時間軸。",
            "Some kernel or framework probes are inactive; missing feeds degrade gracefully.",
        )
        .to_owned(),
        BootvineTier::Basic => tr(
            lang,
            "实时日志流均不可用，将降级展示顶部设备信息栏、ro.boottime 时间轴与基础阶段状态。",
            "即時日誌流均不可用，將降級展示頂部裝置資訊列、ro.boottime 時間軸與基礎階段狀態。",
            "Live log streams are unavailable; running in Basic info & boottime timeline mode.",
        )
        .to_owned(),
        BootvineTier::Unsupported => tr(
            lang,
            "当前设备不满足主流处理器架构（ARM64 / ARMv7 / x86_64 / x86）、Android SDK >= 29 或 SurfaceFlinger 宿主依赖。",
            "目前裝置不滿足主流處理器架構（ARM64 / ARMv7 / x86_64 / x86）、Android SDK >= 29 或 SurfaceFlinger 宿主依賴。",
            "Device does not meet CPU architecture (ARM64 / ARMv7 / x86_64 / x86), Android SDK >= 29, or SurfaceFlinger host requirements.",
        )
        .to_owned(),
    }
}

#[must_use]
pub fn evaluate_tiers_localized(
    lang: UiLang,
    core: CoreCapabilities,
    probes: ProbeCapabilities,
    config: &FullAndroidConfig,
) -> (BootvineTier, String, BootvineTier, String) {
    if !core.hard_requirements_met {
        let msg = hardware_tier_summary(lang, BootvineTier::Unsupported, false);
        return (
            BootvineTier::Unsupported,
            msg.clone(),
            BootvineTier::Unsupported,
            msg,
        );
    }

    let any_stage_probe = probes.vendor_kernel_probe || probes.aosp_event_probe;
    let hw_tier = if core.kmsg_with_timestamps && core.framework_logcat_ok && any_stage_probe {
        BootvineTier::Full
    } else if core.kmsg_with_timestamps || core.framework_logcat_ok {
        BootvineTier::Advanced
    } else {
        BootvineTier::Basic
    };
    let hw_summary = hardware_tier_summary(lang, hw_tier, probes.vendor_kernel_probe);

    let effective_sources = config.android.effective_sources();
    let active_kmsg = core.kmsg_with_timestamps && effective_sources.enable_kmsg;
    let active_logcat = core.framework_logcat_ok && effective_sources.enable_logcat;
    let active_probe = any_stage_probe && effective_sources.enable_vendor_probe;

    let computed_effective = if active_kmsg && active_logcat && active_probe {
        BootvineTier::Full
    } else if active_kmsg || active_logcat {
        BootvineTier::Advanced
    } else {
        BootvineTier::Basic
    };

    let effective_tier = match config.android.edition_mode {
        EditionMode::Auto | EditionMode::Full => computed_effective.min(hw_tier),
        EditionMode::Advanced => computed_effective.min(BootvineTier::Advanced).min(hw_tier),
        EditionMode::Basic => BootvineTier::Basic,
    };

    let effective_summary = if !config.android.enabled_on_boot {
        match lang {
            UiLang::ZhCn => format!(
                "硬件支持【{}】，当前已暂停开机自启（桌面预览按【{}】运行）。",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
            UiLang::ZhTw => format!(
                "硬體支援【{}】，目前已暫停開機自啟（桌面預覽按【{}】執行）。",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
            UiLang::En => format!(
                "Hardware supports {}, boot takeover paused (preview runs as {}).",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
        }
    } else if effective_tier == hw_tier {
        match lang {
            UiLang::ZhCn => format!("当前以设备最高规格【{}】运行。", hw_tier.label(lang)),
            UiLang::ZhTw => format!("目前以裝置最高規格【{}】執行。", hw_tier.label(lang)),
            UiLang::En => format!(
                "Running at maximum hardware capability: {}.",
                hw_tier.label(lang)
            ),
        }
    } else {
        match lang {
            UiLang::ZhCn => format!(
                "硬件支持【{}】，按当前配置以【{}】运行。",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
            UiLang::ZhTw => format!(
                "硬體支援【{}】，依目前設定以【{}】執行。",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
            UiLang::En => format!(
                "Hardware supports {}, configured to run as {}.",
                hw_tier.label(lang),
                effective_tier.label(lang)
            ),
        }
    };

    (hw_tier, hw_summary, effective_tier, effective_summary)
}

#[must_use]
pub fn evaluate_tiers(
    core: CoreCapabilities,
    probes: ProbeCapabilities,
    config: &FullAndroidConfig,
) -> (BootvineTier, String, BootvineTier, String) {
    evaluate_tiers_localized(UiLang::ZhCn, core, probes, config)
}

struct SystemProbeInputs<'a> {
    lang: UiLang,
    props_text: &'a str,
    arch: &'a str,
    sdk_int: u32,
    android_release: &'a str,
    root_provider: &'a str,
    selinux_mode: &'a str,
}

fn is_supported_android_arch(arch: &str) -> bool {
    matches!(
        arch,
        "aarch64"
            | "arm64"
            | "armv7l"
            | "armv8l"
            | "arm"
            | "x86_64"
            | "amd64"
            | "i686"
            | "i586"
            | "i386"
            | "x86"
    ) || arch.starts_with("armv7")
        || arch.starts_with("armv8")
}

const fn graphics_layer_tag(sdk_int: u32) -> &'static str {
    if sdk_int >= 31 { "BLAST" } else { "Legacy" }
}

fn load_dmesg_sample(log_path: &Path, fallback: impl FnOnce() -> Option<String>) -> String {
    fs::read(log_path)
        .ok()
        .map(|bytes| decode_utf8_lenient(&bytes))
        .filter(|s| !s.trim().is_empty())
        .or_else(fallback)
        .unwrap_or_default()
}

fn has_printk_timestamps(dmesg_sample: &str, kmsg_readable: bool) -> bool {
    if dmesg_sample.is_empty() {
        kmsg_readable
    } else {
        dmesg_sample.lines().take(200).any(has_kernel_timestamp)
    }
}

fn probe_system_section(inp: &SystemProbeInputs<'_>) -> (bool, Vec<FeatureCheck>) {
    let lang = inp.lang;
    let arch_ok = is_supported_android_arch(inp.arch);
    let sdk_ok = inp.sdk_int >= 29;
    let layer_tag = graphics_layer_tag(inp.sdk_int);
    let sdk_label = if inp.sdk_int == 0 {
        tr(lang, "无法判定 SDK", "無法判定 SDK", "Cannot determine SDK").to_owned()
    } else {
        format!("SDK {} ({layer_tag})", inp.sdk_int)
    };

    let app_process_ok = Path::new("/system/bin/app_process64").exists()
        || Path::new("/system/bin/app_process32").exists()
        || Path::new("/system/bin/app_process").exists();
    let services_jar_ok = Path::new("/system/framework/services.jar").exists();
    let sf_ok = lookup_prop(inp.props_text, "init.svc.surfaceflinger")
        .is_some_and(|v| v == "running")
        || run_cmd("/system/bin/service", &["check", "SurfaceFlinger"])
            .is_some_and(|out| out.contains(": found"));
    let host_deps_ok = app_process_ok && services_jar_ok && sf_ok;
    let root_ok = Path::new("/data/adb").exists()
        || open(
            "/dev/kmsg",
            OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .is_ok();

    let checks = vec![
        FeatureCheck {
            id: "arch_arm64",
            category: FeatureCategory::System,
            name: tr(lang, "CPU 指令集架构", "CPU 指令集架構", "CPU Architecture").to_owned(),
            short_name: format!("CPU ({})", inp.arch),
            supported: arch_ok,
            required: true,
            detail: inp.arch.to_owned(),
        },
        FeatureCheck {
            id: "sdk_supported",
            category: FeatureCategory::System,
            name: tr(
                lang,
                "Android 图形 API",
                "Android 圖形 API",
                "Android Graphics API",
            )
            .to_owned(),
            short_name: sdk_label.clone(),
            supported: sdk_ok,
            required: true,
            detail: format!("Android {} ({sdk_label})", inp.android_release),
        },
        FeatureCheck {
            id: "surface_host_deps",
            category: FeatureCategory::System,
            name: tr(
                lang,
                "SurfaceFlinger 画布宿主",
                "SurfaceFlinger 畫布宿主",
                "SurfaceFlinger Canvas Host",
            )
            .to_owned(),
            short_name: "SurfaceFlinger Host".to_owned(),
            supported: host_deps_ok,
            required: true,
            detail: format!(
                "app_process={} services={} SF={}",
                ok_mark(app_process_ok),
                ok_mark(services_jar_ok),
                ok_mark(sf_ok)
            ),
        },
        FeatureCheck {
            id: "root_early_exec",
            category: FeatureCategory::System,
            name: tr(
                lang,
                "Root 免挂载执行环境",
                "Root 免掛載執行環境",
                "Mountless Root Context",
            )
            .to_owned(),
            short_name: tr(lang, "Root 早期环境", "Root 早期環境", "Early Root Exec").to_owned(),
            supported: root_ok,
            required: true,
            detail: format!("{} ({})", inp.root_provider, inp.selinux_mode),
        },
    ];
    (arch_ok && sdk_ok && host_deps_ok && root_ok, checks)
}

#[expect(
    clippy::too_many_lines,
    reason = "sequentially evaluates all kernel probe items into one FeatureCheck table"
)]
fn probe_kernel_section(lang: UiLang) -> (bool, bool, String, Vec<FeatureCheck>) {
    let printk_devkmsg = fs::read_to_string("/proc/sys/kernel/printk_devkmsg")
        .map_or_else(|_| "on".to_owned(), |s| s.trim().to_owned());
    let dev_kmsg_open_ok = open(
        "/dev/kmsg",
        OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .is_ok();
    let kmsg_readable = dev_kmsg_open_ok && printk_devkmsg != "off";

    let dmesg_sample = load_dmesg_sample(Path::new("/data/adb/ksu/log/dmesg.log"), || {
        run_cmd("/system/bin/dmesg", &[])
    });
    let printk_ts_ok = has_printk_timestamps(&dmesg_sample, kmsg_readable);
    let ksu_hooks_present = dmesg_sample.contains("KernelSU:")
        || env::var_os("KSU").is_some()
        || Path::new("/data/adb/ksud").exists();
    let tmpfs_writable = Path::new("/dev").is_dir();

    let checks = vec![
        FeatureCheck {
            id: "dev_kmsg_read",
            category: FeatureCategory::Kernel,
            name: tr(
                lang,
                "内核打印环 (/dev/kmsg)",
                "核心列印環 (/dev/kmsg)",
                "Kernel Ring Buffer (/dev/kmsg)",
            )
            .to_owned(),
            short_name: "/dev/kmsg".to_owned(),
            supported: kmsg_readable,
            required: false,
            detail: format!(
                "read={} devkmsg={printk_devkmsg}",
                ok_mark(dev_kmsg_open_ok)
            ),
        },
        FeatureCheck {
            id: "printk_monotonic_ts",
            category: FeatureCategory::Kernel,
            name: tr(
                lang,
                "内核单调时间戳 (PRINTK_TIME)",
                "核心單調時間戳 (PRINTK_TIME)",
                "Monotonic Printk Timestamps",
            )
            .to_owned(),
            short_name: "CONFIG_PRINTK_TIME".to_owned(),
            supported: printk_ts_ok,
            required: false,
            detail: tr(
                lang,
                if printk_ts_ok {
                    "微秒级单调时钟正常"
                } else {
                    "回退至 ro.boottime"
                },
                if printk_ts_ok {
                    "微秒級單調時鐘正常"
                } else {
                    "回退至 ro.boottime"
                },
                if printk_ts_ok {
                    "Microsecond monotonic timestamps active"
                } else {
                    "Fallback to ro.boottime"
                },
            )
            .to_owned(),
        },
        FeatureCheck {
            id: "ksu_kernel_hooks",
            category: FeatureCategory::Kernel,
            name: tr(
                lang,
                "KernelSU 内核早期钩子",
                "KernelSU 核心早期鉤子",
                "KernelSU Early Kernel Hooks",
            )
            .to_owned(),
            short_name: tr(lang, "KSU 内核钩子", "KSU 核心鉤子", "KSU Kernel Hooks").to_owned(),
            supported: ksu_hooks_present,
            required: false,
            detail: tr(
                lang,
                if ksu_hooks_present {
                    "支持捕获 ksud 模块树耗时"
                } else {
                    "使用通用 post-fs-data 时序"
                },
                if ksu_hooks_present {
                    "支援擷取 ksud 模組樹耗時"
                } else {
                    "使用通用 post-fs-data 時序"
                },
                if ksu_hooks_present {
                    "Captures ksud module tree timing"
                } else {
                    "Uses generic post-fs-data timing"
                },
            )
            .to_owned(),
        },
        FeatureCheck {
            id: "tmpfs_log_ramdisk",
            category: FeatureCategory::Kernel,
            name: tr(
                lang,
                "内存无痕日志 (/dev tmpfs)",
                "記憶體無痕日誌 (/dev tmpfs)",
                "RAM-only Log (/dev tmpfs)",
            )
            .to_owned(),
            short_name: "/dev tmpfs".to_owned(),
            supported: tmpfs_writable,
            required: false,
            detail: tr(
                lang,
                "仅写内存 /dev/bootvine.log，零 /data 残留",
                "僅寫記憶體 /dev/bootvine.log，零 /data 殘留",
                "RAM-only /dev/bootvine.log, zero /data writes",
            )
            .to_owned(),
        },
    ];
    (
        kmsg_readable && printk_ts_ok,
        ksu_hooks_present,
        printk_devkmsg,
        checks,
    )
}

fn detect_vendor_probe_node(lang: UiLang) -> (bool, &'static str, String) {
    if Path::new("/proc/phoenix").exists() {
        (true, "phoenix", "OPlus Phoenix (/proc/phoenix)".to_owned())
    } else if Path::new("/proc/bootprof").exists() {
        (true, "bootprof", "Bootprof (/proc/bootprof)".to_owned())
    } else if Path::new("/sys/kernel/boot_kpi/kpi_values").exists() {
        (
            true,
            "qcom_kpi",
            "Qualcomm KPI (/sys/kernel/boot_kpi)".to_owned(),
        )
    } else {
        (
            false,
            "none",
            tr(
                lang,
                "无专属内核节点 (使用 AOSP 探针)",
                "無專屬核心節點 (使用 AOSP 探針)",
                "Standard AOSP probes",
            )
            .to_owned(),
        )
    }
}

struct DeviceProbeOutcome {
    vendor_kernel_probe: bool,
    aosp_event_probe: bool,
    framework_logcat_ok: bool,
    vendor_probe_id: String,
    vendor_probe_name: String,
    boottime_count: usize,
    checks: Vec<FeatureCheck>,
}

#[expect(
    clippy::too_many_lines,
    reason = "sequentially evaluates all device/ROM probe items into one FeatureCheck table"
)]
fn probe_device_section(lang: UiLang, module_dir: &Path, props_text: &str) -> DeviceProbeOutcome {
    let (vendor_kernel_probe, probe_id, vendor_probe_name) = detect_vendor_probe_node(lang);
    let events_sample = run_cmd(
        "/system/bin/logcat",
        &["-d", "-b", "events", "-v", "monotonic", "-t", "60"],
    )
    .unwrap_or_default();
    let aosp_event_probe = !events_sample.trim().is_empty();

    let sys_log_sample = run_cmd(
        "/system/bin/logcat",
        &["-d", "-b", "system,main", "-v", "monotonic", "-t", "40"],
    )
    .unwrap_or_default();
    let framework_logcat_ok =
        !sys_log_sample.trim().is_empty() || Path::new("/data/adb/ksu/log/logcat.log").exists();

    let boottime_count = parse_boottime_properties(props_text, Duration::from_secs(120)).len();
    let font_ok = module_dir.join("fonts/bootvine-mono.ttf").is_file();

    let checks = vec![
        FeatureCheck {
            id: "vendor_boot_probe",
            category: FeatureCategory::Device,
            name: tr(
                lang,
                "厂商内核阶段探针",
                "廠商核心階段探針",
                "Vendor Kernel Boot Probe",
            )
            .to_owned(),
            short_name: tr(lang, "厂商探针", "廠商探針", "Vendor Probe").to_owned(),
            supported: vendor_kernel_probe,
            required: false,
            detail: vendor_probe_name.clone(),
        },
        FeatureCheck {
            id: "aosp_boot_progress",
            category: FeatureCategory::Device,
            name: tr(
                lang,
                "AOSP EventLog 阶段探针",
                "AOSP EventLog 階段探針",
                "AOSP EventLog Boot Probes",
            )
            .to_owned(),
            short_name: "boot_progress_*".to_owned(),
            supported: aosp_event_probe,
            required: false,
            detail: tr(
                lang,
                if aosp_event_probe {
                    "支持 Zygote 预加载与 PMS 扫描嵌套"
                } else {
                    "events 缓冲区不可用"
                },
                if aosp_event_probe {
                    "支援 Zygote 預載入與 PMS 掃描巢狀顯示"
                } else {
                    "events 緩衝區不可用"
                },
                if aosp_event_probe {
                    "Nested Zygote preload & PMS package scan"
                } else {
                    "events buffer unavailable"
                },
            )
            .to_owned(),
        },
        FeatureCheck {
            id: "framework_logcat_timing",
            category: FeatureCategory::Device,
            name: tr(
                lang,
                "Framework 单调计时日志",
                "Framework 單調計時日誌",
                "Framework Monotonic Logcat",
            )
            .to_owned(),
            short_name: "logcat monotonic".to_owned(),
            supported: framework_logcat_ok,
            required: false,
            detail: tr(
                lang,
                if framework_logcat_ok {
                    "支持 Stage 2 服务树与耗时排行"
                } else {
                    "Stage 2 降级为基础状态展示"
                },
                if framework_logcat_ok {
                    "支援 Stage 2 服務樹與耗時排行"
                } else {
                    "Stage 2 降級為基礎狀態展示"
                },
                if framework_logcat_ok {
                    "Stage 2 service tree & slow timeline"
                } else {
                    "Degrades to basic status"
                },
            )
            .to_owned(),
        },
        FeatureCheck {
            id: "boottime_properties",
            category: FeatureCategory::Device,
            name: tr(
                lang,
                "原生守护进程时间戳 (ro.boottime)",
                "原生守護行程時間戳 (ro.boottime)",
                "Native Daemon Timestamps (ro.boottime)",
            )
            .to_owned(),
            short_name: format!("ro.boottime ({boottime_count})"),
            supported: boottime_count > 0,
            required: false,
            detail: format!("{boottime_count} daemons"),
        },
        FeatureCheck {
            id: "nerd_font_asset",
            category: FeatureCategory::Device,
            name: tr(
                lang,
                "Nerd Font 矢量图标库",
                "Nerd Font 向量圖示庫",
                "Nerd Font Vector Icons",
            )
            .to_owned(),
            short_name: "Nerd Font".to_owned(),
            supported: font_ok,
            required: false,
            detail: tr(
                lang,
                if font_ok {
                    "支持 Powerline 箭头与图标"
                } else {
                    "回退系统等宽字体与符号"
                },
                if font_ok {
                    "支援 Powerline 箭頭與圖示"
                } else {
                    "回退系統等寬字體與符號"
                },
                if font_ok {
                    "Powerline arrows & glyphs ready"
                } else {
                    "Fallback to system monospace"
                },
            )
            .to_owned(),
        },
    ];

    DeviceProbeOutcome {
        vendor_kernel_probe,
        aosp_event_probe,
        framework_logcat_ok,
        vendor_probe_id: probe_id.to_owned(),
        vendor_probe_name,
        boottime_count,
        checks,
    }
}

fn is_unmasked_android_release(val: &str, sdk_int: u32) -> bool {
    !val.is_empty() && (val != "6.0.1" || sdk_int < 29)
}

fn resolve_android_release(
    props_text: &str,
    sdk_int: u32,
    fetch_prop: impl Fn(&str) -> Option<String>,
) -> String {
    lookup_prop(props_text, "ro.system.build.version.release")
        .filter(|s| is_unmasked_android_release(s, sdk_int))
        .or_else(|| {
            lookup_prop(props_text, "ro.build.version.release")
                .filter(|s| is_unmasked_android_release(s, sdk_int))
        })
        .or_else(|| {
            fetch_prop("ro.system.build.version.release")
                .map(|s| s.trim().to_owned())
                .filter(|s| is_unmasked_android_release(s, sdk_int))
        })
        .or_else(|| {
            fetch_prop("ro.build.version.release")
                .map(|s| s.trim().to_owned())
                .filter(|s| is_unmasked_android_release(s, sdk_int))
        })
        .unwrap_or_else(|| "unknown".to_owned())
}

fn parse_uname_rm(raw: Option<&str>) -> (String, String) {
    if let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty())
        && let Some((release, machine)) = trimmed.rsplit_once(char::is_whitespace)
    {
        let rel = release.trim();
        let arch = machine.trim();
        if !rel.is_empty() && !arch.is_empty() {
            return (arch.to_owned(), rel.to_owned());
        }
    }
    (env::consts::ARCH.to_owned(), "unknown".to_owned())
}

fn parse_module_prop_version(text: &str) -> Option<String> {
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((key, val)) = line.split_once('=')
            && key.trim() == "version"
        {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return if trimmed.starts_with('v') {
                    Some(trimmed.to_owned())
                } else {
                    Some(format!("v{trimmed}"))
                };
            }
        }
    }
    None
}

fn read_module_version(module_dir: &Path) -> String {
    fs::read(module_dir.join("module.prop"))
        .ok()
        .map(|bytes| decode_utf8_lenient(&bytes))
        .and_then(|text| parse_module_prop_version(&text))
        .unwrap_or_else(|| "unknown".to_owned())
}

#[must_use]
pub fn probe_live_compatibility_with_lang(
    module_dir: &Path,
    config: &FullAndroidConfig,
    explicit_lang: Option<UiLang>,
) -> CompatReport {
    let (arch, uname_r) = parse_uname_rm(run_cmd("/system/bin/uname", &["-r", "-m"]).as_deref());
    let raw_props = run_cmd("/system/bin/getprop", &[]).unwrap_or_default();
    let props_text = supplement_props_from_partitions(&raw_props);
    let lang = detect_system_language(&props_text, explicit_lang);
    let origin = extract_boot_origin(&props_text, &uname_r);

    let installer_sdk = env::var("BOOTVINE_INSTALLER_API").ok();
    let build_prop_sdk = read_system_build_prop_sdk();
    let prop_lookup_or_cmd = |key: &str| {
        lookup_prop(&props_text, key).or_else(|| run_cmd("/system/bin/getprop", &[key]))
    };
    let system_sdk = prop_lookup_or_cmd("ro.system.build.version.sdk");
    let build_sdk = prop_lookup_or_cmd("ro.build.version.sdk");
    let dump_sdk = lookup_prop(&raw_props, "ro.build.version.sdk");
    let (sdk_int, sdk_diagnostics) = resolve_sdk(&SdkReadings {
        installer: installer_sdk.as_deref(),
        build_prop: build_prop_sdk.as_deref(),
        system: system_sdk.as_deref(),
        build: build_sdk.as_deref(),
        dump: dump_sdk.as_deref(),
    });
    let android_release = resolve_android_release(&props_text, sdk_int, |prop| {
        run_cmd("/system/bin/getprop", &[prop])
    });
    let root_provider = detect_root_provider();
    let selinux_mode = detect_selinux_mode();
    let (display_resolution, display_modes) = probe_display_metadata(lang, &props_text);
    let allow_settings_monet = sdk_int == 0 || sdk_int >= 31;
    let monet_seed =
        probe_system_monet_rgb(allow_settings_monet).map_or_else(String::new, format_rgb_hex);

    let (hard_requirements_met, mut checks) = probe_system_section(&SystemProbeInputs {
        lang,
        props_text: &props_text,
        arch: &arch,
        sdk_int,
        android_release: &android_release,
        root_provider: &root_provider,
        selinux_mode: &selinux_mode,
    });
    let (kmsg_with_timestamps, ksu_hooks_present, printk_devkmsg, kernel_checks) =
        probe_kernel_section(lang);
    let dev_out = probe_device_section(lang, module_dir, &props_text);

    checks.extend(kernel_checks);
    checks.extend(dev_out.checks);

    let core = CoreCapabilities {
        hard_requirements_met,
        kmsg_with_timestamps,
        framework_logcat_ok: dev_out.framework_logcat_ok,
    };
    let probes = ProbeCapabilities {
        vendor_kernel_probe: dev_out.vendor_kernel_probe,
        aosp_event_probe: dev_out.aosp_event_probe,
        ksu_hooks_present,
    };
    let (hardware_tier, hardware_summary, effective_tier, effective_summary) =
        evaluate_tiers_localized(lang, core, probes, config);
    let prov = verify_module_provenance(module_dir);

    CompatReport {
        lang,
        meta: SystemMetadata {
            module_version: read_module_version(module_dir),
            build_channel: prov.channel,
            build_commit: prov.commit,
            build_official_sig: prov.official_signature_valid,
            build_integrity_ok: prov.live_integrity_ok,
            build_status: prov.status.as_str().to_owned(),
            detected_lang: lang.code().to_owned(),
            arch,
            sdk_int,
            sdk_diagnostics,
            android_release,
            host_label: origin.host,
            rom_label: match origin.system {
                OriginDetail::Known(sys) => sys,
                OriginDetail::Unknown => "Android".to_owned(),
            },
            kernel_release: uname_r,
            selinux_mode,
            root_provider,
            display_resolution,
            display_modes,
            vendor_probe_id: dev_out.vendor_probe_id,
            vendor_probe_name: dev_out.vendor_probe_name,
            printk_devkmsg,
            boottime_count: dev_out.boottime_count,
            log_file_present: Path::new("/dev/bootvine.log").exists(),
            monet_seed,
        },
        core,
        probes,
        checks,
        hardware_tier,
        hardware_summary,
        effective_tier,
        effective_summary,
    }
}

#[must_use]
pub fn probe_live_compatibility(module_dir: &Path, config: &FullAndroidConfig) -> CompatReport {
    probe_live_compatibility_with_lang(module_dir, config, None)
}

const fn ok_mark(flag: bool) -> &'static str {
    if flag { "OK" } else { "NO" }
}

/// Formats a compact single-column report (<= 30 ASCII cols width per header/divider)
/// so portrait candybar devices never suffer broken multi-column line wrapping.
#[must_use]
pub fn format_human_report(report: &CompatReport) -> String {
    let lang = report.lang;
    let short_kernel = report
        .meta
        .kernel_release
        .split('-')
        .take(2)
        .collect::<Vec<_>>()
        .join("-");
    let mut out = String::with_capacity(1536);
    let _ = writeln!(out, "------------------------------");
    let _ = writeln!(
        out,
        "{}",
        tr(
            lang,
            "Bootvine 环境与特性检测",
            "Bootvine 環境與特性檢測",
            "Bootvine Compatibility Check"
        )
    );
    let _ = writeln!(out, "------------------------------");
    let _ = writeln!(
        out,
        "{}: {}",
        tr(lang, "机型", "機型", "Device"),
        report.meta.host_label
    );
    let _ = writeln!(
        out,
        "{}: {} (SDK {})",
        tr(lang, "系统", "系統", "System"),
        report.meta.rom_label,
        if report.meta.sdk_int == 0 {
            "?".to_owned()
        } else {
            report.meta.sdk_int.to_string()
        }
    );
    let _ = writeln!(out, "SDK: {}", report.meta.sdk_diagnostics);
    let _ = writeln!(
        out,
        "{}: {}",
        tr(lang, "内核", "核心", "Kernel"),
        short_kernel
    );
    let _ = writeln!(
        out,
        "{}: {}",
        tr(lang, "画布", "畫布", "Canvas"),
        report.meta.display_resolution
    );
    let _ = writeln!(out, "Root: {}", report.meta.root_provider);
    let _ = writeln!(out, "SELinux: {}", report.meta.selinux_mode);
    let _ = writeln!(out, "------------------------------");
    let _ = writeln!(
        out,
        "[{}]",
        tr(lang, "基础环境", "基礎環境", "Base Environment")
    );
    append_compact_category(&mut out, &report.checks, FeatureCategory::System);
    let _ = writeln!(
        out,
        "[{}]",
        tr(lang, "内核特性", "核心特性", "Kernel Features")
    );
    append_compact_category(&mut out, &report.checks, FeatureCategory::Kernel);
    let _ = writeln!(
        out,
        "[{}]",
        tr(lang, "机型探针", "機型探針", "Device Probes")
    );
    append_compact_category(&mut out, &report.checks, FeatureCategory::Device);
    let _ = writeln!(out, "------------------------------");
    let _ = writeln!(
        out,
        "{}: [{}]",
        tr(lang, "评估版本", "評估版本", "Edition"),
        report.hardware_tier.label(lang)
    );
    let _ = writeln!(out, "{}", report.hardware_summary);
    let _ = writeln!(out, "------------------------------");
    out
}

fn append_compact_category(out: &mut String, checks: &[FeatureCheck], cat: FeatureCategory) {
    for item in checks.iter().filter(|c| c.category == cat) {
        let mark = if item.supported { "✓" } else { "✗" };
        let _ = writeln!(out, " {mark} {}", item.short_name);
    }
}

fn json_escape(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '"' => escaped.push_str("\\\""),
            '\\' => escaped.push_str("\\\\"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            c if c.is_control() => {
                let _ = write!(escaped, "\\u{:04x}", u32::from(c));
            }
            c => escaped.push(c),
        }
    }
    escaped
}

fn write_json_meta_and_checks(out: &mut String, report: &CompatReport) {
    let m = &report.meta;
    let module_ver = if m.module_version.is_empty() {
        "unknown"
    } else {
        m.module_version.as_str()
    };
    let build_channel = if m.build_channel.is_empty() {
        "local"
    } else {
        m.build_channel.as_str()
    };
    let build_commit = if m.build_commit.is_empty() {
        "unknown"
    } else {
        m.build_commit.as_str()
    };
    let build_status = if m.build_status.is_empty() {
        "local"
    } else {
        m.build_status.as_str()
    };
    out.push_str("  \"meta\": {\n");
    let _ = writeln!(
        out,
        "    \"module_version\": \"{}\",",
        json_escape(module_ver)
    );
    let _ = writeln!(
        out,
        "    \"build_channel\": \"{}\", \"build_commit\": \"{}\", \"build_official_sig\": {}, \"build_integrity_ok\": {}, \"build_status\": \"{}\",",
        json_escape(build_channel),
        json_escape(build_commit),
        m.build_official_sig,
        m.build_integrity_ok,
        json_escape(build_status)
    );
    let _ = writeln!(
        out,
        "    \"detected_lang\": \"{}\", \"arch\": \"{}\", \"sdk_int\": {},",
        json_escape(&m.detected_lang),
        json_escape(&m.arch),
        m.sdk_int
    );
    let _ = writeln!(
        out,
        "    \"sdk_diagnostics\": \"{}\",",
        json_escape(&m.sdk_diagnostics)
    );
    let _ = writeln!(
        out,
        "    \"android_release\": \"{}\", \"host_label\": \"{}\", \"rom_label\": \"{}\",",
        json_escape(&m.android_release),
        json_escape(&m.host_label),
        json_escape(&m.rom_label)
    );
    let _ = writeln!(
        out,
        "    \"kernel_release\": \"{}\", \"selinux_mode\": \"{}\", \"root_provider\": \"{}\",",
        json_escape(&m.kernel_release),
        json_escape(&m.selinux_mode),
        json_escape(&m.root_provider)
    );
    let _ = writeln!(
        out,
        "    \"display_resolution\": \"{}\", \"display_modes\": [{}], \"vendor_probe_id\": \"{}\", \"vendor_probe_name\": \"{}\",",
        json_escape(&m.display_resolution),
        format_json_string_array(&m.display_modes),
        json_escape(&m.vendor_probe_id),
        json_escape(&m.vendor_probe_name)
    );
    let _ = writeln!(
        out,
        "    \"printk_devkmsg\": \"{}\", \"boottime_count\": {}, \"log_file_present\": {}, \"monet_seed\": \"{}\"",
        json_escape(&m.printk_devkmsg),
        m.boottime_count,
        m.log_file_present,
        json_escape(&m.monet_seed)
    );
    out.push_str("  },\n  \"checks\": [\n");
    for (idx, item) in report.checks.iter().enumerate() {
        let comma = if idx + 1 == report.checks.len() {
            ""
        } else {
            ","
        };
        let _ = writeln!(
            out,
            "    {{\"id\":\"{}\",\"category\":\"{}\",\"name\":\"{}\",\"supported\":{},\"required\":{},\"detail\":\"{}\"}}{comma}",
            item.id,
            item.category.as_str(),
            json_escape(&item.name),
            item.supported,
            item.required,
            json_escape(&item.detail)
        );
    }
    out.push_str("  ],\n");
}

fn write_json_config(out: &mut String, config: &FullAndroidConfig) {
    let t = &config.screen.timing;
    let a = &config.android;
    let d = &config.display;
    let p = &config.panels;
    out.push_str("  \"config\": {\n");
    let _ = writeln!(
        out,
        "    \"keep_finished_ms\": {}, \"hide_shorter_ms\": {}, \"keep_final_ms\": {}, \"wait_dm_ms\": {},",
        t.keep_finished_units_for
            .min(MAX_TIMING_DURATION)
            .as_millis(),
        t.hide_runs_shorter_than
            .min(MAX_TIMING_DURATION)
            .as_millis(),
        t.keep_final_frame_for.min(MAX_TIMING_DURATION).as_millis(),
        t.wait_for_display_manager
            .min(MAX_TIMING_DURATION)
            .as_millis()
    );
    let _ = writeln!(
        out,
        "    \"enabled_on_boot\": {}, \"edition_mode\": \"{}\", \"fps\": {}, \"preview_speed\": {:.2},",
        a.enabled_on_boot,
        a.edition_mode.as_str(),
        a.fps,
        a.safe_preview_speed()
    );
    let _ = writeln!(
        out,
        "    \"max_live_seconds\": {}, \"sf_wait_seconds\": {}, \"enable_kmsg\": {}, \"enable_logcat\": {}, \"enable_vendor_probe\": {},",
        a.max_live_seconds,
        a.sf_wait_seconds,
        a.sources.enable_kmsg,
        a.sources.enable_logcat,
        a.sources.enable_vendor_probe
    );
    let _ = writeln!(
        out,
        "    \"show_root_modules\": {}, \"hide_kernel_suffix\": {}, \"custom_host\": \"{}\", \"custom_system\": \"{}\",",
        a.origin.show_root_modules,
        a.origin.hide_kernel_suffix,
        json_escape(&a.origin.custom_host),
        json_escape(&a.origin.custom_system)
    );
    let _ = writeln!(
        out,
        "    \"extra_daemons\": [{}], \"ignored_failures\": [{}],",
        format_json_string_array(&a.extra_daemons),
        format_json_string_array(&a.ignored_failures)
    );
    let _ = writeln!(
        out,
        "    \"theme\": \"{}\", \"style\": \"{}\", \"orientation\": \"{}\", \"monet_seed\": \"{}\", \"columns\": {}, \"column_layout\": \"{}\", \"pad_top\": {}, \"pad_bottom\": {}, \"pad_x\": {},",
        d.theme.as_str(),
        d.style.as_str(),
        d.orientation.as_str(),
        json_escape(&d.monet_seed),
        d.columns,
        d.column_layout.as_str(),
        d.pad_top,
        d.pad_bottom,
        d.pad_x
    );
    let _ = writeln!(
        out,
        "    \"line_height_percent\": {}, \"nerd_icons\": \"{}\", \"bg_opacity\": {}, \"fade_out_ms\": {},",
        d.line_height_percent,
        d.nerd_icons.as_str(),
        d.bg_opacity,
        d.fade_out_ms
    );
    let _ = writeln!(
        out,
        "    \"show_timeline\": {}, \"pin_timeline\": {}, \"max_timeline_runs\": {}, \"show_failures\": {}",
        p.show_timeline, p.pin_timeline, p.max_timeline_runs, p.show_failures
    );
    out.push_str("  }\n");
}

#[must_use]
pub fn format_json_report(report: &CompatReport, config: &FullAndroidConfig) -> String {
    let lang = report.lang;
    let mut out = String::with_capacity(4096);
    out.push_str("{\n");
    let _ = writeln!(
        out,
        "  \"hardware_tier\": \"{}\",",
        report.hardware_tier.id()
    );
    let _ = writeln!(
        out,
        "  \"hardware_tier_label\": \"{}\",",
        json_escape(report.hardware_tier.label(lang))
    );
    let _ = writeln!(
        out,
        "  \"hardware_summary\": \"{}\",",
        json_escape(&report.hardware_summary)
    );
    let _ = writeln!(
        out,
        "  \"effective_tier\": \"{}\",",
        report.effective_tier.id()
    );
    let _ = writeln!(
        out,
        "  \"effective_tier_label\": \"{}\",",
        json_escape(report.effective_tier.label(lang))
    );
    let _ = writeln!(
        out,
        "  \"effective_summary\": \"{}\",",
        json_escape(&report.effective_summary)
    );
    write_json_meta_and_checks(&mut out, report);
    write_json_config(&mut out, config);
    out.push_str("}\n");
    out
}

fn format_json_string_array(items: &[String]) -> String {
    items
        .iter()
        .map(|s| format!("\"{}\"", json_escape(s)))
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_sdk_preferring_supported_levels_over_masked_fallbacks() {
        for (installer, build_prop, system, build, dump, level, source) in [
            ("37", "37", "21", "21", "21", 37, "installer_api"),
            ("21", "37", "21", "21", "21", 37, "system_build_prop"),
            ("", "", "37", "21", "21", 37, "ro.system.build.version.sdk"),
            ("invalid", "", "0", "29\n", "21", 29, "ro.build.version.sdk"),
            ("", "", "", "", "29", 29, "getprop_dump_sdk"),
            ("28", "28", "28", "28", "28", 28, "installer_api"),
            ("", "27", "", "27", "", 27, "system_build_prop"),
            ("0", "", "", "bad", "", 0, "unknown"),
        ] {
            let (sdk, log) = resolve_sdk(&SdkReadings {
                installer: Some(installer),
                build_prop: Some(build_prop),
                system: Some(system),
                build: Some(build),
                dump: Some(dump),
            });
            assert_eq!(sdk, level);
            assert!(log.ends_with(&format!("source={source}")));
        }
    }

    #[test]
    fn maps_locale_tags_to_simplified_traditional_and_english() {
        assert_eq!(UiLang::from_locale_tag("zh-CN"), UiLang::ZhCn);
        assert_eq!(UiLang::from_locale_tag("zh-Hans-CN"), UiLang::ZhCn);
        assert_eq!(UiLang::from_locale_tag("zh-TW"), UiLang::ZhTw);
        assert_eq!(UiLang::from_locale_tag("zh-Hant-HK"), UiLang::ZhTw);
        assert_eq!(UiLang::from_locale_tag("zh_MO"), UiLang::ZhTw);
        assert_eq!(UiLang::from_locale_tag("en-US"), UiLang::En);
        assert_eq!(UiLang::from_locale_tag("ja-JP"), UiLang::En);
    }

    #[test]
    fn evaluates_full_advanced_and_basic_tiers_accurately() {
        let cfg = FullAndroidConfig::default();

        let (hw, _, eff, _) = evaluate_tiers(
            CoreCapabilities {
                hard_requirements_met: true,
                kmsg_with_timestamps: true,
                framework_logcat_ok: true,
            },
            ProbeCapabilities {
                vendor_kernel_probe: false,
                aosp_event_probe: true,
                ksu_hooks_present: false,
            },
            &cfg,
        );
        assert_eq!(hw, BootvineTier::Full);
        assert_eq!(eff, BootvineTier::Full);

        let (hw_adv, _, eff_adv, _) = evaluate_tiers(
            CoreCapabilities {
                hard_requirements_met: true,
                kmsg_with_timestamps: false,
                framework_logcat_ok: true,
            },
            ProbeCapabilities::default(),
            &cfg,
        );
        assert_eq!(hw_adv, BootvineTier::Advanced);
        assert_eq!(eff_adv, BootvineTier::Advanced);

        let (hw_basic, _, eff_basic, _) = evaluate_tiers(
            CoreCapabilities {
                hard_requirements_met: true,
                kmsg_with_timestamps: false,
                framework_logcat_ok: false,
            },
            ProbeCapabilities::default(),
            &cfg,
        );
        assert_eq!(hw_basic, BootvineTier::Basic);
        assert_eq!(eff_basic, BootvineTier::Basic);

        let forced_basic =
            FullAndroidConfig::parse_toml_str("[android]\nedition-mode = \"basic\"\n");
        let (hw2, _, eff2, _) = evaluate_tiers(
            CoreCapabilities {
                hard_requirements_met: true,
                kmsg_with_timestamps: true,
                framework_logcat_ok: true,
            },
            ProbeCapabilities {
                vendor_kernel_probe: true,
                aosp_event_probe: true,
                ksu_hooks_present: true,
            },
            &forced_basic,
        );
        assert_eq!(hw2, BootvineTier::Full);
        assert_eq!(eff2, BootvineTier::Basic);
    }

    #[test]
    fn recognizes_mainstream_android_cpu_architectures() {
        for supported in [
            "aarch64", "arm64", "armv7l", "armv8l", "x86_64", "i686", "x86",
        ] {
            assert!(
                is_supported_android_arch(supported),
                "{supported} should be supported"
            );
        }
        assert!(!is_supported_android_arch("mips"));
    }

    #[test]
    fn collects_only_current_device_aspect_matched_display_modes() {
        let wm = "Physical size: 1440x3168\nOverride size: 1080x2376\n";
        let dumpsys = concat!(
            "  DisplayModeRecord{mMode=Mode{id=1, width=1080, height=2376, fps=120.0}}\n",
            "  DisplayModeRecord{mMode=Mode{id=2, width=1440, height=3168, fps=120.0}}\n",
            "  DisplayModeRecord{mMode=Mode{id=3, width=1920, height=1080, fps=60.0}}\n",
        );
        let modes = collect_device_display_modes(Some(wm), &[], Some(dumpsys));
        assert_eq!(modes, vec!["1080x2376", "1440x3168"]);
    }

    #[test]
    fn collects_single_resolution_when_device_has_no_switchable_modes() {
        let wm = "Physical size: 1080x2400\n";
        let drm = vec!["1080x2400".to_owned()];
        let modes = collect_device_display_modes(Some(wm), &drm, None);
        assert_eq!(modes, vec!["1080x2400"]);
    }

    #[test]
    fn probe_json_preserves_user_source_toggles_under_basic_edition() {
        let cfg = FullAndroidConfig::parse_toml_str(
            "[android]\nedition-mode = \"basic\"\nenable-kmsg = true\nenable-logcat = true\nenable-vendor-probe = true\n",
        );
        let core = CoreCapabilities {
            hard_requirements_met: true,
            kmsg_with_timestamps: true,
            framework_logcat_ok: true,
        };
        let probes = ProbeCapabilities {
            vendor_kernel_probe: true,
            aosp_event_probe: true,
            ksu_hooks_present: true,
        };
        let (hw, hw_sum, eff, eff_sum) = evaluate_tiers(core, probes, &cfg);
        assert_eq!(eff, BootvineTier::Basic);

        let report = CompatReport {
            lang: UiLang::En,
            meta: SystemMetadata::default(),
            core,
            probes,
            checks: Vec::new(),
            hardware_tier: hw,
            hardware_summary: hw_sum,
            effective_tier: eff,
            effective_summary: eff_sum,
        };
        let json = format_json_report(&report, &cfg);
        assert!(json.contains("\"effective_tier\": \"basic\""));
        assert!(json.contains("\"enable_kmsg\": true"));
        assert!(json.contains("\"enable_logcat\": true"));
        assert!(json.contains("\"enable_vendor_probe\": true"));
        assert!(json.contains("\"pin_timeline\": true"));
    }

    #[test]
    fn blast_layer_threshold_starts_at_android_12_sdk_31() {
        assert_eq!(graphics_layer_tag(29), "Legacy");
        assert_eq!(graphics_layer_tag(30), "Legacy");
        assert_eq!(graphics_layer_tag(31), "BLAST");
        assert_eq!(graphics_layer_tag(33), "BLAST");
        assert_eq!(graphics_layer_tag(36), "BLAST");
    }

    #[test]
    fn parses_drm_mode_suffixes_and_deduplicates_rotated_physical_sizes() {
        assert_eq!(parse_res_pair("1080x2400p60"), Some((1080, 2400)));
        assert_eq!(parse_res_pair("1920x1080i"), Some((1920, 1080)));
        assert_eq!(parse_res_pair("1440x3168@120"), Some((1440, 3168)));
        assert_eq!(parse_res_pair("1080x2400-60"), Some((1080, 2400)));
        assert_eq!(parse_res_pair("1080x2400bogus"), None);

        let rotated_wm = "Physical size: 1600x2560\nOverride size: 2560x1600\n";
        let modes = collect_device_display_modes(Some(rotated_wm), &[], None);
        assert_eq!(modes, vec!["2560x1600"]);

        let drm_with_suffixes = vec!["1080x2400p60".to_owned(), "1440x3200-120".to_owned()];
        let modes2 = collect_device_display_modes(None, &drm_with_suffixes, None);
        assert_eq!(modes2, vec!["1080x2400", "1440x3200"]);

        // Rotated portrait DSI panel on landscape tablet must not emit fake "(native 1600x2560)"
        assert_eq!(
            detect_display_resolution_with_orientation(
                UiLang::En,
                Some(rotated_wm),
                &[],
                None,
                false
            ),
            "2560x1600"
        );

        // True resolution scaling override keeps native physical tag
        let scaled_wm = "Physical size: 1440x3168\nOverride size: 1080x2376\n";
        assert_eq!(
            detect_display_resolution_with_orientation(
                UiLang::En,
                Some(scaled_wm),
                &[],
                None,
                false
            ),
            "1080x2376 (native 1440x3168)"
        );

        // Portrait DSI tablet detected via ro.surface_flinger.primary_display_orientation=ORIENTATION_90
        let tablet_props = "[ro.surface_flinger.primary_display_orientation]: [ORIENTATION_90]\n";
        assert!(has_installed_quarter_turn(tablet_props));
        let tablet_drm = vec!["1600x2560p120".to_owned(), "1200x1920p60".to_owned()];
        assert_eq!(
            detect_display_resolution_with_orientation(UiLang::ZhCn, None, &tablet_drm, None, true),
            "2560x1600"
        );
        assert_eq!(
            collect_device_display_modes_with_orientation(None, &tablet_drm, None, true),
            vec!["2560x1600", "1920x1200"]
        );

        // Live dumpsys display logical viewport overrides unrotated Physical size on rotated tablets/phones
        let live_dumpsys = concat!(
            "  LogicalDisplay: id=0\n",
            "    mBaseDisplayInfo=DisplayInfo{\"Built-in Screen\", displayId 0, real 1600 x 2560, rotation 0}\n",
            "    mOverrideDisplayInfo=DisplayInfo{\"Built-in Screen\", displayId 0, real 2560 x 1600, rotation 1}\n",
            "  LogicalDisplay: id=2\n",
            "    mOverrideDisplayInfo=DisplayInfo{\"External\", displayId 2, type EXTERNAL, real 3840 x 2160}\n",
        );
        let unrotated_tablet_wm = "Physical size: 1600x2560\n";
        assert_eq!(
            detect_display_resolution_with_orientation(
                UiLang::En,
                Some(unrotated_tablet_wm),
                &tablet_drm,
                Some(live_dumpsys),
                false
            ),
            "2560x1600"
        );
        assert_eq!(
            collect_device_display_modes_with_orientation(
                Some(unrotated_tablet_wm),
                &tablet_drm,
                Some(live_dumpsys),
                false
            ),
            vec!["2560x1600", "1920x1200"]
        );
    }

    #[test]
    fn skips_disconnected_drm_connectors_and_scans_200_dmesg_lines() {
        use std::process::id as current_pid;

        let temp_root = env::temp_dir().join(format!("bootvine-drm-test-{}", current_pid()));
        let _ = fs::remove_dir_all(&temp_root);
        let disc = temp_root.join("card0-HDMI-A-1");
        let conn = temp_root.join("card0-DSI-1");
        fs::create_dir_all(&disc).expect("create disconnected dir");
        fs::create_dir_all(&conn).expect("create connected dir");
        fs::write(disc.join("status"), "disconnected\n").expect("write status");
        fs::write(disc.join("modes"), "1920x1080p60\n").expect("write modes");
        fs::write(conn.join("status"), "connected\n").expect("write status");
        fs::write(conn.join("modes"), "1080x2400p120\n").expect("write modes");

        let lines = collect_drm_modes_lines_from(&temp_root);
        let _ = fs::remove_dir_all(&temp_root);
        assert_eq!(lines, vec!["1080x2400p120"]);

        let mut dmesg = String::new();
        for idx in 0..40 {
            let _ = writeln!(dmesg, "header line {idx} without timestamp");
        }
        dmesg.push_str("<6>[    1.234567] init: init first stage started!\n");
        assert!(has_printk_timestamps(&dmesg, false));
    }

    #[test]
    fn android_release_anti_spoofing_rejects_masked_6_0_1_on_modern_sdk() {
        let masked_props = "[ro.build.version.release]: [6.0.1]\n";
        let resolved = resolve_android_release(masked_props, 35, |key| {
            if key == "ro.system.build.version.release" {
                Some("15\n".to_owned())
            } else {
                Some("6.0.1\n".to_owned())
            }
        });
        assert_eq!(resolved, "15");

        let legacy_resolved = resolve_android_release(masked_props, 23, |_| None);
        assert_eq!(legacy_resolved, "6.0.1");
    }

    #[test]
    fn json_report_sanitizes_non_finite_preview_speed_and_parses_combined_uname() {
        let mut cfg = FullAndroidConfig::default();
        cfg.android.preview_speed = f64::NAN;
        let report = CompatReport {
            lang: UiLang::En,
            meta: SystemMetadata::default(),
            core: CoreCapabilities::default(),
            probes: ProbeCapabilities::default(),
            checks: Vec::new(),
            hardware_tier: BootvineTier::Basic,
            hardware_summary: String::new(),
            effective_tier: BootvineTier::Basic,
            effective_summary: String::new(),
        };
        let json = format_json_report(&report, &cfg);
        assert!(json.contains("\"preview_speed\": 2.50"));
        assert!(!json.contains("\"preview_speed\": NaN"));

        cfg.android.preview_speed = f64::INFINITY;
        let json_inf = format_json_report(&report, &cfg);
        assert!(json_inf.contains("\"preview_speed\": 2.50"));
        assert!(!json_inf.contains("\"preview_speed\": inf"));

        cfg.android.preview_speed = f64::NEG_INFINITY;
        let json_neg_inf = format_json_report(&report, &cfg);
        assert!(json_neg_inf.contains("\"preview_speed\": 2.50"));
        assert!(!json_neg_inf.contains("\"preview_speed\": -inf"));

        assert_eq!(
            parse_uname_rm(Some("6.6.30-android15-8-g1234 aarch64\n")),
            ("aarch64".to_owned(), "6.6.30-android15-8-g1234".to_owned())
        );
    }

    #[test]
    fn empty_dmesg_log_falls_back_to_live_dmesg_command() {
        use std::process::id as current_pid;

        let temp_path = env::temp_dir().join(format!("bootvine-empty-dmesg-{}.log", current_pid()));
        fs::write(&temp_path, b"   \n").expect("write empty dmesg log");
        let sample = load_dmesg_sample(&temp_path, || {
            Some("<6>[    1.234567] init: init first stage started!\n".to_owned())
        });
        let _ = fs::remove_file(&temp_path);
        assert!(sample.contains("init first stage started"));

        let mut cfg = FullAndroidConfig::default();
        cfg.screen.timing.keep_final_frame_for = Duration::from_mins(25);
        let report = CompatReport {
            lang: UiLang::En,
            meta: SystemMetadata::default(),
            core: CoreCapabilities::default(),
            probes: ProbeCapabilities::default(),
            checks: Vec::new(),
            hardware_tier: BootvineTier::Basic,
            hardware_summary: String::new(),
            effective_tier: BootvineTier::Basic,
            effective_summary: String::new(),
        };
        let json = format_json_report(&report, &cfg);
        assert!(json.contains("\"keep_final_ms\": 60000"));
        assert!(json.contains("\"module_version\": \"unknown\","));
        assert_eq!(
            parse_module_prop_version("id=bootvine\nversion=v0.2.7\nversionCode=270\n"),
            Some("v0.2.7".to_owned())
        );
        assert_eq!(
            parse_module_prop_version("# comment\nversion = 0.2.8 \n"),
            Some("v0.2.8".to_owned())
        );
    }
}
