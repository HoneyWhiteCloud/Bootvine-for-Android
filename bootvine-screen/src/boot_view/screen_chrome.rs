use std::{iter::once, time::Duration};

use ratatui_core::{
    buffer::Buffer,
    layout::{
        Constraint::{self, Fill, Length},
        Layout, Rect,
    },
    style::{Color, Style, Stylize},
    text::{Line, Span},
    widgets::Widget,
};
use ratatui_widgets::{
    block::{Block, Padding},
    clear::Clear,
    paragraph::{Paragraph, Wrap},
    table::{Row, Table},
};

use unicode_truncate::UnicodeTruncateStr;
use unicode_width::UnicodeWidthStr;

use super::{
    ELAPSED, fit_width, rule,
    screen_spacing::{ANNOTATION_COLUMN_WIDTH, COLUMN_GAP_WIDTH, TALLY_GAP_WIDTH, text_width},
};
use crate::{
    boot_model::{
        Tally,
        boot_origin::{BootOrigin, OriginPart, OriginRole},
    },
    screen_components::{password_request::RequestHint, prompt::AnswerState},
    screen_glyphs::{Glyphs, NerdIcons, PowerlineArrow, UnitMarkers},
    screen_settings::color_scheme::{FooterColors, HeaderColors, PasswordColors},
};

const ICON_GAP: &str = "  ";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum HeaderStyle {
    Powerline(&'static str),
    Plain,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SegmentJoint {
    Opening,
    After(Color),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PartPosition {
    Leading,
    Following,
}
const REJECTED_PASSPHRASE: &str = "Wrong passphrase, try again";

pub(super) enum TotalTime {
    Shown(Duration),
    Hidden,
}

pub(super) struct Header<'a> {
    pub origin: &'a BootOrigin,
    pub total: TotalTime,
    pub colors: &'a HeaderColors,
    pub glyphs: &'a Glyphs,
}

impl Header<'_> {
    fn part_divider(&self) -> String {
        match self.glyphs.icons {
            NerdIcons::Covered => ICON_GAP.to_owned(),
            NerdIcons::Missing => format!(" {} ", self.glyphs.separator),
        }
    }

    fn segment_background(&self, role: OriginRole) -> Color {
        match role {
            OriginRole::Host => self.colors.host_background,
            OriginRole::System => self.colors.system_background,
            OriginRole::Generation => self.colors.generation_background,
            OriginRole::Kernel => self.colors.kernel_background,
        }
    }

    fn header_style(&self, parts: &[OriginPart]) -> HeaderStyle {
        let segmented = parts
            .iter()
            .all(|part| self.segment_background(part.role) != Color::Reset);
        match self.glyphs.powerline_arrow {
            PowerlineArrow::Covered(arrow) if segmented => HeaderStyle::Powerline(arrow),
            PowerlineArrow::Covered(_) | PowerlineArrow::Missing => HeaderStyle::Plain,
        }
    }

    fn format_powerline_segment(&self, part: &OriginPart) -> String {
        let icon = self.glyphs.icons.origin_icon(part.role, &part.text);
        format!(" {icon}{} ", part.text)
    }

    fn powerline_origin(&self, arrow: &'static str, parts: &[OriginPart]) -> Line<'static> {
        let closing_arrow = parts
            .last()
            .map(|part| Span::from(arrow).fg(self.segment_background(part.role)));
        let spans: Vec<Span<'static>> = parts
            .iter()
            .scan(SegmentJoint::Opening, |joint, part| {
                let background = self.segment_background(part.role);
                let segment = Span::from(self.format_powerline_segment(part))
                    .fg(self.colors.segment_text)
                    .bg(background);
                let joined = match *joint {
                    SegmentJoint::Opening => vec![segment.bold()],
                    SegmentJoint::After(previous_background) => vec![
                        Span::from(arrow).fg(previous_background).bg(background),
                        segment,
                    ],
                };
                *joint = SegmentJoint::After(background);
                Some(joined)
            })
            .flatten()
            .chain(closing_arrow)
            .collect();
        Line::from(spans)
    }

    fn fit_powerline_origin(
        &self,
        arrow: &'static str,
        parts: &[OriginPart],
        max_width: usize,
    ) -> Line<'static> {
        if parts.is_empty() || max_width == 0 {
            return Line::default();
        }
        let full = self.powerline_origin(arrow, parts);
        if full.width() <= max_width {
            return full;
        }
        let arrow_str = arrow;
        let arrow_width = arrow_str.width();
        let ellipsis = self.glyphs.ellipsis;
        let ellipsis_width = ellipsis.width();
        let first_bg = self.segment_background(parts[0].role);
        if max_width < ellipsis_width + arrow_width {
            return Line::from(Span::styled(
                fit_width(
                    ellipsis,
                    u16::try_from(max_width).unwrap_or(u16::MAX),
                    ellipsis,
                ),
                Style::new()
                    .fg(self.colors.segment_text)
                    .bg(first_bg)
                    .bold(),
            ));
        }
        let mut remaining = max_width - arrow_width;
        let mut spans = Vec::new();
        for (idx, part) in parts.iter().enumerate() {
            let bg = self.segment_background(part.role);
            let style = if idx == 0 {
                Style::new().fg(self.colors.segment_text).bg(bg).bold()
            } else {
                Style::new().fg(self.colors.segment_text).bg(bg)
            };
            let text = self.format_powerline_segment(part);
            let seg_width = text.width();
            if let Some(after_this) = remaining.checked_sub(seg_width)
                && let Some(next_part) = parts.get(idx + 1)
                && after_this > arrow_width + ellipsis_width
            {
                let next_room = after_this - arrow_width - ellipsis_width;
                let next_text = self.format_powerline_segment(next_part);
                let (kept_next, _) = next_text.unicode_truncate(next_room);
                if !kept_next.trim_start().is_empty() {
                    spans.push(Span::styled(text, style));
                    spans.push(
                        Span::from(arrow_str)
                            .fg(bg)
                            .bg(self.segment_background(next_part.role)),
                    );
                    remaining = after_this - arrow_width;
                    continue;
                }
            }
            let text_room = remaining - ellipsis_width;
            let (kept, _) = text.unicode_truncate(text_room);
            let trimmed = if kept.trim().is_empty() {
                kept
            } else {
                kept.trim_end_matches(' ')
            };
            spans.push(Span::styled(format!("{trimmed}{ellipsis}"), style));
            spans.push(Span::from(arrow_str).fg(bg));
            break;
        }
        Line::from(spans)
    }

    fn plain_origin(&self, parts: Vec<OriginPart>) -> Line<'static> {
        let divider = self.part_divider();
        let spans: Vec<Span<'static>> = parts
            .into_iter()
            .scan(PartPosition::Leading, |position, part| {
                let icon = self
                    .glyphs
                    .icons
                    .origin_icon(part.role, &part.text)
                    .fg(self.colors.separators);
                let text = Span::from(part.text).fg(self.colors.origin);
                let placed = match *position {
                    PartPosition::Leading => vec![icon, text.bold()],
                    PartPosition::Following => {
                        vec![divider.clone().fg(self.colors.separators), icon, text]
                    }
                };
                *position = PartPosition::Following;
                Some(placed)
            })
            .flatten()
            .collect();
        Line::from(spans)
    }

    fn origin(&self, max_width: usize) -> Line<'static> {
        let parts = self.origin.parts();
        match self.header_style(&parts) {
            HeaderStyle::Powerline(arrow) => self.fit_powerline_origin(arrow, &parts, max_width),
            HeaderStyle::Plain => {
                truncate_line(self.plain_origin(parts), max_width, self.glyphs.ellipsis)
            }
        }
    }
}

fn truncate_line(line: Line<'static>, room: usize, ellipsis: &str) -> Line<'static> {
    if line.width() <= room {
        return line;
    }
    if room == 0 {
        return Line::default();
    }
    let ellipsis_width = ellipsis.width();
    if room < ellipsis_width {
        return Line::from(fit_width(
            ellipsis,
            u16::try_from(room).unwrap_or(u16::MAX),
            ellipsis,
        ));
    }
    let mut remaining = room - ellipsis_width;
    let mut out = Vec::with_capacity(line.spans.len() + 1);
    let mut last_style = Style::default();
    for span in line.spans {
        let span_width = span.content.width();
        if span_width <= remaining {
            last_style = span.style;
            remaining -= span_width;
            out.push(span);
        } else {
            let (kept, _) = span.content.unicode_truncate(remaining);
            last_style = span.style;
            if !kept.is_empty() {
                out.push(Span::styled(kept.to_owned(), span.style));
            }
            break;
        }
    }
    out.push(Span::styled(
        ellipsis.to_owned(),
        last_style.bg(Color::Reset),
    ));
    Line::from(out)
}

impl Widget for Header<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        let origin_area = match self.total {
            TotalTime::Shown(total) => {
                let [origin_area, total_area] = area.layout(&Layout::horizontal([
                    Fill(1),
                    Length(ANNOTATION_COLUMN_WIDTH),
                ]));
                Line::from(ELAPSED.unsigned_duration_to_string(&total))
                    .fg(self.colors.total_time)
                    .bold()
                    .right_aligned()
                    .render(total_area, buf);
                origin_area
            }
            TotalTime::Hidden => area,
        };
        self.origin(usize::from(origin_area.width))
            .render(origin_area, buf);
    }
}

pub(super) struct Footer<'a> {
    pub tally: Tally,
    pub colors: &'a FooterColors,
    pub glyphs: &'a Glyphs,
}

impl Footer<'_> {
    fn failed_style(&self) -> Style {
        if self.tally.failed > 0 {
            Style::new().fg(self.colors.failed).bold()
        } else {
            Style::new().fg(self.colors.no_failures)
        }
    }

    fn waiting_mark(&self) -> String {
        match self.glyphs.unit_markers {
            UnitMarkers::Bare { waiting } => format!("{waiting} "),
            UnitMarkers::Bracketed => self.glyphs.icons.waiting_icon(),
        }
    }

    fn summary_cells(&self) -> Vec<Span<'static>> {
        let divider = || Span::from(self.glyphs.separator).fg(self.colors.rule);
        vec![
            Span::from(self.glyphs.sum_mark)
                .fg(self.colors.no_failures)
                .bold(),
            Span::from(format!(
                "{} {} running",
                self.glyphs.running_mark, self.tally.running
            ))
            .fg(self.colors.running),
            divider(),
            Span::from(format!("{} {} done", self.glyphs.done, self.tally.done))
                .fg(self.colors.done),
            divider(),
            Span::from(format!(
                "{}{} waiting",
                self.waiting_mark(),
                self.tally.waiting
            ))
            .fg(self.colors.waiting),
            divider(),
            Span::styled(
                format!("{} {} failed", self.glyphs.failed, self.tally.failed),
                self.failed_style(),
            ),
        ]
    }

    fn tally_cells(&self) -> Vec<Span<'static>> {
        vec![
            format!("{} {} done", self.glyphs.done, self.tally.done).fg(self.colors.done),
            format!(
                "{}{} running",
                self.glyphs.icons.running_icon(),
                self.tally.running
            )
            .fg(self.colors.running),
            format!(
                "{}{} waiting",
                self.glyphs.icons.waiting_icon(),
                self.tally.waiting
            )
            .fg(self.colors.waiting),
            Span::styled(
                format!("{} {} failed", self.glyphs.failed, self.tally.failed),
                self.failed_style(),
            ),
        ]
    }

    fn compact_waiting_mark(&self) -> String {
        match self.glyphs.unit_markers {
            UnitMarkers::Bare { waiting } => waiting.to_string(),
            UnitMarkers::Bracketed => {
                let icon = self.glyphs.icons.waiting_icon();
                let icon = icon.trim();
                if icon.is_empty() {
                    "w".to_owned()
                } else {
                    icon.to_owned()
                }
            }
        }
    }

    fn compact_line(&self) -> Line<'static> {
        if self.glyphs.sum_mark.is_empty() {
            Line::from(vec![
                format!("{} {} done", self.glyphs.done, self.tally.done).fg(self.colors.done),
                format!(
                    " {}{} run",
                    self.glyphs.icons.running_icon(),
                    self.tally.running
                )
                .fg(self.colors.running),
                format!(
                    " {}{} wait",
                    self.glyphs.icons.waiting_icon(),
                    self.tally.waiting
                )
                .fg(self.colors.waiting),
                Span::styled(
                    format!(" {} {} failed", self.glyphs.failed, self.tally.failed),
                    self.failed_style(),
                ),
            ])
        } else {
            Line::from(vec![
                format!("{} {} run", self.glyphs.running_mark, self.tally.running)
                    .fg(self.colors.running),
                format!(" {} {} done", self.glyphs.done, self.tally.done).fg(self.colors.done),
                format!(
                    " {} {} wait",
                    self.compact_waiting_mark(),
                    self.tally.waiting
                )
                .fg(self.colors.waiting),
                Span::styled(
                    format!(" {} {} failed", self.glyphs.failed, self.tally.failed),
                    self.failed_style(),
                ),
            ])
        }
    }

    fn tight_line(&self, keep_failed_word: bool) -> Line<'static> {
        let failed = if keep_failed_word {
            format!(" {} {} failed", self.glyphs.failed, self.tally.failed)
        } else {
            format!(" {}{}", self.glyphs.failed, self.tally.failed)
        };
        Line::from(vec![
            format!("{}{}", self.glyphs.done, self.tally.done).fg(self.colors.done),
            format!(" {}{}", self.glyphs.running_mark, self.tally.running).fg(self.colors.running),
            format!(" {}{}", self.compact_waiting_mark(), self.tally.waiting)
                .fg(self.colors.waiting),
            Span::styled(failed, self.failed_style()),
        ])
    }

    fn fitted_line(&self, width: usize) -> Line<'static> {
        let compact = self.compact_line();
        if compact.width() <= width {
            return compact;
        }
        let tight_with_failed = self.tight_line(true);
        if tight_with_failed.width() <= width {
            return tight_with_failed;
        }
        truncate_line(self.tight_line(false), width, self.glyphs.ellipsis)
    }
}

impl Widget for Footer<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        let (cells, gap) = if self.glyphs.sum_mark.is_empty() {
            (self.tally_cells(), TALLY_GAP_WIDTH)
        } else {
            (self.summary_cells(), COLUMN_GAP_WIDTH)
        };
        let block = rule(self.colors.rule, self.glyphs.frame, "", Line::default());
        let inner = block.inner(area);
        block.render(area, buf);
        let width = usize::from(inner.width);
        let content =
            cells.iter().map(Span::width).sum::<usize>() + (cells.len() - 1) * usize::from(gap);
        if content > width {
            self.fitted_line(width).render(inner, buf);
            return;
        }
        let widths: Vec<_> = cells
            .iter()
            .map(|cell| Length(text_width(&cell.content)))
            .collect();
        Table::new([Row::new(cells)], widths)
            .column_spacing(gap)
            .render(inner, buf);
    }
}

pub struct PasswordPrompt<'a> {
    pub message: &'a str,
    pub hint: &'a RequestHint,
    pub input: String,
    pub answer: AnswerState,
}

pub enum ShownPrompt<'a> {
    Asking(PasswordPrompt<'a>),
    Hidden,
}

pub(super) struct PasswordPopup<'a> {
    pub asking: &'a PasswordPrompt<'a>,
    pub colors: &'a PasswordColors,
    pub rejection_color: Color,
    pub glyphs: &'a Glyphs,
}

impl PasswordPopup<'_> {
    const MIN_WIDTH: u16 = 40;

    fn input(&self) -> Line<'static> {
        match self.asking.answer {
            AnswerState::Sent => {
                Line::from(format!("Checking{}", self.glyphs.ellipsis).fg(self.colors.checking))
            }
            AnswerState::Typing | AnswerState::Rejected => Line::from(vec![
                "> ".fg(self.colors.frame),
                format!("{}_", self.asking.input).fg(self.colors.message),
            ]),
        }
    }

    fn paragraph(&self) -> Paragraph<'_> {
        let message = Line::from(self.asking.message.fg(self.colors.message).bold());
        let hint = match self.asking.hint {
            RequestHint::Shown(hint) => vec![Line::from(hint.as_str().fg(self.colors.hint))],
            RequestHint::Hidden => Vec::new(),
        };
        let rejection = match self.asking.answer {
            AnswerState::Rejected => {
                vec![Line::from(
                    REJECTED_PASSPHRASE.fg(self.rejection_color).bold(),
                )]
            }
            AnswerState::Typing | AnswerState::Sent => Vec::new(),
        };
        let lines: Vec<Line> = once(message)
            .chain(hint)
            .chain(once(Line::default()))
            .chain(rejection)
            .chain(once(self.input()))
            .collect();
        Paragraph::new(lines).wrap(Wrap { trim: false }).block(
            Block::bordered()
                .border_set(*self.glyphs.frame)
                .border_style(self.colors.frame)
                .padding(Padding::horizontal(2))
                .title(
                    format!(" {}Password ", self.glyphs.icons.lock_icon())
                        .fg(self.colors.frame)
                        .bold(),
                )
                .title_bottom(
                    Line::from(
                        format!(" Enter unlock {} Ctrl+U clear ", self.glyphs.separator)
                            .fg(self.colors.hint),
                    )
                    .right_aligned(),
                ),
        )
    }
}

impl Widget for PasswordPopup<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        buf.set_style(area, Style::new().fg(self.colors.backdrop).bg(Color::Reset));
        let paragraph = self.paragraph();
        let wanted_width = u16::try_from(paragraph.line_width().min(usize::from(u16::MAX)))
            .expect("the width is capped at u16::MAX")
            .max(Self::MIN_WIDTH);
        let popup_columns = area.centered_horizontally(Constraint::Length(wanted_width));
        let height = u16::try_from(
            paragraph
                .line_count(popup_columns.width)
                .min(usize::from(u16::MAX)),
        )
        .expect("the height is capped at u16::MAX");
        let popup = popup_columns.centered_vertically(Constraint::Length(height));
        Clear.render(popup, buf);
        paragraph.render(popup, buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::boot_model::boot_origin::{BootedGeneration, GenerationVariant, SystemName};

    fn render_line(widget: impl Widget, width: u16, height: u16, row: u16) -> String {
        let area = Rect::new(0, 0, width, height);
        let mut buf = Buffer::empty(area);
        widget.render(area, &mut buf);
        (0..width)
            .map(|col| buf[(col, row)].symbol())
            .collect::<String>()
            .trim_end()
            .to_owned()
    }

    #[test]
    fn header_uses_full_width_when_total_time_is_hidden_and_truncates_with_ellipsis() {
        let origin = BootOrigin {
            host: "android-host".to_owned(),
            system: SystemName::OsRelease {
                pretty_name: "Android 16".to_owned(),
            },
            generation: BootedGeneration::Unknown,
            kernel: "Linux 6.6.144".to_owned(),
        };
        let glyphs = Glyphs::default();
        // Full text is "android-host │ Android 16 │ Linux 6.6.144" (41 cols).
        // With TotalTime::Hidden on a 42-col screen, nothing should be clipped.
        let hidden = render_line(
            Header {
                origin: &origin,
                total: TotalTime::Hidden,
                colors: &HeaderColors::default(),
                glyphs: &glyphs,
            },
            42,
            1,
            0,
        );
        assert_eq!(hidden, "android-host │ Android 16 │ Linux 6.6.144");

        // On a narrower 24-col screen, the header truncates cleanly with an ellipsis.
        let narrow = render_line(
            Header {
                origin: &origin,
                total: TotalTime::Hidden,
                colors: &HeaderColors::default(),
                glyphs: &glyphs,
            },
            24,
            1,
            0,
        );
        assert!(narrow.width() <= 24);
        assert!(narrow.ends_with('…'), "{narrow}");
    }

    #[test]
    fn footer_compacts_on_narrow_widths_so_failed_count_is_never_clipped() {
        let tally = Tally {
            done: 145,
            running: 12,
            waiting: 30,
            failed: 2,
        };
        let glyphs_rich = Glyphs::default();
        let glyphs_console = Glyphs::fitting(|ch| ch.is_ascii());
        for width in [44_u16, 48, 52, 56] {
            let rich = render_line(
                Footer {
                    tally,
                    colors: &FooterColors::default(),
                    glyphs: &glyphs_rich,
                },
                width,
                2,
                1,
            );
            assert!(rich.contains("× 2 failed"), "width={width}: {rich}");
            assert!(rich.width() <= usize::from(width));

            let console = render_line(
                Footer {
                    tally,
                    colors: &FooterColors::default(),
                    glyphs: &glyphs_console,
                },
                width,
                2,
                1,
            );
            assert!(console.contains("x 2 failed"), "width={width}: {console}");
            assert!(console.width() <= usize::from(width));
        }
    }

    #[test]
    fn powerline_header_truncates_inside_capsule_with_closing_arrow_and_no_orphans() {
        use crate::screen_settings::color_scheme::Colors;

        let origin = BootOrigin {
            host: "ryzen".to_owned(),
            system: SystemName::NixOs {
                version: "26.11".to_owned(),
            },
            generation: BootedGeneration::Known {
                number: 2771,
                variant: GenerationVariant::Base,
            },
            kernel: "Linux 7.2.9".to_owned(),
        };
        let colors = Colors::default().header;
        let glyphs = Glyphs::fitting(|_| true);
        let full_width = u16::try_from(
            Header {
                origin: &origin,
                total: TotalTime::Hidden,
                colors: &colors,
                glyphs: &glyphs,
            }
            .origin(usize::from(u16::MAX))
            .width(),
        )
        .expect("header width fits in u16");

        for width in [1_u16, 2, 8, 10, 12, 13, 18, 24, full_width] {
            let area = Rect::new(0, 0, width, 1);
            let mut buf = Buffer::empty(area);
            Header {
                origin: &origin,
                total: TotalTime::Hidden,
                colors: &colors,
                glyphs: &glyphs,
            }
            .render(area, &mut buf);

            let rendered: String = (0..width)
                .map(|col| buf[(col, 0)].symbol())
                .collect::<String>()
                .trim_end()
                .to_owned();
            assert!(
                rendered.width() <= usize::from(width),
                "width={width}: {rendered:?}"
            );

            if width == 1 {
                assert_eq!(buf[(0, 0)].symbol(), "…");
                assert_eq!(buf[(0, 0)].fg, colors.segment_text);
                assert_eq!(buf[(0, 0)].bg, colors.host_background);
                continue;
            }

            let last_non_empty = (0..width)
                .rev()
                .find(|&col| buf[(col, 0)].symbol() != " ")
                .expect("non-empty header");
            let closing_arrow = &buf[(last_non_empty, 0)];
            assert_eq!(
                closing_arrow.symbol(),
                "\u{e0b0}",
                "width={width}: {rendered:?}"
            );
            assert_eq!(closing_arrow.bg, Color::Reset, "width={width}");
            assert_ne!(closing_arrow.fg, Color::Reset, "width={width}");

            if width < full_width {
                assert!(last_non_empty >= 1, "width={width}");
                let ellipsis_cell = &buf[(last_non_empty - 1, 0)];
                assert_eq!(ellipsis_cell.symbol(), "…", "width={width}: {rendered:?}");
                assert_eq!(ellipsis_cell.fg, colors.segment_text, "width={width}");
                assert_eq!(ellipsis_cell.bg, closing_arrow.fg, "width={width}");
                assert_ne!(ellipsis_cell.bg, Color::Reset, "width={width}");

                // Verify no orphaned inter-segment transition arrow precedes the ellipsis
                // without at least one non-space character from that segment.
                if let Some(prev_arrow) = (0..last_non_empty - 1)
                    .rev()
                    .find(|&col| buf[(col, 0)].symbol() == "\u{e0b0}")
                {
                    let between: String = (prev_arrow + 1..last_non_empty - 1)
                        .map(|col| buf[(col, 0)].symbol())
                        .collect();
                    assert!(
                        !between.trim().is_empty(),
                        "orphaned transition arrow at width={width}: {rendered:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn password_popup_clears_powerline_header_pill_backgrounds_in_backdrop() {
        use crate::screen_settings::color_scheme::Colors;

        let origin = BootOrigin {
            host: "ryzen".to_owned(),
            system: SystemName::NixOs {
                version: "26.11".to_owned(),
            },
            generation: BootedGeneration::Known {
                number: 2771,
                variant: GenerationVariant::Base,
            },
            kernel: "Linux 7.2.9".to_owned(),
        };
        let colors = Colors::default();
        let glyphs = Glyphs::fitting(|_| true);
        let area = Rect::new(0, 0, 80, 24);
        let mut buf = Buffer::empty(area);

        Header {
            origin: &origin,
            total: TotalTime::Shown(Duration::from_secs(3)),
            colors: &colors.header,
            glyphs: &glyphs,
        }
        .render(Rect::new(0, 0, area.width, 1), &mut buf);
        assert!(
            (0..area.width).any(|col| buf[(col, 0)].bg != Color::Reset),
            "powerline header should paint pill backgrounds before popup dims it"
        );

        let asking = PasswordPrompt {
            message: "Unlock root volume",
            hint: &RequestHint::Hidden,
            input: String::new(),
            answer: AnswerState::Typing,
        };
        PasswordPopup {
            asking: &asking,
            colors: &colors.password,
            rejection_color: colors.failures.title,
            glyphs: &glyphs,
        }
        .render(area, &mut buf);

        for col in 0..area.width {
            assert_eq!(
                buf[(col, 0)].bg,
                Color::Reset,
                "row 0 backdrop cell at col {col} retained non-reset background"
            );
            assert_eq!(buf[(col, 0)].fg, colors.password.backdrop);
        }
    }
}
