use std::{fs, path::Path, process::Command, time::Duration};

use bootvine_screen::{
    boot_view::PanelOptions,
    screen_settings::{
        color_scheme::{
            ColorChoice, Colors, FailureColors, FooterColors, HeaderColors, PasswordColors,
            StageColors, TimelineColors, TreeColors,
        },
        config_file::{Config, Timing},
        font_glyphs::Glyphs,
    },
};
use ratatui_core::style::Color;
use serde::{Deserialize, Serialize};
use toml::{Table, Value};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum EditionMode {
    #[default]
    Auto,
    Full,
    Advanced,
    Basic,
}

impl EditionMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Full => "full",
            Self::Advanced => "advanced",
            Self::Basic => "basic",
        }
    }
}

pub const DEFAULT_MONET_RGB: (u8, u8, u8) = (0x4f, 0x63, 0xac);

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ThemePreset {
    #[default]
    TokyoNight,
    #[serde(alias = "monet-auto")]
    Monet,
    CatppuccinMocha,
    GruvboxDark,
    Nord,
    OledMono,
    PhosphorGreen,
    AmberCrt,
    Custom,
}

impl ThemePreset {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::TokyoNight => "tokyo-night",
            Self::Monet => "monet",
            Self::CatppuccinMocha => "catppuccin-mocha",
            Self::GruvboxDark => "gruvbox-dark",
            Self::Nord => "nord",
            Self::OledMono => "oled-mono",
            Self::PhosphorGreen => "phosphor-green",
            Self::AmberCrt => "amber-crt",
            Self::Custom => "custom",
        }
    }

    #[must_use]
    pub fn palette(self) -> Colors {
        self.palette_with_monet(DEFAULT_MONET_RGB)
    }

    #[must_use]
    pub fn palette_with_monet(self, monet_rgb: (u8, u8, u8)) -> Colors {
        match self {
            Self::TokyoNight | Self::Custom => Colors::tokyo_night(),
            Self::Monet => build_monet_colors(monet_rgb),
            Self::CatppuccinMocha => build_palette(PaletteSeed {
                bg: Color::Rgb(0x1e, 0x1e, 0x2e),
                fg: Color::Rgb(0xcd, 0xd6, 0xf4),
                soft_fg: Color::Rgb(0xa6, 0xad, 0xc8),
                muted: Color::Rgb(0x6c, 0x70, 0x86),
                line: Color::Rgb(0x45, 0x47, 0x5a),
                primary: Color::Rgb(0x89, 0xb4, 0xfa),
                secondary: Color::Rgb(0xcb, 0xa6, 0xf7),
                accent: Color::Rgb(0x89, 0xdc, 0xeb),
                teal: Color::Rgb(0x94, 0xe2, 0xd5),
                ok: Color::Rgb(0xa6, 0xe3, 0xa1),
                warn: Color::Rgb(0xfa, 0xb3, 0x87),
                err: Color::Rgb(0xf3, 0x8b, 0xa8),
            }),
            Self::GruvboxDark => build_palette(PaletteSeed {
                bg: Color::Rgb(0x1d, 0x20, 0x21),
                fg: Color::Rgb(0xeb, 0xdb, 0xb2),
                soft_fg: Color::Rgb(0xd5, 0xc4, 0xa1),
                muted: Color::Rgb(0x92, 0x83, 0x74),
                line: Color::Rgb(0x50, 0x49, 0x45),
                primary: Color::Rgb(0x83, 0xa5, 0x98),
                secondary: Color::Rgb(0xd3, 0x86, 0x9b),
                accent: Color::Rgb(0xfa, 0xbd, 0x2f),
                teal: Color::Rgb(0x8e, 0xc0, 0x7c),
                ok: Color::Rgb(0xb8, 0xbb, 0x26),
                warn: Color::Rgb(0xfe, 0x80, 0x19),
                err: Color::Rgb(0xfb, 0x49, 0x34),
            }),
            Self::Nord => build_palette(PaletteSeed {
                bg: Color::Rgb(0x2e, 0x34, 0x40),
                fg: Color::Rgb(0xec, 0xef, 0xf4),
                soft_fg: Color::Rgb(0xd8, 0xde, 0xe9),
                muted: Color::Rgb(0x61, 0x6e, 0x88),
                line: Color::Rgb(0x43, 0x4c, 0x5e),
                primary: Color::Rgb(0x81, 0xa1, 0xc1),
                secondary: Color::Rgb(0xb4, 0x8e, 0xad),
                accent: Color::Rgb(0x88, 0xc0, 0xd0),
                teal: Color::Rgb(0x8f, 0xbc, 0xbb),
                ok: Color::Rgb(0xa3, 0xbe, 0x8c),
                warn: Color::Rgb(0xeb, 0xcb, 0x8b),
                err: Color::Rgb(0xbf, 0x61, 0x6a),
            }),
            Self::OledMono => build_palette(PaletteSeed {
                bg: Color::Rgb(0x00, 0x00, 0x00),
                fg: Color::Rgb(0xf4, 0xf4, 0xf6),
                soft_fg: Color::Rgb(0xb8, 0xb8, 0xc2),
                muted: Color::Rgb(0x68, 0x68, 0x73),
                line: Color::Rgb(0x30, 0x30, 0x38),
                primary: Color::Rgb(0xe4, 0xe4, 0xea),
                secondary: Color::Rgb(0xb4, 0xb4, 0xc0),
                accent: Color::Rgb(0xd4, 0xd4, 0xdc),
                teal: Color::Rgb(0x9e, 0x9e, 0xaa),
                ok: Color::Rgb(0xe8, 0xe8, 0xee),
                warn: Color::Rgb(0xff, 0xff, 0xff),
                err: Color::Rgb(0xff, 0x5c, 0x70),
            }),
            Self::PhosphorGreen => build_palette(PaletteSeed {
                bg: Color::Rgb(0x04, 0x12, 0x07),
                fg: Color::Rgb(0x7c, 0xff, 0x9b),
                soft_fg: Color::Rgb(0x52, 0xd6, 0x72),
                muted: Color::Rgb(0x28, 0x7a, 0x3e),
                line: Color::Rgb(0x16, 0x4a, 0x24),
                primary: Color::Rgb(0x4e, 0xf5, 0x7a),
                secondary: Color::Rgb(0x36, 0xc9, 0x5e),
                accent: Color::Rgb(0x9d, 0xff, 0xb3),
                teal: Color::Rgb(0x64, 0xe8, 0x89),
                ok: Color::Rgb(0x7c, 0xff, 0x9b),
                warn: Color::Rgb(0xd2, 0xff, 0x6e),
                err: Color::Rgb(0xff, 0x66, 0x66),
            }),
            Self::AmberCrt => build_palette(PaletteSeed {
                bg: Color::Rgb(0x16, 0x0c, 0x02),
                fg: Color::Rgb(0xff, 0xc8, 0x64),
                soft_fg: Color::Rgb(0xe0, 0xa2, 0x42),
                muted: Color::Rgb(0x8c, 0x5e, 0x1c),
                line: Color::Rgb(0x4d, 0x32, 0x0c),
                primary: Color::Rgb(0xff, 0xb6, 0x42),
                secondary: Color::Rgb(0xe8, 0x91, 0x25),
                accent: Color::Rgb(0xff, 0xdc, 0x8a),
                teal: Color::Rgb(0xf5, 0xa6, 0x38),
                ok: Color::Rgb(0xff, 0xc8, 0x64),
                warn: Color::Rgb(0xff, 0xe4, 0x9e),
                err: Color::Rgb(0xff, 0x5c, 0x40),
            }),
        }
    }
}

#[derive(Clone, Copy)]
struct PaletteSeed {
    bg: Color,
    fg: Color,
    soft_fg: Color,
    muted: Color,
    line: Color,
    primary: Color,
    secondary: Color,
    accent: Color,
    teal: Color,
    ok: Color,
    warn: Color,
    err: Color,
}

const fn build_palette(s: PaletteSeed) -> Colors {
    Colors {
        header: HeaderColors {
            origin: s.fg,
            separators: s.muted,
            total_time: s.fg,
            segment_text: s.bg,
            host_background: s.primary,
            system_background: s.secondary,
            generation_background: s.accent,
            kernel_background: s.teal,
        },
        stages: StageColors {
            branches: s.muted,
            finished_label: s.soft_fg,
            finished_time: s.ok,
            unit_count: s.muted,
            failed_count: s.err,
            current: s.secondary,
        },
        tree: TreeColors {
            branches: s.muted,
            columns: s.muted,
            target: s.accent,
            current_stage: s.secondary,
            reached_stage: s.ok,
            running_unit: s.fg,
            running_marker: s.warn,
            waiting_unit: s.soft_fg,
            waiting_marker: s.primary,
            finished_unit: s.muted,
            finished_marker: s.ok,
            failed_unit: s.err,
            overflow: s.muted,
        },
        timeline: TimelineColors {
            rule: s.line,
            title: s.primary,
            axis: s.muted,
            milestone: s.teal,
            finished: s.ok,
            finished_label: s.soft_fg,
            failed: s.err,
            queued_bar: s.muted,
            running: s.warn,
            running_label: s.fg,
        },
        failures: FailureColors {
            rule: s.line,
            title: s.err,
            unit: s.err,
            reason: s.fg,
            log: s.soft_fg,
            overflow: s.muted,
        },
        footer: FooterColors {
            rule: s.line,
            done: s.ok,
            running: s.warn,
            waiting: s.primary,
            failed: s.err,
            no_failures: s.muted,
        },
        password: PasswordColors {
            frame: s.secondary,
            message: s.fg,
            hint: s.muted,
            checking: s.soft_fg,
            rejected: s.err,
            backdrop: s.line,
        },
    }
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn parse_six_hex_bytes(six: &[u8]) -> Option<(u8, u8, u8)> {
    if six.len() != 6 {
        return None;
    }
    let r = (hex_nibble(six[0])? << 4) | hex_nibble(six[1])?;
    let g = (hex_nibble(six[2])? << 4) | hex_nibble(six[3])?;
    let b = (hex_nibble(six[4])? << 4) | hex_nibble(six[5])?;
    Some((r, g, b))
}

#[must_use]
pub fn parse_hex_rgb(raw: &str) -> Option<(u8, u8, u8)> {
    let trimmed = raw.trim().trim_start_matches('#');
    let bytes = trimmed.as_bytes();
    match bytes.len() {
        6 => parse_six_hex_bytes(bytes),
        8 => parse_six_hex_bytes(&bytes[2..8]),
        _ => None,
    }
}

#[must_use]
pub fn format_rgb_hex(rgb: (u8, u8, u8)) -> String {
    format!("#{0:02x}{1:02x}{2:02x}", rgb.0, rgb.1, rgb.2)
}

#[must_use]
pub fn extract_monet_rgb_from_bytes(bytes: &[u8]) -> Option<(u8, u8, u8)> {
    const KEYS: [&[u8]; 2] = [
        b"android.theme.customization.system_palette",
        b"android.theme.customization.accent_color",
    ];
    for key in KEYS {
        if bytes.len() <= key.len() {
            continue;
        }
        for (idx, window) in bytes.windows(key.len()).enumerate() {
            if window != key {
                continue;
            }
            let start = idx + key.len();
            let end = (start + 64).min(bytes.len());
            let tail = &bytes[start..end];
            let mut run_start: Option<usize> = None;
            for (offset, &ch) in tail.iter().enumerate() {
                if ch.is_ascii_hexdigit() {
                    if run_start.is_none() {
                        run_start = Some(offset);
                    }
                } else if let Some(s_idx) = run_start {
                    let hex_slice = &tail[s_idx..offset];
                    if hex_slice.len() == 6 {
                        return parse_six_hex_bytes(hex_slice);
                    }
                    if hex_slice.len() == 8 {
                        return parse_six_hex_bytes(&hex_slice[2..8]);
                    }
                    run_start = None;
                }
            }
            if let Some(s_idx) = run_start {
                let hex_slice = &tail[s_idx..];
                if hex_slice.len() == 6 {
                    return parse_six_hex_bytes(hex_slice);
                }
                if hex_slice.len() == 8 {
                    return parse_six_hex_bytes(&hex_slice[2..8]);
                }
            }
        }
    }
    None
}

#[must_use]
pub fn probe_system_monet_rgb(allow_settings_cmd: bool) -> Option<(u8, u8, u8)> {
    for candidate in [
        "/data/system/users/0/settings_secure.xml",
        "/data/system_de/0/settings_secure.xml",
    ] {
        if let Ok(bytes) = fs::read(candidate)
            && let Some(rgb) = extract_monet_rgb_from_bytes(&bytes)
        {
            return Some(rgb);
        }
    }
    if allow_settings_cmd
        && let Ok(out) = Command::new("/system/bin/settings")
            .args(["get", "secure", "theme_customization_overlay_packages"])
            .output()
        && let Some(rgb) = extract_monet_rgb_from_bytes(&out.stdout)
    {
        return Some(rgb);
    }
    None
}

fn rgb_to_hsl(red: u8, green: u8, blue: u8) -> (f64, f64, f64) {
    let rf = f64::from(red) / 255.0;
    let gf = f64::from(green) / 255.0;
    let bf = f64::from(blue) / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let light = f64::midpoint(max, min);
    let delta = max - min;
    if delta <= 1e-6 {
        return (0.0, 0.0, light * 100.0);
    }
    let sat = if light > 0.5 {
        delta / (2.0 - max - min)
    } else {
        delta / (max + min)
    };
    let hue = if (max - rf).abs() <= 1e-6 {
        let seg = (gf - bf) / delta;
        (if gf < bf { seg + 6.0 } else { seg }) * 60.0
    } else if (max - gf).abs() <= 1e-6 {
        ((bf - rf) / delta + 2.0) * 60.0
    } else {
        ((rf - gf) / delta + 4.0) * 60.0
    };
    (hue.rem_euclid(360.0), sat * 100.0, light * 100.0)
}

fn hsl_color(raw_hue: f64, s_pct: f64, l_pct: f64) -> Color {
    let hue = raw_hue.rem_euclid(360.0);
    let sat = (s_pct / 100.0).clamp(0.0, 1.0);
    let light = (l_pct / 100.0).clamp(0.0, 1.0);
    let chroma = (1.0 - (2.0 * light - 1.0).abs()) * sat;
    let second = chroma * (1.0 - ((hue / 60.0) % 2.0 - 1.0).abs());
    let offset = light - chroma / 2.0;
    let (r1, g1, b1) = if hue < 60.0 {
        (chroma, second, 0.0)
    } else if hue < 120.0 {
        (second, chroma, 0.0)
    } else if hue < 180.0 {
        (0.0, chroma, second)
    } else if hue < 240.0 {
        (0.0, second, chroma)
    } else if hue < 300.0 {
        (second, 0.0, chroma)
    } else {
        (chroma, 0.0, second)
    };
    let to_u8 = |val: f64| -> u8 {
        let scaled = ((val + offset) * 255.0).clamp(0.0, 255.0).round();
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "channel is clamped to 0.0..=255.0 before rounding"
        )]
        let byte = scaled as u8;
        byte
    };
    Color::Rgb(to_u8(r1), to_u8(g1), to_u8(b1))
}

fn harmonize_hue(design_hue: f64, seed_hue: f64, amount: f64, max_shift: f64) -> f64 {
    let diff = (seed_hue - design_hue + 540.0).rem_euclid(360.0) - 180.0;
    (design_hue + (diff * amount).clamp(-max_shift, max_shift)).rem_euclid(360.0)
}

#[must_use]
pub fn build_monet_colors(rgb: (u8, u8, u8)) -> Colors {
    let (h, s, _) = rgb_to_hsl(rgb.0, rgb.1, rgb.2);
    let (p_sat, s_sat, n_sat, ok_sat, warn_sat, err_sat) = if s < 8.0 {
        (12.0, 10.0, 4.0, 46.0, 68.0, 68.0)
    } else {
        let ps = (s + 16.0).clamp(54.0, 86.0);
        let ss = (ps * 0.86).clamp(44.0, 78.0);
        let ns = (ps * 0.22).clamp(10.0, 20.0);
        (ps, ss, ns, 62.0, 86.0, 82.0)
    };

    let sec_hue = (h + 44.0).rem_euclid(360.0);
    let acc_hue = (h - 28.0).rem_euclid(360.0);
    let teal_hue = harmonize_hue(176.0, h, 0.28, 28.0);
    let ok_hue = harmonize_hue(136.0, h, 0.20, 20.0);
    let warn_hue = harmonize_hue(32.0, h, 0.20, 20.0);
    let err_hue = harmonize_hue(350.0, h, 0.18, 18.0);

    build_palette(PaletteSeed {
        bg: hsl_color(h, n_sat, 7.0),
        fg: hsl_color(h, n_sat, 91.0),
        soft_fg: hsl_color(h, n_sat + 4.0, 74.0),
        muted: hsl_color(h, n_sat + 6.0, 47.0),
        line: hsl_color(h, n_sat + 6.0, 27.0),
        primary: hsl_color(h, p_sat, 76.0),
        secondary: hsl_color(sec_hue, s_sat, 77.0),
        accent: hsl_color(acc_hue, p_sat, 78.0),
        teal: hsl_color(teal_hue, (p_sat * 0.78).clamp(38.0, 68.0), 73.0),
        ok: hsl_color(ok_hue, ok_sat, 72.0),
        warn: hsl_color(warn_hue, warn_sat, 74.0),
        err: hsl_color(err_hue, err_sat, 73.0),
    })
}

const CONSOLE_GLYPHS: &str =
    "•‼←↑→↓↔↕↨√×…∟≈≤≥⌂⌠⌡─│┌┐└┘├┤┬┴┼═║╒╔╗╘╙╚╛╝╞╟╠╡╣╦╧╨╩╪╬▀▄█▏▎▍▌▋▊▉▐░▒▓■▬▲▶►▼◀◄◆○◘◙☺☻☼♀♂♠♣♥♦♪♫♬·";

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum DisplayStyle {
    #[default]
    Kmscon,
    #[serde(alias = "vt", alias = "kernel-console")]
    Console,
}

impl DisplayStyle {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Kmscon => "kmscon",
            Self::Console => "console",
        }
    }

    #[must_use]
    pub fn glyphs(self, nerd_icons: bool) -> Glyphs {
        match self {
            Self::Console => {
                Glyphs::fitting(|symbol| symbol.is_ascii() || CONSOLE_GLYPHS.contains(symbol))
            }
            Self::Kmscon => {
                if nerd_icons {
                    Glyphs::fitting(|_| true)
                } else {
                    Glyphs::default()
                }
            }
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum IconMode {
    #[default]
    Auto,
    Always,
    Never,
}

impl IconMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Always => "always",
            Self::Never => "never",
        }
    }

    #[must_use]
    pub const fn resolve(self, surface_detected_nerd: bool) -> bool {
        match self {
            Self::Auto => surface_detected_nerd,
            Self::Always => true,
            Self::Never => false,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case")]
pub struct SourceToggles {
    pub enable_kmsg: bool,
    pub enable_logcat: bool,
    pub enable_vendor_probe: bool,
}

impl Default for SourceToggles {
    fn default() -> Self {
        Self {
            enable_kmsg: true,
            enable_logcat: true,
            enable_vendor_probe: true,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case")]
pub struct OriginOverrides {
    pub show_root_modules: bool,
    pub hide_kernel_suffix: bool,
    pub custom_host: String,
    pub custom_system: String,
}

impl Default for OriginOverrides {
    fn default() -> Self {
        Self {
            show_root_modules: true,
            hide_kernel_suffix: true,
            custom_host: String::new(),
            custom_system: String::new(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(default, rename_all = "kebab-case")]
pub struct AndroidRuntimeConfig {
    pub enabled_on_boot: bool,
    pub edition_mode: EditionMode,
    pub fps: u32,
    pub preview_speed: f64,
    pub max_live_seconds: u64,
    pub sf_wait_seconds: u64,
    #[serde(flatten)]
    pub sources: SourceToggles,
    #[serde(flatten)]
    pub origin: OriginOverrides,
    pub extra_daemons: Vec<String>,
    pub ignored_failures: Vec<String>,
}

impl Default for AndroidRuntimeConfig {
    fn default() -> Self {
        Self {
            enabled_on_boot: true,
            edition_mode: EditionMode::Auto,
            fps: 60,
            preview_speed: 2.5,
            max_live_seconds: 90,
            sf_wait_seconds: 35,
            sources: SourceToggles::default(),
            origin: OriginOverrides::default(),
            extra_daemons: Vec::new(),
            ignored_failures: vec![
                "wifisar".to_owned(),
                "catSuspendMode".to_owned(),
                "dump_mem_info".to_owned(),
            ],
        }
    }
}

impl AndroidRuntimeConfig {
    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.fps = self.fps.clamp(15, 120);
        if !self.preview_speed.is_finite() {
            self.preview_speed = 2.5;
        }
        self.preview_speed = self.preview_speed.clamp(0.5, 8.0);
        self.max_live_seconds = self.max_live_seconds.clamp(20, 300);
        self.sf_wait_seconds = self.sf_wait_seconds.clamp(10, 90);
        if matches!(self.edition_mode, EditionMode::Basic) {
            self.sources.enable_kmsg = false;
            self.sources.enable_logcat = false;
            self.sources.enable_vendor_probe = false;
        } else if matches!(self.edition_mode, EditionMode::Advanced) {
            self.sources.enable_vendor_probe = false;
        }
        self
    }

    #[must_use]
    pub fn frame_interval(&self) -> Duration {
        let fps = u64::from(self.fps.clamp(15, 120));
        Duration::from_millis((1000 / fps).max(8))
    }

    #[must_use]
    pub fn preview_speed_ratio(&self) -> (u32, u32) {
        let clamped = self.preview_speed.clamp(0.5, 8.0);
        let scaled = (clamped * 100.0).round();
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "clamped to 50.0..=800.0 before rounding"
        )]
        let numerator = (scaled as u32).clamp(50, 800);
        (numerator, 100)
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ColumnLayout {
    #[default]
    Auto,
    Compact,
    Multi,
}

impl ColumnLayout {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Compact => "compact",
            Self::Multi => "multi",
        }
    }

    #[must_use]
    pub const fn use_compact_for_width(self, cols: u16) -> bool {
        match self {
            Self::Auto => cols < 92,
            Self::Compact => true,
            Self::Multi => false,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case")]
pub struct DisplayConfig {
    pub theme: ThemePreset,
    pub style: DisplayStyle,
    pub monet_seed: String,
    pub columns: u16,
    pub column_layout: ColumnLayout,
    pub pad_top: u16,
    pub pad_bottom: u16,
    pub pad_x: u16,
    pub line_height_percent: u16,
    pub nerd_icons: IconMode,
    pub bg_opacity: u8,
    pub fade_out_ms: u16,
}

impl Default for DisplayConfig {
    fn default() -> Self {
        Self {
            theme: ThemePreset::TokyoNight,
            style: DisplayStyle::Kmscon,
            monet_seed: String::new(),
            columns: 68,
            column_layout: ColumnLayout::Auto,
            pad_top: 0,
            pad_bottom: 0,
            pad_x: 0,
            line_height_percent: 104,
            nerd_icons: IconMode::Auto,
            bg_opacity: 100,
            fade_out_ms: 420,
        }
    }
}

impl DisplayConfig {
    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.monet_seed = parse_hex_rgb(&self.monet_seed).map_or_else(String::new, format_rgb_hex);
        self.columns = self.columns.clamp(44, 128);
        self.pad_top = self.pad_top.min(400);
        self.pad_bottom = self.pad_bottom.min(400);
        self.pad_x = self.pad_x.min(240);
        self.line_height_percent = self.line_height_percent.clamp(92, 150);
        self.bg_opacity = self.bg_opacity.clamp(35, 100);
        self.fade_out_ms = self.fade_out_ms.min(2500);
        self
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case")]
pub struct PanelConfig {
    pub show_timeline: bool,
    pub max_timeline_runs: usize,
    pub show_failures: bool,
}

impl Default for PanelConfig {
    fn default() -> Self {
        Self {
            show_timeline: true,
            max_timeline_runs: 5,
            show_failures: true,
        }
    }
}

impl PanelConfig {
    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.max_timeline_runs = self.max_timeline_runs.clamp(1, 12);
        self
    }

    #[must_use]
    pub const fn to_panel_options(self, compact_columns: bool) -> PanelOptions {
        PanelOptions {
            show_timeline: self.show_timeline,
            max_timeline_runs: self.max_timeline_runs,
            show_failures: self.show_failures,
            compact_columns,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FullAndroidConfig {
    pub screen: Config,
    pub android: AndroidRuntimeConfig,
    pub display: DisplayConfig,
    pub panels: PanelConfig,
}

impl Default for FullAndroidConfig {
    fn default() -> Self {
        Self {
            screen: default_android_screen_config(),
            android: AndroidRuntimeConfig::default(),
            display: DisplayConfig::default(),
            panels: PanelConfig::default(),
        }
    }
}

impl FullAndroidConfig {
    #[must_use]
    pub fn load_from_path(path: &Path) -> Self {
        let Ok(raw_text) = fs::read_to_string(path) else {
            return Self::default();
        };
        Self::parse_toml_str(&raw_text)
    }

    #[must_use]
    pub fn parse_toml_str(raw_text: &str) -> Self {
        let Ok(mut root_table) = raw_text.parse::<Table>() else {
            return Self::default();
        };

        let android = root_table
            .remove("android")
            .and_then(|val| val.try_into::<AndroidRuntimeConfig>().ok())
            .unwrap_or_default()
            .sanitized();

        let display = root_table
            .remove("display")
            .and_then(|val| val.try_into::<DisplayConfig>().ok())
            .unwrap_or_default()
            .sanitized();

        let panels = root_table
            .remove("panels")
            .and_then(|val| val.try_into::<PanelConfig>().ok())
            .unwrap_or_default()
            .sanitized();

        let mut screen_only = Table::new();
        if let Some(timing_val) = root_table.remove("timing") {
            let mut merged_timing = default_timing_table();
            if let Value::Table(user_timing) = timing_val {
                for (k, v) in user_timing {
                    merged_timing.insert(k, v);
                }
            }
            screen_only.insert("timing".to_owned(), Value::Table(merged_timing));
        } else {
            screen_only.insert("timing".to_owned(), Value::Table(default_timing_table()));
        }
        if let Some(colors_val) = root_table.remove("colors") {
            screen_only.insert("colors".to_owned(), colors_val);
        }

        let screen = toml::to_string(&screen_only)
            .ok()
            .and_then(|serialized| serialized.parse::<Config>().ok())
            .unwrap_or_else(default_android_screen_config);

        Self {
            screen,
            android,
            display,
            panels,
        }
    }

    #[must_use]
    pub fn resolved_colors(&self) -> Colors {
        self.resolved_colors_with_monet(None)
    }

    #[must_use]
    pub fn resolved_colors_with_monet(&self, detected_monet: Option<(u8, u8, u8)>) -> Colors {
        match &self.screen.colors {
            ColorChoice::Configured(explicit) => **explicit,
            ColorChoice::Automatic => {
                let fallback_rgb = detected_monet
                    .or_else(|| parse_hex_rgb(&self.display.monet_seed))
                    .unwrap_or(DEFAULT_MONET_RGB);
                self.display.theme.palette_with_monet(fallback_rgb)
            }
        }
    }
}

fn default_timing_table() -> Table {
    let mut t = Table::new();
    t.insert(
        "keep-finished-units-for".to_owned(),
        Value::String("1600ms".to_owned()),
    );
    t.insert(
        "hide-runs-shorter-than".to_owned(),
        Value::String("250ms".to_owned()),
    );
    t.insert(
        "keep-final-frame-for".to_owned(),
        Value::String("2s".to_owned()),
    );
    t.insert(
        "wait-for-display-manager".to_owned(),
        Value::String("5s".to_owned()),
    );
    t
}

fn default_android_screen_config() -> Config {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_legacy_timing_only_toml_and_applies_android_defaults() {
        let legacy = r#"
[timing]
keep-finished-units-for = "1200ms"
keep-final-frame-for = "3s"
"#;
        let parsed = FullAndroidConfig::parse_toml_str(legacy);
        assert_eq!(
            parsed.screen.timing.keep_finished_units_for,
            Duration::from_millis(1200)
        );
        assert_eq!(
            parsed.screen.timing.hide_runs_shorter_than,
            Duration::from_millis(250)
        );
        assert_eq!(
            parsed.screen.timing.keep_final_frame_for,
            Duration::from_secs(3)
        );
        assert_eq!(parsed.display.columns, 68);
        assert_eq!(parsed.display.column_layout, ColumnLayout::Auto);
        assert!(parsed.android.enabled_on_boot);
    }

    #[test]
    fn parses_extended_webui_toml_and_clamps_bounds() {
        let extended = r#"
[timing]
keep-finished-units-for = "1800ms"

[android]
enabled-on-boot = true
edition-mode = "advanced"
fps = 240
preview-speed = 4.0
enable-kmsg = true
custom-host = "My Phone"

[display]
theme = "catppuccin-mocha"
columns = 88
pad-top = 96
bg-opacity = 90
fade-out-ms = 600

[panels]
show-timeline = true
max-timeline-runs = 8
show-failures = false
"#;
        let parsed = FullAndroidConfig::parse_toml_str(extended);
        assert_eq!(parsed.android.fps, 120);
        assert!(!parsed.android.sources.enable_vendor_probe);
        assert_eq!(parsed.android.origin.custom_host, "My Phone");
        assert_eq!(parsed.display.theme, ThemePreset::CatppuccinMocha);
        assert_eq!(parsed.display.columns, 88);
        assert_eq!(parsed.display.pad_top, 96);
        assert_eq!(parsed.display.bg_opacity, 90);
        assert_eq!(parsed.panels.max_timeline_runs, 8);
        assert!(!parsed.panels.show_failures);
    }

    #[test]
    fn parses_monet_theme_and_extracts_system_palette_from_xml_and_json() {
        let monet_toml = r##"
[display]
theme = "monet"
monet-seed = "#FF2B7A5B"
"##;
        let parsed = FullAndroidConfig::parse_toml_str(monet_toml);
        assert_eq!(parsed.display.theme, ThemePreset::Monet);
        assert_eq!(parsed.display.monet_seed, "#2b7a5b");

        let alias_toml = "[display]\ntheme = \"monet-auto\"\n";
        assert_eq!(
            FullAndroidConfig::parse_toml_str(alias_toml).display.theme,
            ThemePreset::Monet
        );

        let json_bytes =
            br#"{"android.theme.customization.system_palette":"4f63ac","_applied_timestamp":1}"#;
        assert_eq!(
            extract_monet_rgb_from_bytes(json_bytes),
            Some((0x4f, 0x63, 0xac))
        );

        let xml_bytes = br#"<setting name="theme_customization_overlay_packages" value="{&quot;android.theme.customization.accent_color&quot;:&quot;ff2b7a5b&quot;}" />"#;
        assert_eq!(
            extract_monet_rgb_from_bytes(xml_bytes),
            Some((0x2b, 0x7a, 0x5b))
        );

        let emerald = parsed.resolved_colors_with_monet(None);
        let sakura = parsed.resolved_colors_with_monet(Some((0xd4, 0x58, 0x7a)));
        assert_ne!(
            emerald.header.host_background,
            sakura.header.host_background
        );
    }

    #[test]
    fn parses_display_styles_and_selects_distinct_glyph_profiles() {
        use bootvine_screen::screen_settings::font_glyphs::{PowerlineArrow, UnitMarkers};
        use ratatui_core::symbols::line;

        let default_cfg = FullAndroidConfig::default();
        assert_eq!(default_cfg.display.style, DisplayStyle::Kmscon);

        let console_cfg = FullAndroidConfig::parse_toml_str("[display]\nstyle = \"console\"\n");
        assert_eq!(console_cfg.display.style, DisplayStyle::Console);

        let alias_cfg = FullAndroidConfig::parse_toml_str("[display]\nstyle = \"vt\"\n");
        assert_eq!(alias_cfg.display.style, DisplayStyle::Console);

        let console_glyphs = DisplayStyle::Console.glyphs(true);
        assert_eq!(console_glyphs.unit_markers, UnitMarkers::Bracketed);
        assert_eq!(console_glyphs.powerline_arrow, PowerlineArrow::Missing);
        assert_eq!(console_glyphs.sum_mark, "");
        assert_eq!(console_glyphs.rule_corner, "─");
        assert_eq!(console_glyphs.bead, '■');
        assert_eq!(console_glyphs.waiting_bead, '·');
        assert_eq!(console_glyphs.stage_done_mark, '■');
        assert_eq!(
            (console_glyphs.stage_current, console_glyphs.stage_upcoming),
            ('◆', '○')
        );
        assert_eq!((console_glyphs.done, console_glyphs.failed), ('√', '×'));
        assert_eq!(console_glyphs.tree, &line::NORMAL);

        let kmscon_glyphs = DisplayStyle::Kmscon.glyphs(true);
        assert_eq!(
            kmscon_glyphs.powerline_arrow,
            PowerlineArrow::Covered('\u{e0b0}')
        );
        assert!(matches!(
            kmscon_glyphs.unit_markers,
            UnitMarkers::Bare { .. }
        ));
        assert_eq!(kmscon_glyphs.bead, '━');
        assert_eq!(kmscon_glyphs.rule_corner, "╭─");
        assert_eq!(kmscon_glyphs.sum_mark, "∑ ");
    }
}
