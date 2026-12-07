use ratatui_core::{
    buffer::Buffer,
    style::{Color, Modifier},
};

use crate::screen_settings::font_glyphs::Glyphs;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ConsolePalette {
    TrueColorTerminal,
    #[default]
    Terminal,
    SixteenColorVt,
    EightColorVt,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ConsoleLook {
    pub glyphs: Glyphs,
    pub palette: ConsolePalette,
}

const ANSI_16: [(Color, (u8, u8, u8)); 16] = [
    (Color::Black, (0, 0, 0)),
    (Color::Red, (170, 0, 0)),
    (Color::Green, (0, 170, 0)),
    (Color::Yellow, (170, 170, 0)),
    (Color::Blue, (0, 0, 170)),
    (Color::Magenta, (170, 0, 170)),
    (Color::Cyan, (0, 170, 170)),
    (Color::Gray, (170, 170, 170)),
    (Color::DarkGray, (85, 85, 85)),
    (Color::LightRed, (255, 85, 85)),
    (Color::LightGreen, (85, 255, 85)),
    (Color::LightYellow, (255, 255, 85)),
    (Color::LightBlue, (85, 85, 255)),
    (Color::LightMagenta, (255, 85, 255)),
    (Color::LightCyan, (85, 255, 255)),
    (Color::White, (255, 255, 255)),
];

impl ConsolePalette {
    pub fn fit_frame(self, frame: &mut Buffer) {
        if matches!(self, Self::TrueColorTerminal | Self::Terminal) {
            return;
        }
        frame.content.iter_mut().for_each(|cell| {
            cell.modifier.remove(Modifier::BOLD);
            cell.fg = self.fit_color(cell.fg);
            cell.bg = self.fit_color(cell.bg);
        });
    }

    fn fit_color(self, color: Color) -> Color {
        let fitted_16 = match color {
            Color::Rgb(r, g, b) => nearest_ansi_color(r, g, b, &ANSI_16),
            Color::Indexed(index @ 16..=255) => {
                let (r, g, b) = xterm_256_rgb(index);
                nearest_ansi_color(r, g, b, &ANSI_16)
            }
            other => other,
        };
        match self {
            Self::EightColorVt => without_brightness(fitted_16),
            Self::SixteenColorVt | Self::TrueColorTerminal | Self::Terminal => fitted_16,
        }
    }
}

fn xterm_256_rgb(index: u8) -> (u8, u8, u8) {
    if let Some(gray) = index.checked_sub(232) {
        let level = 8 + gray * 10;
        return (level, level, level);
    }
    let cube = index - 16;
    let channel = |step: u8| if step == 0 { 0 } else { 55 + step * 40 };
    (
        channel(cube / 36),
        channel((cube % 36) / 6),
        channel(cube % 6),
    )
}

fn nearest_ansi_color(r: u8, g: u8, b: u8, palette: &[(Color, (u8, u8, u8))]) -> Color {
    palette
        .iter()
        .min_by_key(|(_, (pr, pg, pb))| {
            let dr = i32::from(r) - i32::from(*pr);
            let dg = i32::from(g) - i32::from(*pg);
            let db = i32::from(b) - i32::from(*pb);
            dr * dr + dg * dg + db * db
        })
        .map_or(Color::Gray, |(color, _)| *color)
}

fn without_brightness(color: Color) -> Color {
    match color {
        Color::DarkGray | Color::White | Color::Indexed(8) => Color::Gray,
        Color::LightRed => Color::Red,
        Color::LightGreen => Color::Green,
        Color::LightYellow => Color::Yellow,
        Color::LightBlue => Color::Blue,
        Color::LightMagenta => Color::Magenta,
        Color::LightCyan => Color::Cyan,
        Color::Indexed(bright @ 9..=15) => Color::Indexed(bright - 8),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use ratatui_core::{layout::Rect, style::Style};

    use super::*;

    fn frame_painted(style: Style) -> Buffer {
        let mut frame = Buffer::empty(Rect::new(0, 0, 1, 1));
        frame.set_style(frame.area, style);
        frame
    }

    #[test]
    fn eight_color_consoles_keep_dark_gray_visible() {
        let mut frame = frame_painted(Style::new().fg(Color::DarkGray).bold());
        ConsolePalette::EightColorVt.fit_frame(&mut frame);
        assert_eq!(frame.content[0].fg, Color::Gray);
        assert!(!frame.content[0].modifier.contains(Modifier::BOLD));
    }

    #[test]
    fn eight_color_consoles_fold_bright_colors_onto_normal_ones() {
        let mut frame = frame_painted(Style::new().fg(Color::LightYellow).bg(Color::Indexed(12)));
        ConsolePalette::EightColorVt.fit_frame(&mut frame);
        assert_eq!(frame.content[0].fg, Color::Yellow);
        assert_eq!(frame.content[0].bg, Color::Indexed(4));
    }

    #[test]
    fn sixteen_color_consoles_only_lose_bold() {
        let mut frame = frame_painted(Style::new().fg(Color::DarkGray).bold());
        ConsolePalette::SixteenColorVt.fit_frame(&mut frame);
        assert_eq!(frame.content[0].fg, Color::DarkGray);
        assert!(!frame.content[0].modifier.contains(Modifier::BOLD));
    }

    #[test]
    fn terminals_keep_the_frame_as_drawn() {
        let mut frame = frame_painted(Style::new().fg(Color::DarkGray).bold());
        ConsolePalette::Terminal.fit_frame(&mut frame);
        assert_eq!(frame.content[0].fg, Color::DarkGray);
        assert!(frame.content[0].modifier.contains(Modifier::BOLD));
    }

    #[test]
    fn rgb_and_256_colors_downgrade_to_nearest_ansi_colors_on_vt() {
        let mut frame_16 = frame_painted(
            Style::new()
                .fg(Color::Rgb(250, 90, 90))
                .bg(Color::Indexed(63)),
        );
        ConsolePalette::SixteenColorVt.fit_frame(&mut frame_16);
        assert_eq!(frame_16.content[0].fg, Color::LightRed);
        assert_eq!(frame_16.content[0].bg, Color::LightBlue);

        let mut frame_8 = frame_painted(
            Style::new()
                .fg(Color::Rgb(250, 90, 90))
                .bg(Color::Indexed(244)),
        );
        ConsolePalette::EightColorVt.fit_frame(&mut frame_8);
        assert_eq!(frame_8.content[0].fg, Color::Red);
        assert_eq!(frame_8.content[0].bg, Color::Gray);
    }

    #[test]
    fn eight_color_consoles_keep_indexed_dark_gray_visible() {
        let mut frame = frame_painted(Style::new().fg(Color::Indexed(8)).bg(Color::Indexed(9)));
        ConsolePalette::EightColorVt.fit_frame(&mut frame);
        assert_ne!(frame.content[0].fg, Color::Indexed(0));
        assert_eq!(frame.content[0].fg, Color::Gray);
        assert_eq!(frame.content[0].bg, Color::Indexed(1));
    }
}
