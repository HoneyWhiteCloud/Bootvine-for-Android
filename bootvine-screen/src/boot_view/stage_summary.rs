use std::time::Duration;

use ratatui_core::{
    buffer::Buffer,
    layout::{Constraint::Length, Rect},
    style::Stylize,
    text::{Line, Span},
    widgets::Widget,
};
use ratatui_widgets::table::{Row, Table};

use super::{
    ELAPSED, fit_width,
    screen_spacing::{ANNOTATION_COLUMN_WIDTH, COLUMN_GAP_WIDTH, text_width},
    unit_count,
    unit_tree::TreeConnectors,
};
use crate::{
    boot_model::{BootJobs, BootProgress, Root, RunEnding},
    screen_glyphs::Glyphs,
    screen_settings::color_scheme::StageColors,
};

const AWAITING_MANAGER: &str = "waiting for the system manager";

pub(super) struct Stages<'a> {
    pub state: &'a BootJobs,
    pub now: Duration,
    pub colors: &'a StageColors,
    pub glyphs: &'a Glyphs,
}

struct Conclusion<'a> {
    finished: &'static str,
    took: Duration,
    handed_to: &'a str,
}

impl Stages<'_> {
    pub(super) fn height(&self) -> u16 {
        u16::try_from(self.state.finished_stages.len()).unwrap_or(u16::MAX)
    }

    fn conclusion(&self) -> Option<Conclusion<'_>> {
        if let RunEnding::ManagerExited { at } = self.state.run_ending {
            return Some(Conclusion {
                finished: "Shutdown",
                took: at.checked_sub(self.state.origin).unwrap_or_default(),
                handed_to: &self.state.shutdown_successor,
            });
        }
        (self.state.progress() == BootProgress::Finished).then(|| Conclusion {
            finished: "Boot",
            took: self.now.checked_sub(self.state.origin).unwrap_or_default(),
            handed_to: self
                .state
                .started_display_manager()
                .unwrap_or("the console"),
        })
    }

    fn finished_stage_cells(&self, compact: bool) -> Vec<FinishedStageCells> {
        let action = if compact { "" } else { "done in " };
        let connectors = TreeConnectors::from(self.glyphs.tree);
        self.state
            .finished_stages
            .iter()
            .map(|stage| FinishedStageCells {
                branch: connectors
                    .branch
                    .trim_end()
                    .to_owned()
                    .fg(self.colors.branches),
                label: format!(
                    "{:width$}",
                    stage.label,
                    width = usize::from(ANNOTATION_COLUMN_WIDTH - COLUMN_GAP_WIDTH)
                )
                .fg(self.colors.finished_label),
                done: format!(
                    "{} {action}{}",
                    self.glyphs.stage_done_mark,
                    ELAPSED.unsigned_duration_to_string(
                        &stage
                            .reached_at
                            .checked_sub(stage.started_at)
                            .unwrap_or_default()
                    )
                )
                .fg(self.colors.finished_time),
                units_separator: Span::from(self.glyphs.separator).fg(self.colors.unit_count),
                units: unit_count(stage.finished_units).fg(self.colors.unit_count),
                failed_separator: if stage.failed_units > 0 {
                    Span::from(self.glyphs.separator).fg(self.colors.failed_count)
                } else {
                    Span::default()
                },
                failed: if stage.failed_units > 0 {
                    format!("{} {} failed", self.glyphs.failed, stage.failed_units)
                        .fg(self.colors.failed_count)
                        .bold()
                } else {
                    Span::default()
                },
            })
            .collect()
    }

    fn concluded_phase(&self, conclusion: &Conclusion, width: u16) -> Line<'static> {
        let branch = TreeConnectors::from(self.glyphs.tree).last_branch;
        let mark = self.glyphs.stage_done_mark;
        let elapsed = ELAPSED.unsigned_duration_to_string(&conclusion.took);
        let separator = self.glyphs.separator;
        let mut summary = format!("{mark} {} finished in {elapsed}", conclusion.finished);
        let mut handoff = format!(" {separator} handing over to {}", conclusion.handed_to);
        let remaining = |text: &str| width.checked_sub(text_width(&branch) + text_width(text));
        if remaining(&summary).is_none_or(|room| text_width(&handoff) > room) {
            summary = format!("{mark} {} {elapsed}", conclusion.finished);
            handoff = remaining(&summary).map_or_else(String::new, |room| {
                fit_width(
                    &format!(" {separator} {}", conclusion.handed_to),
                    room,
                    self.glyphs.ellipsis,
                )
            });
        }
        Line::from(vec![
            branch.fg(self.colors.branches),
            summary.fg(self.colors.finished_time).bold(),
            handoff.fg(self.colors.current),
        ])
    }

    pub(super) fn current_phase(&self, width: u16) -> Line<'static> {
        if let Some(conclusion) = self.conclusion() {
            return self.concluded_phase(&conclusion, width);
        }
        let started_at = self
            .state
            .finished_stages
            .last()
            .map_or(self.state.origin, |stage| stage.reached_at);
        let elapsed = ELAPSED
            .unsigned_duration_to_string(&self.now.checked_sub(started_at).unwrap_or_default());
        Line::from(vec![
            TreeConnectors::from(self.glyphs.tree)
                .last_branch
                .fg(self.colors.branches),
            format!(
                "{:width$}",
                self.state.phase.label(),
                width = usize::from(ANNOTATION_COLUMN_WIDTH)
            )
            .fg(self.colors.current)
            .bold(),
            elapsed.fg(self.colors.current),
            if self.state.root == Root::Unresolved {
                format!(" {} {AWAITING_MANAGER}", self.glyphs.separator).fg(self.colors.current)
            } else {
                Span::default()
            },
        ])
    }
}

fn stage_widths(stage_cells: &[FinishedStageCells]) -> [u16; 7] {
    let widest = |cell: fn(&FinishedStageCells) -> &Span<'static>| {
        stage_cells
            .iter()
            .map(|cells| text_width(&cell(cells).content))
            .max()
            .unwrap_or_default()
    };
    [
        widest(|cells| &cells.branch),
        widest(|cells| &cells.label),
        widest(|cells| &cells.done),
        widest(|cells| &cells.units_separator),
        widest(|cells| &cells.units),
        widest(|cells| &cells.failed_separator),
        widest(|cells| &cells.failed),
    ]
}

impl Widget for Stages<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        if area.is_empty() || self.state.finished_stages.is_empty() {
            return;
        }
        let mut stage_cells = self.finished_stage_cells(false);
        let mut widths = stage_widths(&stage_cells);
        // Shorten the wording before Table can clip times or failure counts.
        let needed = widths.iter().sum::<u16>() + 6 * COLUMN_GAP_WIDTH;
        if needed > area.width {
            stage_cells = self.finished_stage_cells(true);
            widths = stage_widths(&stage_cells);
        }
        let rows = stage_cells.into_iter().map(|cells| {
            Row::new([
                cells.branch,
                cells.label,
                cells.done,
                cells.units_separator,
                cells.units,
                cells.failed_separator,
                cells.failed,
            ])
        });
        Table::new(rows, widths.map(Length))
            .column_spacing(COLUMN_GAP_WIDTH)
            .render(area, buf);
    }
}

struct FinishedStageCells {
    branch: Span<'static>,
    label: Span<'static>,
    done: Span<'static>,
    units_separator: Span<'static>,
    units: Span<'static>,
    failed_separator: Span<'static>,
    failed: Span<'static>,
}
