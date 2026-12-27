use std::{
    borrow::Cow,
    fs,
    io::{self, Read},
    path::Path,
    process::{ChildStdout, Command, Output, Stdio},
    str::from_utf8,
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use bootvine_screen::{
    boot_view::PanelOptions,
    screen_glyphs::Glyphs,
    screen_settings::{
        color_scheme::{
            Colors, FailureColors, FooterColors, HeaderColors, PALETTE_SLOTS, PasswordColors,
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

const TOKYO_NIGHT: Colors = build_palette(PaletteSeed {
    bg: Color::Rgb(0x1a, 0x1b, 0x26),
    fg: Color::Rgb(0xc0, 0xca, 0xf5),
    soft_fg: Color::Rgb(0xa9, 0xb1, 0xd6),
    muted: Color::Rgb(0x56, 0x5f, 0x89),
    line: Color::Rgb(0x41, 0x48, 0x68),
    primary: Color::Rgb(0x7a, 0xa2, 0xf7),
    secondary: Color::Rgb(0xbb, 0x9a, 0xf7),
    accent: Color::Rgb(0x7d, 0xcf, 0xff),
    teal: Color::Rgb(0x73, 0xda, 0xca),
    ok: Color::Rgb(0x9e, 0xce, 0x6a),
    warn: Color::Rgb(0xff, 0x9e, 0x64),
    err: Color::Rgb(0xf7, 0x76, 0x8e),
});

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
            Self::TokyoNight | Self::Custom => TOKYO_NIGHT,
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
            error_line: s.err,
            warning_line: s.warn,
            log: s.soft_fg,
            reason: s.muted,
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
    let trimmed = raw.trim();
    let stripped = trimmed.strip_prefix('#').unwrap_or(trimmed);
    let bytes = stripped.as_bytes();
    match bytes.len() {
        6 => parse_six_hex_bytes(bytes),
        8 => {
            hex_nibble(bytes[0])?;
            hex_nibble(bytes[1])?;
            parse_six_hex_bytes(&bytes[2..8])
        }
        _ => None,
    }
}

#[must_use]
pub fn format_rgb_hex(rgb: (u8, u8, u8)) -> String {
    format!("#{0:02x}{1:02x}{2:02x}", rgb.0, rgb.1, rgb.2)
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|win| win == needle)
}

fn extract_monet_value_after_key(after_key: &[u8]) -> Option<(u8, u8, u8)> {
    const NEXT_KEY_PREFIX: &[u8] = b"android.theme.customization";
    let capped = &after_key[..after_key.len().min(64)];
    let mut limit = capped
        .iter()
        .position(|&b| matches!(b, b'<' | b'>' | b'\0' | b'\n' | b'\r' | b'}' | b','))
        .unwrap_or(capped.len());
    if let Some(next_key_pos) = find_subslice(&capped[..limit], NEXT_KEY_PREFIX) {
        limit = next_key_pos;
    }
    let field_slice = &capped[..limit];
    let colon_pos = field_slice.iter().position(|&b| b == b':')?;
    let mut val = field_slice[colon_pos.checked_add(1)?..].trim_ascii();

    for quote in [b"&quot;".as_slice(), b"\\\"".as_slice(), b"\"".as_slice()] {
        if let Some(rest) = val.strip_prefix(quote) {
            let end = find_subslice(rest, quote).unwrap_or(rest.len());
            val = rest[..end].trim_ascii();
            break;
        }
    }

    if val.is_empty() || val.eq_ignore_ascii_case(b"null") {
        return None;
    }
    let hex = val
        .strip_prefix(b"#")
        .or_else(|| val.strip_prefix(b"0x"))
        .or_else(|| val.strip_prefix(b"0X"))
        .unwrap_or(val);
    match hex.len() {
        6 => parse_six_hex_bytes(hex),
        8 => {
            hex_nibble(hex[0])?;
            hex_nibble(hex[1])?;
            parse_six_hex_bytes(&hex[2..8])
        }
        _ => None,
    }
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
            let Some(start) = idx.checked_add(key.len()) else {
                continue;
            };
            if let Some(rgb) = extract_monet_value_after_key(&bytes[start..]) {
                return Some(rgb);
            }
        }
    }
    None
}

pub const DEFAULT_CMD_TIMEOUT: Duration = Duration::from_millis(2000);

#[must_use]
pub fn decode_utf8_lenient_cow(bytes: &[u8]) -> Cow<'_, str> {
    from_utf8(bytes).map_or_else(|_| Cow::Owned(decode_utf8_lenient(bytes)), Cow::Borrowed)
}

#[must_use]
pub fn decode_utf8_lenient(bytes: &[u8]) -> String {
    if let Ok(valid) = from_utf8(bytes) {
        return valid.to_owned();
    }
    let mut out = String::with_capacity(bytes.len());
    let mut rest = bytes;
    while !rest.is_empty() {
        match from_utf8(rest) {
            Ok(valid) => {
                out.push_str(valid);
                break;
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if let Ok(valid) = from_utf8(&rest[..valid_len]) {
                    out.push_str(valid);
                }
                out.push('\u{FFFD}');
                let remaining = rest.len().checked_sub(valid_len).unwrap_or(1);
                let skip = err.error_len().unwrap_or(remaining).max(1);
                let advance = valid_len.checked_add(skip).unwrap_or(rest.len());
                rest = &rest[advance.min(rest.len())..];
            }
        }
    }
    out
}

/// Upper bound of stdout bytes retained from a helper command (e.g. `getprop`, `dumpsys`).
const MAX_CMD_OUTPUT_BYTES: u64 = 4 * 1024 * 1024;
/// Bounded wait for the stdout reader thread once the child exited or was killed.
const CMD_READER_GRACE: Duration = Duration::from_millis(250);

fn spawn_capped_stdout_reader(mut stdout: ChildStdout) -> Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = (&mut stdout)
            .take(MAX_CMD_OUTPUT_BYTES)
            .read_to_end(&mut buf);
        // Keep draining so a chatty child never blocks on a full pipe.
        let _ = io::copy(&mut stdout, &mut io::sink());
        let _ = tx.send(buf);
    });
    rx
}

/// Runs a helper command with a hard deadline, capturing at most `MAX_CMD_OUTPUT_BYTES`
/// of stdout. Stderr is discarded (`Output::stderr` is always empty) so no extra reader
/// thread is spawned per call.
#[must_use]
pub fn run_command_with_timeout(program: &str, args: &[&str], timeout: Duration) -> Option<Output> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let stdout_rx = child.stdout.take().map(spawn_capped_stdout_reader);

    let deadline = Instant::now().checked_add(timeout);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if deadline.is_some_and(|limit| Instant::now() >= limit) {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    // Bounded wait: a grandchild inheriting the pipe must not wedge the caller.
    let stdout = stdout_rx.and_then(|rx| rx.recv_timeout(CMD_READER_GRACE).ok());
    let exit_status = status?;

    Some(Output {
        status: exit_status,
        stdout: stdout.unwrap_or_default(),
        stderr: Vec::new(),
    })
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
        && let Some(out) = run_command_with_timeout(
            "/system/bin/settings",
            &["get", "secure", "theme_customization_overlay_packages"],
            DEFAULT_CMD_TIMEOUT,
        )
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
            Self::Console => Glyphs::classic_console(),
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
            ignored_failures: Vec::new(),
        }
    }
}

impl AndroidRuntimeConfig {
    #[must_use]
    pub fn safe_preview_speed(&self) -> f64 {
        if self.preview_speed.is_finite() {
            self.preview_speed.clamp(0.5, 8.0)
        } else {
            2.5
        }
    }

    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.fps = self.fps.clamp(15, 120);
        self.preview_speed = self.safe_preview_speed();
        self.max_live_seconds = self.max_live_seconds.clamp(20, 300);
        self.sf_wait_seconds = self.sf_wait_seconds.clamp(10, 90);
        self
    }

    #[must_use]
    pub const fn effective_sources(&self) -> SourceToggles {
        match self.edition_mode {
            EditionMode::Auto | EditionMode::Full => self.sources,
            EditionMode::Advanced => SourceToggles {
                enable_kmsg: self.sources.enable_kmsg,
                enable_logcat: self.sources.enable_logcat,
                enable_vendor_probe: false,
            },
            EditionMode::Basic => SourceToggles {
                enable_kmsg: false,
                enable_logcat: false,
                enable_vendor_probe: false,
            },
        }
    }

    #[must_use]
    pub fn frame_interval(&self) -> Duration {
        let fps = u64::from(self.fps.clamp(15, 120));
        Duration::from_millis((1000 / fps).max(8))
    }

    #[must_use]
    pub fn preview_speed_ratio(&self) -> (u32, u32) {
        let clamped = self.safe_preview_speed();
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
pub enum DisplayOrientation {
    #[default]
    Auto,
    Portrait,
    Landscape,
}

impl DisplayOrientation {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Portrait => "portrait",
            Self::Landscape => "landscape",
        }
    }

    #[must_use]
    pub const fn resolve_size(self, raw_w: u32, raw_h: u32) -> (u32, u32) {
        let (min_dim, max_dim) = if raw_w <= raw_h {
            (raw_w, raw_h)
        } else {
            (raw_h, raw_w)
        };
        match self {
            Self::Auto => (raw_w, raw_h),
            Self::Portrait => (min_dim, max_dim),
            Self::Landscape => (max_dim, min_dim),
        }
    }
}

#[must_use]
pub fn compute_effective_columns(width: u32, height: u32, target_columns: u16) -> u16 {
    let clamped = target_columns.clamp(44, 128);
    if width == 0 || height == 0 {
        return clamped;
    }
    let aspect = f64::from(width) / f64::from(height);
    if aspect <= 0.75 {
        return clamped;
    }
    let boost = (1.0 + (aspect - 0.75) * 0.65).min(1.62);
    let scaled = (f64::from(clamped) * boost).round().clamp(44.0, 168.0);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "scaled column count is clamped to 44.0..=168.0 before rounding"
    )]
    let boosted = scaled as u16;
    boosted.max(clamped).min(168)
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
    pub orientation: DisplayOrientation,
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
            orientation: DisplayOrientation::Auto,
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
    pub pin_timeline: bool,
    pub max_timeline_runs: usize,
    pub show_failures: bool,
}

impl Default for PanelConfig {
    fn default() -> Self {
        Self {
            show_timeline: true,
            pin_timeline: true,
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
            pin_timeline: self.pin_timeline,
            max_timeline_runs: self.max_timeline_runs,
            show_failures: self.show_failures,
            compact_columns,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FullAndroidConfig {
    pub screen: Config,
    /// Android accepts named and RGB overrides alongside the platform-neutral slot config.
    pub custom_colors: Option<Box<Colors>>,
    pub android: AndroidRuntimeConfig,
    pub display: DisplayConfig,
    pub panels: PanelConfig,
}

impl Default for FullAndroidConfig {
    fn default() -> Self {
        Self {
            screen: default_android_screen_config(),
            custom_colors: None,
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
        let Ok(root_table) = raw_text.parse::<Table>() else {
            return Self::default();
        };

        let android = parse_android_section(root_table.get("android")).sanitized();
        let display = parse_display_section(root_table.get("display")).sanitized();
        let panels = parse_panels_section(root_table.get("panels")).sanitized();
        let timing = parse_timing_resilient(root_table.get("timing"));
        let (colors, custom_colors) = parse_colors_resilient(root_table.get("colors"));
        let screen = Config { colors, timing };

        Self {
            screen,
            custom_colors,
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
        if self.display.theme == ThemePreset::Custom
            && let Some(explicit) = &self.custom_colors
        {
            return **explicit;
        }
        let seed_rgb = parse_hex_rgb(&self.display.monet_seed)
            .or(detected_monet)
            .unwrap_or(DEFAULT_MONET_RGB);
        self.display.theme.palette_with_monet(seed_rgb)
    }
}

fn parse_field<T: for<'de> Deserialize<'de>>(table: &Table, key: &str, default: T) -> T {
    table
        .get(key)
        .cloned()
        .and_then(|val| val.try_into::<T>().ok())
        .unwrap_or(default)
}

fn parse_f64_field(table: &Table, key: &str, default: f64) -> f64 {
    match table.get(key) {
        Some(Value::Float(val)) => *val,
        Some(Value::Integer(val)) => {
            #[expect(
                clippy::cast_precision_loss,
                reason = "TOML integer preview-speed values are clamped to 0.5..=8.0"
            )]
            let num = *val as f64;
            num
        }
        _ => default,
    }
}

fn parse_android_section(section: Option<&Value>) -> AndroidRuntimeConfig {
    let defaults = AndroidRuntimeConfig::default();
    let Some(Value::Table(table)) = section else {
        return defaults;
    };
    AndroidRuntimeConfig {
        enabled_on_boot: parse_field(table, "enabled-on-boot", defaults.enabled_on_boot),
        edition_mode: parse_field(table, "edition-mode", defaults.edition_mode),
        fps: parse_field(table, "fps", defaults.fps),
        preview_speed: parse_f64_field(table, "preview-speed", defaults.preview_speed),
        max_live_seconds: parse_field(table, "max-live-seconds", defaults.max_live_seconds),
        sf_wait_seconds: parse_field(table, "sf-wait-seconds", defaults.sf_wait_seconds),
        sources: SourceToggles {
            enable_kmsg: parse_field(table, "enable-kmsg", defaults.sources.enable_kmsg),
            enable_logcat: parse_field(table, "enable-logcat", defaults.sources.enable_logcat),
            enable_vendor_probe: parse_field(
                table,
                "enable-vendor-probe",
                defaults.sources.enable_vendor_probe,
            ),
        },
        origin: OriginOverrides {
            show_root_modules: parse_field(
                table,
                "show-root-modules",
                defaults.origin.show_root_modules,
            ),
            hide_kernel_suffix: parse_field(
                table,
                "hide-kernel-suffix",
                defaults.origin.hide_kernel_suffix,
            ),
            custom_host: parse_field(table, "custom-host", defaults.origin.custom_host),
            custom_system: parse_field(table, "custom-system", defaults.origin.custom_system),
        },
        extra_daemons: parse_field(table, "extra-daemons", defaults.extra_daemons),
        ignored_failures: parse_field(table, "ignored-failures", defaults.ignored_failures),
    }
}

fn parse_display_section(section: Option<&Value>) -> DisplayConfig {
    let defaults = DisplayConfig::default();
    let Some(Value::Table(table)) = section else {
        return defaults;
    };
    DisplayConfig {
        theme: parse_field(table, "theme", defaults.theme),
        style: parse_field(table, "style", defaults.style),
        orientation: parse_field(table, "orientation", defaults.orientation),
        monet_seed: parse_field(table, "monet-seed", defaults.monet_seed),
        columns: parse_field(table, "columns", defaults.columns),
        column_layout: parse_field(table, "column-layout", defaults.column_layout),
        pad_top: parse_field(table, "pad-top", defaults.pad_top),
        pad_bottom: parse_field(table, "pad-bottom", defaults.pad_bottom),
        pad_x: parse_field(table, "pad-x", defaults.pad_x),
        line_height_percent: parse_field(
            table,
            "line-height-percent",
            defaults.line_height_percent,
        ),
        nerd_icons: parse_field(table, "nerd-icons", defaults.nerd_icons),
        bg_opacity: parse_field(table, "bg-opacity", defaults.bg_opacity),
        fade_out_ms: parse_field(table, "fade-out-ms", defaults.fade_out_ms),
    }
}

fn parse_panels_section(section: Option<&Value>) -> PanelConfig {
    let defaults = PanelConfig::default();
    let Some(Value::Table(table)) = section else {
        return defaults;
    };
    PanelConfig {
        show_timeline: parse_field(table, "show-timeline", defaults.show_timeline),
        pin_timeline: parse_field(table, "pin-timeline", defaults.pin_timeline),
        max_timeline_runs: parse_field(table, "max-timeline-runs", defaults.max_timeline_runs),
        show_failures: parse_field(table, "show-failures", defaults.show_failures),
    }
}

fn parse_screen_table(table: &Table) -> Option<Config> {
    toml::to_string(table)
        .ok()
        .and_then(|serialized| serialized.parse::<Config>().ok())
}

pub const MAX_TIMING_DURATION: Duration = Duration::from_secs(60);

fn clamp_timing(mut timing: Timing) -> Timing {
    timing.keep_finished_units_for = timing.keep_finished_units_for.min(MAX_TIMING_DURATION);
    timing.hide_runs_shorter_than = timing.hide_runs_shorter_than.min(MAX_TIMING_DURATION);
    timing.keep_final_frame_for = timing.keep_final_frame_for.min(MAX_TIMING_DURATION);
    timing.wait_for_display_manager = timing.wait_for_display_manager.min(MAX_TIMING_DURATION);
    timing
}

fn parse_timing_resilient(section: Option<&Value>) -> Timing {
    const KNOWN_TIMING_KEYS: [&str; 4] = [
        "keep-finished-units-for",
        "hide-runs-shorter-than",
        "keep-final-frame-for",
        "wait-for-display-manager",
    ];
    let default_timing = default_android_screen_config().timing;
    let Some(Value::Table(user_timing)) = section else {
        return default_timing;
    };

    let mut merged_timing = default_timing_table();
    for key in KNOWN_TIMING_KEYS {
        if let Some(val) = user_timing.get(key) {
            let mut single_timing = Table::new();
            single_timing.insert(key.to_owned(), val.clone());
            let mut probe_root = Table::new();
            probe_root.insert("timing".to_owned(), Value::Table(single_timing));
            if parse_screen_table(&probe_root).is_some() {
                merged_timing.insert(key.to_owned(), val.clone());
            }
        }
    }

    let mut root = Table::new();
    root.insert("timing".to_owned(), Value::Table(merged_timing));
    clamp_timing(parse_screen_table(&root).map_or(default_timing, |cfg| cfg.timing))
}

/// Keep the upstream slot table serializable even when an old Android config
/// contains true-color, named or indexed overrides. Unknown keys are ignored.
fn parse_colors_resilient(section: Option<&Value>) -> (Colors, Option<Box<Colors>>) {
    let Some(Value::Table(table)) = section else {
        return (Colors::default(), None);
    };
    let mut slots = Colors::default();
    let has_slots = apply_color_fields(&mut slots, table, |value| {
        let index = usize::try_from(value.as_integer()?).ok()?;
        PALETTE_SLOTS.get(index).copied()
    });

    // String-only themes used plain headers unless every segment was colored.
    // Any explicit slot opts into the new defaults for unspecified fields.
    let mut custom = slots;
    if !has_slots {
        custom.header.segment_text = Color::Reset;
        custom.header.host_background = Color::Reset;
        custom.header.system_background = Color::Reset;
        custom.header.generation_background = Color::Reset;
        custom.header.kernel_background = Color::Reset;
        custom.stages.current = Color::White;
        custom.timeline.milestone = Color::Green;
    }
    let has_legacy = apply_color_fields(&mut custom, table, |value| match value {
        Value::String(_) | Value::Table(_) => value.clone().try_into::<Color>().ok(),
        _ => None,
    });
    (slots, (has_slots || has_legacy).then(|| Box::new(custom)))
}

fn apply_color_fields(
    colors: &mut Colors,
    table: &Table,
    parse: impl Fn(&Value) -> Option<Color>,
) -> bool {
    let mut configured = false;
    macro_rules! apply_group {
        ($group:ident) => {
            if let Some(Value::Table(fields)) = table.get(stringify!($group)) {
                colors.$group.visit_mut(|name, color| {
                    if let Some(valid) = fields.get(&name.replace('_', "-")).and_then(&parse) {
                        *color = valid;
                        configured = true;
                    }
                });
            }
        };
    }
    apply_group!(header);
    apply_group!(stages);
    apply_group!(tree);
    apply_group!(timeline);
    apply_group!(failures);
    apply_group!(footer);
    apply_group!(password);
    configured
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
        colors: Colors::default(),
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
        assert!(parsed.panels.pin_timeline);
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
pin-timeline = false
max-timeline-runs = 8
show-failures = false
"#;
        let parsed = FullAndroidConfig::parse_toml_str(extended);
        assert_eq!(parsed.android.fps, 120);
        assert!(parsed.android.sources.enable_vendor_probe);
        assert!(!parsed.android.effective_sources().enable_vendor_probe);
        assert_eq!(parsed.android.origin.custom_host, "My Phone");
        assert_eq!(parsed.display.theme, ThemePreset::CatppuccinMocha);
        assert_eq!(parsed.display.columns, 88);
        assert_eq!(parsed.display.pad_top, 96);
        assert_eq!(parsed.display.bg_opacity, 90);
        assert!(!parsed.panels.pin_timeline);
        assert!(!parsed.panels.to_panel_options(false).pin_timeline);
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

        let explicit_emerald = parsed.resolved_colors_with_monet(None);
        let explicit_beats_detected = parsed.resolved_colors_with_monet(Some((0xd4, 0x58, 0x7a)));
        assert_eq!(
            explicit_emerald.header.host_background,
            explicit_beats_detected.header.host_background
        );

        let auto_monet = FullAndroidConfig::parse_toml_str("[display]\ntheme = \"monet\"\n");
        let default_monet = auto_monet.resolved_colors_with_monet(None);
        let detected_sakura = auto_monet.resolved_colors_with_monet(Some((0xd4, 0x58, 0x7a)));
        assert_ne!(
            default_monet.header.host_background,
            detected_sakura.header.host_background
        );
    }

    #[test]
    fn parses_display_styles_and_selects_distinct_glyph_profiles() {
        use bootvine_screen::screen_glyphs::{GlyphTier, PowerlineArrow, UnitMarkers};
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
        assert_eq!(console_glyphs.stage_done_mark, "■");
        assert_eq!(
            (console_glyphs.stage_current, console_glyphs.stage_upcoming),
            ("◆", "○")
        );
        assert_eq!((console_glyphs.done, console_glyphs.failed), ("√", "×"));
        assert_eq!(console_glyphs.tree, &line::NORMAL);

        let kmscon_glyphs = DisplayStyle::Kmscon.glyphs(true);
        assert_eq!(
            kmscon_glyphs.powerline_arrow,
            PowerlineArrow::Covered("\u{e0b0}")
        );
        assert!(matches!(
            kmscon_glyphs.unit_markers,
            UnitMarkers::Bare { .. }
        ));
        assert_eq!(kmscon_glyphs.bead, '━');
        assert_eq!(kmscon_glyphs.rule_corner, "╭─");
        assert_eq!(kmscon_glyphs.sum_mark, "∑");
        assert_eq!(kmscon_glyphs.tier, GlyphTier::NerdFont);
        assert_eq!(DisplayStyle::Kmscon.glyphs(false).tier, GlyphTier::Unicode);
    }

    #[test]
    fn resilient_parsing_preserves_valid_siblings_in_android_display_and_panels() {
        let toml_text = r#"
[android]
enabled-on-boot = false
fps = "fast"
max-live-seconds = -10
custom-host = "Pixel 9"

[display]
theme = "nord"
pad-top = 99999
columns = 80
bg-opacity = 300

[panels]
show-timeline = false
pin-timeline = "always"
max-timeline-runs = -3
show-failures = false
"#;
        let parsed = FullAndroidConfig::parse_toml_str(toml_text);
        assert!(!parsed.android.enabled_on_boot);
        assert_eq!(parsed.android.fps, 60);
        assert_eq!(parsed.android.max_live_seconds, 90);
        assert_eq!(parsed.android.origin.custom_host, "Pixel 9");

        assert_eq!(parsed.display.theme, ThemePreset::Nord);
        assert_eq!(parsed.display.pad_top, 0);
        assert_eq!(parsed.display.columns, 80);
        assert_eq!(parsed.display.bg_opacity, 100);

        assert!(!parsed.panels.show_timeline);
        assert!(parsed.panels.pin_timeline);
        assert_eq!(parsed.panels.max_timeline_runs, 5);
        assert!(!parsed.panels.show_failures);
    }

    #[test]
    fn resilient_parsing_isolates_invalid_timing_from_colors_and_sibling_timing() {
        let toml_text = r#"
[display]
theme = "custom"

[timing]
keep-finished-units-for = "900ms"
keep-final-frame-for = "soon"
bogus-key = "5s"

[colors.tree]
failed-unit = "red"
"#;
        let parsed = FullAndroidConfig::parse_toml_str(toml_text);
        assert_eq!(
            parsed.screen.timing.keep_finished_units_for,
            Duration::from_millis(900)
        );
        assert_eq!(
            parsed.screen.timing.keep_final_frame_for,
            Duration::from_secs(2)
        );
        assert!(parsed.custom_colors.is_some());
        assert_eq!(parsed.resolved_colors().tree.failed_unit, Color::Red);
    }

    #[test]
    fn resilient_parsing_isolates_invalid_colors_from_timing_and_sibling_colors() {
        let toml_text = r#"
[display]
theme = "custom"

[timing]
keep-final-frame-for = "4s"

[colors.tree]
failed-unit = "red"
bogus = "not-a-color"
"#;
        let parsed = FullAndroidConfig::parse_toml_str(toml_text);
        assert_eq!(
            parsed.screen.timing.keep_final_frame_for,
            Duration::from_secs(4)
        );
        assert!(parsed.custom_colors.is_some());
        assert_eq!(parsed.resolved_colors().tree.failed_unit, Color::Red);

        let all_bad_colors = r#"
[timing]
keep-final-frame-for = "3s"

[colors.tree]
bogus = "red"
"#;
        let parsed_bad = FullAndroidConfig::parse_toml_str(all_bad_colors);
        assert_eq!(
            parsed_bad.screen.timing.keep_final_frame_for,
            Duration::from_secs(3)
        );
        assert_eq!(parsed_bad.custom_colors, None);
    }

    #[test]
    fn custom_palette_slots_preserve_defaults_and_skip_only_invalid_fields() {
        let cfg = FullAndroidConfig::parse_toml_str(
            r#"
[display]
theme = "custom"
[colors.header]
host-background = 15
[colors.tree]
running-marker = 0
target = 16
branches = -1
bogus = 11
failed-unit = 13
[colors.timeline]
milestone = 3
[colors.password]
rejected = 12
frame = 10
"#,
        );
        let mut expected = Colors::default();
        expected.header.host_background = Color::White;
        expected.tree.running_marker = Color::Black;
        expected.tree.failed_unit = Color::LightMagenta;
        expected.timeline.milestone = Color::Yellow;
        expected.password.frame = Color::LightGreen;
        assert_eq!(cfg.screen.colors, expected);
        assert_eq!(cfg.resolved_colors(), expected);
    }

    #[test]
    fn named_indexed_and_rgb_overrides_leave_slot_config_serializable() {
        let cfg = FullAndroidConfig::parse_toml_str(
            r##"
[display]
theme = "custom"
[colors.tree]
target = 12
running-marker = "184"
failed-unit = "#e03546"
finished-marker = "light-green"
"##,
        );
        let resolved = cfg.resolved_colors();
        assert_eq!(resolved.tree.target, Color::LightBlue);
        assert_eq!(resolved.tree.running_marker, Color::Indexed(184));
        assert_eq!(resolved.tree.failed_unit, Color::Rgb(0xe0, 0x35, 0x46));
        assert_eq!(resolved.tree.finished_marker, Color::LightGreen);
        assert_eq!(resolved.header, HeaderColors::default());
        let printed =
            toml::to_string(&cfg.screen).expect("slot config contains only palette colors");
        assert_eq!(
            printed.parse::<Config>().expect("valid slot config"),
            cfg.screen
        );
        assert_eq!(cfg.screen.colors.tree.target, Color::LightBlue);
        assert_eq!(
            cfg.screen.colors.tree.failed_unit,
            TreeColors::default().failed_unit
        );
    }

    #[test]
    fn legacy_string_palette_keeps_plain_header_and_previous_defaults() {
        let cfg = FullAndroidConfig::parse_toml_str(
            r#"
[display]
theme = "custom"
[colors.tree]
failed-unit = "red"
target = 99
"#,
        );
        let colors = cfg.resolved_colors();
        assert_eq!(colors.header.host_background, Color::Reset);
        assert_eq!(colors.stages.current, Color::White);
        assert_eq!(colors.timeline.milestone, Color::Green);
        assert_eq!(colors.tree.failed_unit, Color::Red);
        let empty = FullAndroidConfig::parse_toml_str(
            "[display]\ntheme='custom'\n[colors.tree]\ntarget=99",
        );
        assert_eq!(empty.resolved_colors(), ThemePreset::TokyoNight.palette());
        assert_eq!(
            empty.resolved_colors().header.host_background,
            Color::Rgb(0x7a, 0xa2, 0xf7)
        );
    }

    #[test]
    fn edition_mode_preserves_saved_sources_while_effective_sources_applies_mask() {
        let basic_toml = r#"
[android]
edition-mode = "basic"
enable-kmsg = true
enable-logcat = true
enable-vendor-probe = true
"#;
        let basic = FullAndroidConfig::parse_toml_str(basic_toml);
        assert!(basic.android.sources.enable_kmsg);
        assert!(basic.android.sources.enable_logcat);
        assert!(basic.android.sources.enable_vendor_probe);
        let eff_basic = basic.android.effective_sources();
        assert!(!eff_basic.enable_kmsg);
        assert!(!eff_basic.enable_logcat);
        assert!(!eff_basic.enable_vendor_probe);

        let adv_toml = r#"
[android]
edition-mode = "advanced"
enable-kmsg = true
enable-logcat = false
enable-vendor-probe = true
"#;
        let adv = FullAndroidConfig::parse_toml_str(adv_toml);
        assert!(adv.android.sources.enable_vendor_probe);
        let eff_adv = adv.android.effective_sources();
        assert!(eff_adv.enable_kmsg);
        assert!(!eff_adv.enable_logcat);
        assert!(!eff_adv.enable_vendor_probe);
    }

    #[test]
    fn decode_utf8_lenient_preserves_valid_chunks_around_invalid_bytes() {
        assert_eq!(decode_utf8_lenient(b"hello utf8"), "hello utf8");
        assert_eq!(
            decode_utf8_lenient(b"pre\xff\xfe mid\xe2\x82"),
            "pre\u{FFFD}\u{FFFD} mid\u{FFFD}"
        );
    }

    #[test]
    fn decode_utf8_lenient_cow_borrows_valid_input_and_repairs_invalid_input() {
        assert!(matches!(
            decode_utf8_lenient_cow(b"valid line"),
            Cow::Borrowed("valid line")
        ));
        let repaired = decode_utf8_lenient_cow(b"bad \xff byte");
        assert!(matches!(repaired, Cow::Owned(_)));
        assert_eq!(repaired, "bad \u{FFFD} byte");
    }

    #[test]
    fn run_command_with_timeout_returns_output_and_enforces_deadline() {
        if Path::new("/bin/sh").exists() {
            let ok = run_command_with_timeout(
                "/bin/sh",
                &["-c", "printf ok"],
                Duration::from_millis(1000),
            );
            let out = ok.expect("fast command should finish before timeout");
            assert!(out.status.success());
            assert_eq!(out.stdout, b"ok");

            let timed_out =
                run_command_with_timeout("/bin/sh", &["-c", "sleep 2"], Duration::from_millis(60));
            assert!(timed_out.is_none());
        }
    }

    #[test]
    fn run_command_with_timeout_caps_stdout_and_discards_stderr() {
        if Path::new("/bin/sh").exists() {
            let out = run_command_with_timeout(
                "/bin/sh",
                &["-c", "head -c 5000000 /dev/zero; echo err >&2"],
                Duration::from_secs(10),
            )
            .expect("bounded command should finish before timeout");
            assert!(out.status.success());
            assert_eq!(out.stdout.len(), 4 * 1024 * 1024);
            assert!(out.stderr.is_empty());
        }
    }

    #[test]
    fn preset_themes_ignore_explicit_colors_table_unless_theme_is_custom() {
        let nord_with_colors = r#"
[display]
theme = "nord"

[colors.tree]
failed-unit = "red"
"#;
        let parsed_nord = FullAndroidConfig::parse_toml_str(nord_with_colors);
        assert_eq!(parsed_nord.resolved_colors(), ThemePreset::Nord.palette());

        let custom_with_colors = r#"
[display]
theme = "custom"

[colors.tree]
failed-unit = "red"
"#;
        let parsed_custom = FullAndroidConfig::parse_toml_str(custom_with_colors);
        assert_eq!(parsed_custom.resolved_colors().tree.failed_unit, Color::Red);
    }

    #[test]
    fn extract_monet_rgb_stops_at_boundaries_and_rejects_empty_or_null_values() {
        // Empty system_palette must not spill into adjacent id="123456" or defaultValue="000000"
        let empty_xml = br#"<setting name="theme_customization_overlay_packages" value="{&quot;android.theme.customization.system_palette&quot;:&quot;&quot;}" id="123456" defaultValue="000000" />"#;
        assert_eq!(extract_monet_rgb_from_bytes(empty_xml), None);

        // Null value must not spill into adjacent JSON fields
        let null_json = br#"{"android.theme.customization.system_palette":null,"id":"123456"}"#;
        assert_eq!(extract_monet_rgb_from_bytes(null_json), None);

        let quoted_null = br#"{"android.theme.customization.system_palette":"null","id":"abcdef"}"#;
        assert_eq!(extract_monet_rgb_from_bytes(quoted_null), None);

        // ABX0-style NUL boundary must block scanning into next record
        let abx_like = b"android.theme.customization.system_palette\":\"\"}\0\x01\x02123456\0";
        assert_eq!(extract_monet_rgb_from_bytes(abx_like), None);

        // Empty system_palette falls back to valid accent_color in the same payload
        let fallback_accent = br##"{"android.theme.customization.system_palette":"","android.theme.customization.accent_color":"#ff12ab34"}"##;
        assert_eq!(
            extract_monet_rgb_from_bytes(fallback_accent),
            Some((0x12, 0xab, 0x34))
        );

        // Invalid alpha bytes rejected in both parse_hex_rgb and monet extraction
        assert_eq!(parse_hex_rgb("#ZZ112233"), None);
        assert_eq!(parse_hex_rgb("####112233"), None);
        assert_eq!(parse_hex_rgb("##112233"), None);
        assert_eq!(parse_hex_rgb("#112233"), Some((0x11, 0x22, 0x33)));
        assert_eq!(parse_hex_rgb("112233"), Some((0x11, 0x22, 0x33)));
        assert_eq!(parse_hex_rgb("#ff112233"), Some((0x11, 0x22, 0x33)));
        assert_eq!(parse_hex_rgb("80abcdef"), Some((0xab, 0xcd, 0xef)));
    }

    #[test]
    fn non_finite_preview_speed_falls_back_to_default_ratio() {
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let cfg = AndroidRuntimeConfig {
                preview_speed: bad,
                ..AndroidRuntimeConfig::default()
            };
            assert_eq!(cfg.preview_speed_ratio(), (250, 100));
            assert!((cfg.safe_preview_speed() - 2.5).abs() < 1e-9);
        }
    }

    #[test]
    fn timing_durations_are_clamped_to_sixty_seconds() {
        let toml_text = r#"
[timing]
keep-finished-units-for = "150s"
hide-runs-shorter-than = "90s"
keep-final-frame-for = "1500s"
wait-for-display-manager = "300s"
"#;
        let parsed = FullAndroidConfig::parse_toml_str(toml_text);
        let cap = Duration::from_secs(60);
        assert_eq!(parsed.screen.timing.keep_finished_units_for, cap);
        assert_eq!(parsed.screen.timing.hide_runs_shorter_than, cap);
        assert_eq!(parsed.screen.timing.keep_final_frame_for, cap);
        assert_eq!(parsed.screen.timing.wait_for_display_manager, cap);
    }

    #[test]
    fn parses_display_orientation_and_scales_tablet_columns_monotonically() {
        let default_cfg = FullAndroidConfig::default();
        assert_eq!(default_cfg.display.orientation, DisplayOrientation::Auto);

        let landscape_cfg =
            FullAndroidConfig::parse_toml_str("[display]\norientation = \"landscape\"\n");
        assert_eq!(
            landscape_cfg.display.orientation,
            DisplayOrientation::Landscape
        );
        assert_eq!(
            landscape_cfg.display.orientation.resolve_size(1080, 2376),
            (2376, 1080)
        );
        assert_eq!(
            landscape_cfg.display.orientation.resolve_size(2560, 1600),
            (2560, 1600)
        );

        let portrait_cfg =
            FullAndroidConfig::parse_toml_str("[display]\norientation = \"portrait\"\n");
        assert_eq!(
            portrait_cfg.display.orientation,
            DisplayOrientation::Portrait
        );
        assert_eq!(
            portrait_cfg.display.orientation.resolve_size(2560, 1600),
            (1600, 2560)
        );

        let bogus_cfg =
            FullAndroidConfig::parse_toml_str("[display]\norientation = \"upside-down\"\n");
        assert_eq!(bogus_cfg.display.orientation, DisplayOrientation::Auto);

        // Portrait phone & portrait tablet keep exact target columns
        assert_eq!(compute_effective_columns(1080, 2376, 68), 68);
        assert_eq!(compute_effective_columns(1600, 2560, 68), 68);

        // 16:10 landscape tablet (2560x1600) & 20:9 landscape phone (2376x1080) scale monotonically
        let mut prev_tab = 0u16;
        let mut prev_phone_land = 0u16;
        for cols in (44..=128).step_by(2) {
            let tab = compute_effective_columns(2560, 1600, cols);
            let phone_land = compute_effective_columns(2376, 1080, cols);
            assert!(
                tab >= prev_tab,
                "tablet cols must be monotonic at {cols}: {tab} < {prev_tab}"
            );
            assert!(
                phone_land >= prev_phone_land,
                "landscape phone cols must be monotonic at {cols}: {phone_land} < {prev_phone_land}"
            );
            prev_tab = tab;
            prev_phone_land = phone_land;
        }
        assert_eq!(compute_effective_columns(2560, 1600, 44), 68);
        assert_eq!(compute_effective_columns(2560, 1600, 68), 106);
        assert_eq!(compute_effective_columns(2048, 1536, 68), 94);
        assert_eq!(compute_effective_columns(2376, 1080, 68), 110);
    }
}
