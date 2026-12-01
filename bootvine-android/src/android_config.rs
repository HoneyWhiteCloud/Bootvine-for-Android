use std::{fs, path::Path, time::Duration};

use bootvine_screen::{
    boot_view::PanelOptions,
    screen_settings::{
        color_scheme::{
            ColorChoice, Colors, FailureColors, FooterColors, HeaderColors, PasswordColors,
            StageColors, TimelineColors, TreeColors,
        },
        config_file::{Config, Timing},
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

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ThemePreset {
    #[default]
    TokyoNight,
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
        match self {
            Self::TokyoNight | Self::Custom => Colors::tokyo_night(),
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

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case")]
pub struct DisplayConfig {
    pub theme: ThemePreset,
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
        match &self.screen.colors {
            ColorChoice::Configured(explicit) => **explicit,
            ColorChoice::Automatic => self.display.theme.palette(),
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
}
