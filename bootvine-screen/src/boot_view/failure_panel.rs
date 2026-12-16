use ratatui_core::{
    buffer::Buffer,
    layout::{
        Constraint::{self, Fill, Length},
        Layout, Rect,
    },
    style::Stylize,
    text::Line,
    widgets::Widget,
};
use ratatui_widgets::table::{Row, Table};
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use super::{
    fit_width, rule,
    screen_spacing::{COLUMN_GAP_WIDTH, TEXT_ROW_HEIGHT},
};
use crate::{
    boot_model::{
        FailedUnit, FailureCause, FailureExplanation, JournalExcerpt, JournalLine, LineSeverity,
    },
    screen_settings::{color_scheme::FailureColors, font_glyphs::Glyphs},
};

const UNREADABLE_JOURNAL: &str = "the journal of this unit could not be read";
const TELLING_LINE_MIN_WIDTH: u16 = 16;
const MIN_TELLING_RESERVE_WIDTH: u16 = 8;

pub(super) struct FailurePanel<'a> {
    pub newest_first: Vec<&'a FailedUnit>,
    pub colors: &'a FailureColors,
    pub glyphs: &'a Glyphs,
}

#[derive(Debug, PartialEq, Eq)]
enum TellingLine<'a> {
    Journal {
        line: &'a JournalLine,
        reason: &'a str,
    },
    UnreadableJournal {
        reason: &'a str,
    },
    Reason(&'a str),
    Unexplained,
}

struct ShownFailures<'a> {
    shown: Vec<&'a FailedUnit>,
    hidden_failures: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ColumnWidths {
    pub(super) marker: u16,
    pub(super) label: u16,
    pub(super) telling_line: u16,
    pub(super) reason: u16,
}

impl ColumnWidths {
    fn constraints(self) -> Vec<Constraint> {
        let mut cols = vec![Length(self.marker)];
        if self.label > 0 {
            cols.push(Length(self.label));
            if self.telling_line > 0 {
                cols.push(Length(self.telling_line));
                if self.reason > 0 {
                    cols.push(Length(self.reason));
                }
            }
        }
        cols
    }
}

fn text_width(text: &str) -> u16 {
    u16::try_from(text.width().min(usize::from(u16::MAX))).unwrap_or(u16::MAX)
}

fn most_severe_line(lines: &[JournalLine]) -> Option<&JournalLine> {
    [LineSeverity::Error, LineSeverity::Warning]
        .into_iter()
        .find_map(|severity| lines.iter().rev().find(|line| line.severity == severity))
        .or_else(|| lines.last())
}

fn telling_line(failed: &FailedUnit) -> TellingLine<'_> {
    match &failed.explanation {
        FailureExplanation::Explained(FailureCause {
            reason,
            journal_excerpt: JournalExcerpt::Lines(lines),
        }) => match most_severe_line(lines) {
            Some(line) => TellingLine::Journal { line, reason },
            None => TellingLine::Reason(reason),
        },
        FailureExplanation::Explained(FailureCause {
            reason,
            journal_excerpt: JournalExcerpt::Unreadable,
        }) => TellingLine::UnreadableJournal { reason },
        FailureExplanation::Reasoned(reason) => TellingLine::Reason(reason),
        FailureExplanation::Unexplained => TellingLine::Unexplained,
    }
}

fn suffix_reason<'a>(telling: &TellingLine<'a>) -> &'a str {
    match telling {
        TellingLine::Journal { reason, .. } | TellingLine::UnreadableJournal { reason } => reason,
        TellingLine::Reason(_) | TellingLine::Unexplained => "",
    }
}

impl<'a> FailurePanel<'a> {
    pub(super) fn height(&self) -> u16 {
        if self.newest_first.is_empty() {
            return 0;
        }
        let rows = u16::try_from(
            self.newest_first
                .len()
                .min(usize::from(u16::MAX - TEXT_ROW_HEIGHT)),
        )
        .expect("the rows are capped below u16::MAX");
        rows + TEXT_ROW_HEIGHT
    }

    fn marker_width(&self) -> u16 {
        u16::try_from(self.glyphs.failed.width().unwrap_or(1).max(1)).unwrap_or(1)
    }

    fn failures_within(&self, area: Rect) -> ShownFailures<'a> {
        let table_room = if self.newest_first.len() > usize::from(area.height) {
            let [table_room, _] =
                area.layout(&Layout::vertical([Fill(1), Length(TEXT_ROW_HEIGHT)]));
            table_room
        } else {
            area
        };
        let shown: Vec<&FailedUnit> = self
            .newest_first
            .iter()
            .copied()
            .take(usize::from(table_room.height))
            .collect();
        ShownFailures {
            hidden_failures: self.newest_first.len() - shown.len(),
            shown,
        }
    }

    pub(super) fn column_widths(&self, shown: &[&FailedUnit], width: u16) -> ColumnWidths {
        let marker = self.marker_width();
        let gap = COLUMN_GAP_WIDTH;
        let Some(after_marker) = marker
            .checked_add(gap)
            .and_then(|used| width.checked_sub(used))
        else {
            return ColumnWidths {
                marker: marker.min(width),
                label: 0,
                telling_line: 0,
                reason: 0,
            };
        };
        if after_marker == 0 {
            return ColumnWidths {
                marker,
                label: 0,
                telling_line: 0,
                reason: 0,
            };
        }

        let widest_label = shown
            .iter()
            .map(|failed| text_width(&failed.label))
            .max()
            .unwrap_or_default();
        let has_telling = shown
            .iter()
            .any(|failed| !matches!(telling_line(failed), TellingLine::Unexplained));
        if !has_telling {
            return ColumnWidths {
                marker,
                label: widest_label.min(after_marker),
                telling_line: 0,
                reason: 0,
            };
        }

        let label = if widest_label
            .checked_add(gap)
            .is_some_and(|used| used < after_marker)
        {
            widest_label
        } else if let Some(max_with_reserve) = TELLING_LINE_MIN_WIDTH
            .checked_add(gap)
            .filter(|&threshold| after_marker >= threshold)
            .and_then(|_| after_marker.checked_sub(gap + MIN_TELLING_RESERVE_WIDTH))
        {
            widest_label.min(max_with_reserve)
        } else {
            widest_label.min(after_marker)
        };

        let Some(after_label) = label
            .checked_add(gap)
            .and_then(|used| after_marker.checked_sub(used))
        else {
            return ColumnWidths {
                marker,
                label,
                telling_line: 0,
                reason: 0,
            };
        };
        if after_label == 0 {
            return ColumnWidths {
                marker,
                label,
                telling_line: 0,
                reason: 0,
            };
        }

        let widest_reason = shown
            .iter()
            .map(|failed| text_width(suffix_reason(&telling_line(failed))))
            .max()
            .unwrap_or_default();
        let reason_plus_telling = widest_reason
            .checked_add(gap)
            .and_then(|v| v.checked_add(TELLING_LINE_MIN_WIDTH));
        if widest_reason > 0
            && let Some(min_total) = reason_plus_telling
            && after_label >= min_total
        {
            let telling_line = after_label
                .checked_sub(gap)
                .and_then(|rem| rem.checked_sub(widest_reason))
                .unwrap_or(0);
            ColumnWidths {
                marker,
                label,
                telling_line,
                reason: widest_reason,
            }
        } else {
            ColumnWidths {
                marker,
                label,
                telling_line: after_label,
                reason: 0,
            }
        }
    }

    fn table_row(&self, failed: &FailedUnit, widths: ColumnWidths) -> Row<'static> {
        let fitted =
            |text: &str, width: u16| fit_width(text, usize::from(width), self.glyphs.ellipsis);
        let marker_cell = Line::from(self.glyphs.failed.to_string().fg(self.colors.unit));
        if widths.label == 0 {
            return Row::new([marker_cell]);
        }
        let label_cell = Line::from(
            fitted(&failed.label, widths.label)
                .fg(self.colors.unit)
                .bold(),
        );
        if widths.telling_line == 0 {
            return Row::new([marker_cell, label_cell]);
        }

        let telling = telling_line(failed);
        let telling_cell = match &telling {
            TellingLine::Journal { line, .. } => Line::from(
                fitted(&line.text, widths.telling_line).fg(match line.severity {
                    LineSeverity::Error => self.colors.error_line,
                    LineSeverity::Warning => self.colors.warning_line,
                    LineSeverity::Other => self.colors.log,
                }),
            ),
            TellingLine::UnreadableJournal { .. } => {
                Line::from(fitted(UNREADABLE_JOURNAL, widths.telling_line).fg(self.colors.log))
            }
            TellingLine::Reason(reason) => {
                Line::from(fitted(reason, widths.telling_line).fg(self.colors.log))
            }
            TellingLine::Unexplained => Line::default(),
        };

        if widths.reason == 0 {
            Row::new([marker_cell, label_cell, telling_cell])
        } else {
            let reason_cell =
                Line::from(fitted(suffix_reason(&telling), widths.reason).fg(self.colors.reason));
            Row::new([marker_cell, label_cell, telling_cell, reason_cell])
        }
    }

    fn render_rows(&self, area: Rect, buf: &mut Buffer) {
        if area.height == 0 || area.width == 0 || self.newest_first.is_empty() {
            return;
        }
        let shown_failures = self.failures_within(area);
        let widths = self.column_widths(&shown_failures.shown, area.width);
        let table_height = u16::try_from(shown_failures.shown.len())
            .expect("the shown failures fit the panel area");
        let [table_area, overflow_area] =
            area.layout(&Layout::vertical([Length(table_height), Fill(1)]));
        if table_height > 0 {
            Table::new(
                shown_failures
                    .shown
                    .iter()
                    .map(|failed| self.table_row(failed, widths)),
                widths.constraints(),
            )
            .column_spacing(COLUMN_GAP_WIDTH)
            .render(table_area, buf);
        }
        if shown_failures.hidden_failures > 0 && overflow_area.height > 0 {
            Line::from(format!(
                "{} {} more failed",
                self.glyphs.ellipsis, shown_failures.hidden_failures
            ))
            .fg(self.colors.overflow)
            .render(overflow_area, buf);
        }
    }
}

impl Widget for FailurePanel<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        if area.height == 0 || area.width == 0 {
            return;
        }
        let block = rule(
            self.colors.rule,
            self.glyphs.rule_corner,
            Line::from(" Failures ".fg(self.colors.title).bold()),
        );
        let inner = block.inner(area);
        block.render(area, buf);
        self.render_rows(inner, buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::boot_model::FailureKind;

    fn journal_line(severity: LineSeverity, text: &str) -> JournalLine {
        JournalLine {
            severity,
            text: text.to_owned(),
        }
    }

    fn explained(label: &str, lines: Vec<JournalLine>) -> FailedUnit {
        FailedUnit {
            unit: format!("{label}.service"),
            label: label.to_owned(),
            kind: FailureKind::Broke,
            explanation: FailureExplanation::Explained(FailureCause {
                reason: "status 1".to_owned(),
                journal_excerpt: JournalExcerpt::Lines(lines),
            }),
        }
    }

    fn told(failed: &FailedUnit) -> &str {
        match telling_line(failed) {
            TellingLine::Journal { line, .. } => &line.text,
            TellingLine::UnreadableJournal { .. } => UNREADABLE_JOURNAL,
            TellingLine::Reason(reason) => reason,
            TellingLine::Unexplained => "",
        }
    }

    fn rendered_lines(failures: &[FailedUnit], width: u16, height: u16) -> Vec<String> {
        let colors = FailureColors::default();
        let glyphs = Glyphs::default();
        let area = Rect::new(0, 0, width, height);
        let mut buf = Buffer::empty(area);
        FailurePanel {
            newest_first: failures.iter().collect(),
            colors: &colors,
            glyphs: &glyphs,
        }
        .render(area, &mut buf);
        (0..height)
            .map(|row| {
                let text: String = (0..width)
                    .map(|col| buf[(col, row)].symbol().to_owned())
                    .collect();
                text.trim_end().to_owned()
            })
            .collect()
    }

    #[test]
    fn the_newest_error_tells_why_a_unit_failed() {
        let failed = explained(
            "nvidia-powerd",
            vec![
                journal_line(LineSeverity::Error, "Failed to get system power limits"),
                journal_line(LineSeverity::Error, "Client has not registered"),
                journal_line(LineSeverity::Warning, "retrying"),
                journal_line(LineSeverity::Other, "shutting down"),
            ],
        );
        assert_eq!(told(&failed), "Client has not registered");
    }

    #[test]
    fn a_warning_tells_when_there_is_no_error() {
        let failed = explained(
            "web",
            vec![
                journal_line(LineSeverity::Warning, "port in use"),
                journal_line(LineSeverity::Other, "exiting"),
            ],
        );
        assert_eq!(told(&failed), "port in use");
    }

    #[test]
    fn the_last_line_tells_when_nothing_is_marked_severe() {
        let failed = explained(
            "uplink",
            vec![
                journal_line(LineSeverity::Other, "connected to upstream"),
                journal_line(LineSeverity::Other, "lost connection, giving up"),
            ],
        );
        assert_eq!(told(&failed), "lost connection, giving up");
        assert_eq!(suffix_reason(&telling_line(&failed)), "status 1");
    }

    #[test]
    fn without_journal_lines_the_reason_tells_and_no_suffix_repeats_it() {
        let failed = explained("tailscaled", Vec::new());
        assert_eq!(told(&failed), "status 1");
        assert_eq!(suffix_reason(&telling_line(&failed)), "");
    }

    #[test]
    fn height_is_one_title_row_plus_one_row_per_failure() {
        let colors = FailureColors::default();
        let glyphs = Glyphs::default();
        let empty = FailurePanel {
            newest_first: Vec::new(),
            colors: &colors,
            glyphs: &glyphs,
        };
        assert_eq!(empty.height(), 0);

        let failures = [
            explained(
                "web",
                vec![
                    journal_line(LineSeverity::Error, "a"),
                    journal_line(LineSeverity::Error, "b"),
                ],
            ),
            explained("db", Vec::new()),
        ];
        let panel = FailurePanel {
            newest_first: failures.iter().collect(),
            colors: &colors,
            glyphs: &glyphs,
        };
        assert_eq!(panel.height(), 3);
    }

    #[test]
    fn narrow_screens_hide_reason_first_to_protect_telling_line() {
        let failed = FailedUnit {
            unit: "nvidia-powerd.service".to_owned(),
            label: "nvidia-powerd".to_owned(),
            kind: FailureKind::Broke,
            explanation: FailureExplanation::Explained(FailureCause {
                reason: "exited with status 1".to_owned(),
                journal_excerpt: JournalExcerpt::Lines(vec![journal_line(
                    LineSeverity::Error,
                    "Failed to get system power limits",
                )]),
            }),
        };
        let colors = FailureColors::default();
        let glyphs = Glyphs::default();
        let panel = FailurePanel {
            newest_first: vec![&failed],
            colors: &colors,
            glyphs: &glyphs,
        };

        // 1 + 1 + 13 + 1 + 16 + 1 + 20 = 53 cols needed to keep both 16-col telling + 20-col reason
        let tight = panel.column_widths(&[&failed], 52);
        assert_eq!(tight.reason, 0);
        assert_eq!(tight.telling_line, 36);

        let just_fits = panel.column_widths(&[&failed], 53);
        assert_eq!(just_fits.reason, 20);
        assert_eq!(just_fits.telling_line, 16);

        let lines = rendered_lines(&[failed], 30, 2);
        assert_eq!(lines[1], "× nvidia-powerd Failed to get…");
    }

    #[test]
    fn failures_beyond_the_room_are_counted() {
        let failures = [
            explained("web", Vec::new()),
            explained("db", Vec::new()),
            explained("cache", Vec::new()),
            explained("queue", Vec::new()),
        ];
        let colors = FailureColors::default();
        let glyphs = Glyphs::default();
        let panel = FailurePanel {
            newest_first: failures.iter().collect(),
            colors: &colors,
            glyphs: &glyphs,
        };
        let shown_failures = panel.failures_within(Rect::new(0, 0, 60, 3));
        let shown_labels: Vec<&str> = shown_failures
            .shown
            .iter()
            .map(|failed| failed.label.as_str())
            .collect();
        assert_eq!(shown_labels, ["web", "db"]);
        assert_eq!(shown_failures.hidden_failures, 2);
        assert_eq!(
            panel
                .failures_within(Rect::new(0, 0, 60, 4))
                .hidden_failures,
            0
        );
        let one_inner_row = panel.failures_within(Rect::new(0, 0, 60, 1));
        assert!(one_inner_row.shown.is_empty());
        assert_eq!(one_inner_row.hidden_failures, 4);

        let lines = rendered_lines(&failures, 40, 2);
        assert_eq!(lines[1], "… 4 more failed");
    }
}
