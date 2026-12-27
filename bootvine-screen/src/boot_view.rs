pub mod console_palette;
mod failure_panel;
mod frame_cost_bench;
#[cfg(test)]
mod panel_render_tests;
mod run_timeline;
mod screen_chrome;
#[cfg(test)]
mod screen_render_fixtures;
mod screen_spacing;
mod shell_handover_summary;
mod stage_summary;
mod tree_height_fitting;
#[cfg(test)]
mod tree_render_tests;
mod unit_tree;

use std::{iter::once, rc::Rc, time::Duration};

use jiff::fmt::friendly::{Designator, FractionalUnit, Spacing, SpanPrinter};
use ratatui_core::{
    buffer::Buffer,
    layout::{
        Constraint::{self, Fill, Length},
        Layout, Rect,
    },
    style::Color,
    symbols::border,
    text::{Line, Span},
    widgets::Widget,
};
use ratatui_widgets::{block::Block, borders::Borders};
use unicode_truncate::UnicodeTruncateStr;
use unicode_width::UnicodeWidthStr;

use self::{
    failure_panel::FailurePanel,
    run_timeline::{DEFAULT_SLOWEST_RUNS_SHOWN, RunningRun, Timeline, TimelineRoom, timeline_room},
    screen_chrome::{Footer, Header, PasswordPopup, TotalTime},
    screen_spacing::{
        COLUMN_GAP_WIDTH, PANEL_MINIMUM_HEIGHT, RULED_ROW_HEIGHT, TEXT_ROW_HEIGHT, text_width,
    },
    stage_summary::Stages,
    tree_height_fitting::nodes_within_height,
    unit_tree::UnitTree,
};
pub use self::{
    screen_chrome::{PasswordPrompt, ShownPrompt},
    shell_handover_summary::ShellHandoverSummary,
};
use crate::{
    boot_model::{
        BootJobs, BootTreeNode, FailureKind, MilestoneRow, UnitKind, UnitStatus,
        boot_origin::BootOrigin,
    },
    screen_glyphs::Glyphs,
    screen_settings::{color_scheme::Colors, config_file::Timing},
};

const MIN_TIMELINE_HEIGHT: u16 = RULED_ROW_HEIGHT + PANEL_MINIMUM_HEIGHT;
const PINNED_TIMELINE_MIN_HEIGHT: u16 = RULED_ROW_HEIGHT + TEXT_ROW_HEIGHT;
const ENDED_TRUNK: &str = "   ";

const ELAPSED: SpanPrinter = SpanPrinter::new()
    .designator(Designator::Compact)
    .spacing(Spacing::None)
    .fractional(Some(FractionalUnit::Second))
    .precision(Some(1));

const RUNNING_ELAPSED: SpanPrinter = ELAPSED.precision(Some(2));

const WHOLE_UNITS: SpanPrinter = SpanPrinter::new()
    .designator(Designator::Compact)
    .spacing(Spacing::None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "PanelOptions exposes independent user-facing boolean panel toggles"
)]
pub struct PanelOptions {
    pub show_timeline: bool,
    pub pin_timeline: bool,
    pub max_timeline_runs: usize,
    pub show_failures: bool,
    pub compact_columns: bool,
}

impl Default for PanelOptions {
    fn default() -> Self {
        Self {
            show_timeline: true,
            pin_timeline: false,
            max_timeline_runs: DEFAULT_SLOWEST_RUNS_SHOWN,
            show_failures: true,
            compact_columns: false,
        }
    }
}

pub struct BootView<'a> {
    pub boot_jobs: &'a BootJobs,
    pub boot_projection: &'a BootProjection,
    pub screen_timing: &'a Timing,
    pub screen_look: ScreenLook,
    pub drawn_at: Duration,
    pub boot_origin: &'a BootOrigin,
    pub panels: PanelOptions,
    pub password_prompt: ShownPrompt<'a>,
}

#[derive(Clone, Debug, Default)]
pub struct ScreenLook {
    pub screen_colors: Colors,
    pub glyph_table: Rc<Glyphs>,
}

fn failures_with_own_cause<'a>(state: &'a BootJobs, look: &'a ScreenLook) -> FailurePanel<'a> {
    FailurePanel {
        newest_first: state
            .failed
            .iter()
            .rev()
            .filter(|failed| failed.kind != FailureKind::DependencyFailed)
            .collect(),
        colors: &look.screen_colors.failures,
        glyphs: &look.glyph_table,
    }
}

impl BootView<'_> {
    pub fn paint(self, palette: console_palette::ConsolePalette, buffer: &mut Buffer) {
        let area = buffer.area;
        self.render(area, buffer);
        palette.fit_frame(buffer);
    }

    fn timeline(&self) -> Timeline<'_> {
        let mut running: Vec<RunningRun> = BootTreeNode::depth_first(&self.boot_projection.forest)
            .filter_map(|node| match node {
                BootTreeNode::Unit {
                    unit,
                    unit_status:
                        UnitStatus::Running {
                            queued_at, since, ..
                        },
                    ..
                } if unit.unit_kind != UnitKind::Target => Some(RunningRun {
                    label: &unit.display_label,
                    queued_at: *queued_at,
                    since: *since,
                }),
                BootTreeNode::Unit { .. } | BootTreeNode::Stage { .. } => None,
            })
            .collect();
        running.sort_by_key(|run| run.since);
        Timeline {
            origin: self.boot_jobs.origin,
            now: self.drawn_at,
            root_switches: self
                .boot_jobs
                .finished_stages
                .iter()
                .map(|stage| stage.reached_at)
                .collect(),
            milestones: &self.boot_projection.milestones,
            finished: self
                .boot_jobs
                .finished_runs
                .iter()
                .filter(|run| {
                    run.finished_at
                        .checked_sub(run.started_at)
                        .unwrap_or_default()
                        >= self.screen_timing.hide_runs_shorter_than
                })
                .collect(),
            running,
            max_finished_runs: self.panels.max_timeline_runs,
            colors: &self.screen_look.screen_colors.timeline,
            glyphs: &self.screen_look.glyph_table,
        }
    }
}

impl Widget for BootView<'_> {
    fn render(mut self, area: Rect, buf: &mut Buffer) {
        self.drawn_at = self.boot_jobs.screen_clock(self.drawn_at);
        let forest = &self.boot_projection.forest;
        let pending_count = BootTreeNode::depth_first(forest).count();
        let header = Header {
            origin: self.boot_origin,
            total: if self.boot_jobs.finished_stages.is_empty() {
                TotalTime::Hidden
            } else {
                TotalTime::Shown(
                    self.drawn_at
                        .checked_sub(self.boot_jobs.origin)
                        .unwrap_or_default(),
                )
            },
            colors: &self.screen_look.screen_colors.header,
            glyphs: &self.screen_look.glyph_table,
        };
        let stages = Stages {
            state: self.boot_jobs,
            now: self.drawn_at,
            colors: &self.screen_look.screen_colors.stages,
            glyphs: &self.screen_look.glyph_table,
        };
        let footer = Footer {
            tally: self.boot_jobs.tally(),
            colors: &self.screen_look.screen_colors.footer,
            glyphs: &self.screen_look.glyph_table,
        };
        let [header_area, stage_area, body_area, footer_area] = area.layout(&Layout::vertical([
            Length(TEXT_ROW_HEIGHT),
            Length(stages.height()),
            Fill(1),
            Length(RULED_ROW_HEIGHT),
        ]));
        let timeline = (self.panels.show_timeline
            && matches!(timeline_room(body_area), TimelineRoom::Fits))
        .then(|| self.timeline());
        let failure_panel = (self.panels.show_failures && !self.boot_jobs.failed.is_empty())
            .then(|| failures_with_own_cause(self.boot_jobs, &self.screen_look));
        let heights = Heights::share(
            body_area.height,
            UnitTree::table_height(pending_count, 0),
            failure_panel.as_ref().map_or(0, FailurePanel::height),
            timeline.as_ref().map_or(0, Timeline::height),
            if self.panels.pin_timeline {
                TimelineRetention::Pinned
            } else {
                TimelineRetention::OverflowOnly
            },
        );
        let [tree_room, failure_area, timeline_area] = body_area.layout(&Layout::vertical([
            Length(heights.tree),
            Length(heights.failures),
            Length(heights.timeline),
        ]));
        let [_, tree_row_room] =
            tree_room.layout(&Layout::vertical([Length(TEXT_ROW_HEIGHT), Fill(1)]));
        let fitted_nodes = nodes_within_height(forest, usize::from(tree_row_room.height));
        let tree = UnitTree {
            phase: stages.current_phase(tree_room.width),
            tree_nodes: &fitted_nodes,
            compact_columns: self.panels.compact_columns,
            hidden: pending_count - shown_units(&fitted_nodes),
            now: self.drawn_at,
            hide_runs_shorter_than: self.screen_timing.hide_runs_shorter_than,
            colors: &self.screen_look.screen_colors.tree,
            glyphs: &self.screen_look.glyph_table,
        };
        let [tree_area, _] = tree_room.layout(&Layout::vertical([Length(tree.height()), Fill(1)]));

        header.render(header_area, buf);
        stages.render(stage_area, buf);
        tree.render(tree_area, buf);
        if heights.failures > 0
            && let Some(failure_panel) = failure_panel
        {
            failure_panel.render(failure_area, buf);
        }
        if heights.timeline > 0
            && let Some(timeline) = timeline
        {
            timeline.render(timeline_area, buf);
        }
        footer.render(footer_area, buf);
        if let ShownPrompt::Asking(asking) = &self.password_prompt {
            PasswordPopup {
                asking,
                colors: &self.screen_look.screen_colors.password,
                rejection_color: self.screen_look.screen_colors.failures.title,
                glyphs: &self.screen_look.glyph_table,
            }
            .render(area, buf);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TimelineRetention {
    OverflowOnly,
    Pinned,
}

struct Heights {
    tree: u16,
    failures: u16,
    timeline: u16,
}

impl Heights {
    #[expect(
        clippy::disallowed_methods,
        reason = "each panel gets whatever height is left after the ones before it, which is zero \
                  once the terminal is full"
    )]
    fn share(
        free: u16,
        tree_need: u16,
        failures_need: u16,
        timeline_need: u16,
        retention: TimelineRetention,
    ) -> Self {
        if retention == TimelineRetention::OverflowOnly || timeline_need == 0 {
            let body_area = Rect::new(0, 0, 1, free);
            let [_, beside_tree_minimum] =
                body_area.layout(&Layout::vertical([Length(PANEL_MINIMUM_HEIGHT), Fill(1)]));
            let [_, beside_tree] =
                body_area.layout(&Layout::vertical([Length(tree_need), Fill(1)]));
            let reserved = PANEL_MINIMUM_HEIGHT
                .min(failures_need)
                .min(beside_tree_minimum.height);
            let failures = failures_need.min(beside_tree.height).max(reserved);
            let failures = if failures >= RULED_ROW_HEIGHT {
                failures
            } else {
                0
            };
            let [_, leftover] = beside_tree.layout(&Layout::vertical([Length(failures), Fill(1)]));
            let timeline = if leftover.height >= MIN_TIMELINE_HEIGHT {
                timeline_need.min(leftover.height)
            } else {
                0
            };
            return Self {
                tree: free - failures - timeline,
                failures,
                timeline,
            };
        }

        let tree_floor = PANEL_MINIMUM_HEIGHT.min(tree_need);
        let raw_failures_floor = PANEL_MINIMUM_HEIGHT
            .min(failures_need)
            .min(free.saturating_sub(tree_floor));
        let failures_floor = if raw_failures_floor >= RULED_ROW_HEIGHT {
            raw_failures_floor
        } else {
            0
        };
        let non_failure_free = free.saturating_sub(failures_floor);
        let avail_for_timeline = non_failure_free.saturating_sub(tree_floor);
        let timeline_cap = (non_failure_free / 2).max(MIN_TIMELINE_HEIGHT);
        let raw_timeline_floor = timeline_need.min(timeline_cap).min(avail_for_timeline);
        let timeline_floor = if raw_timeline_floor >= PINNED_TIMELINE_MIN_HEIGHT {
            raw_timeline_floor
        } else {
            0
        };

        let tree_budget = free - failures_floor - timeline_floor;
        let tree_used = tree_need.min(tree_budget);
        let failures_budget = free - tree_used - timeline_floor;
        let failures_raw = failures_need.min(failures_budget).max(failures_floor);
        let failures = if failures_raw >= RULED_ROW_HEIGHT {
            failures_raw
        } else {
            0
        };
        let timeline_budget = free - tree_used - failures;
        let timeline = if timeline_floor > 0 {
            timeline_need.min(timeline_budget)
        } else {
            0
        };
        Self {
            tree: free - failures - timeline,
            failures,
            timeline,
        }
    }
}

#[doc(hidden)]
pub mod layout_parity {
    use std::time::Duration;

    use super::{Heights, TimelineRetention, failure_panel::FailurePanel, run_timeline::TimeAxis};
    use crate::{
        boot_model::{
            FailedUnit, FailureCause, FailureExplanation, FailureKind, JournalExcerpt, JournalLine,
            LineSeverity,
        },
        screen_glyphs::Glyphs,
        screen_settings::color_scheme::FailureColors,
    };

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct HeightsShareSnapshot {
        pub tree: u16,
        pub failures: u16,
        pub timeline: u16,
    }

    #[must_use]
    pub fn compute_heights_share(
        free: u16,
        tree_need: u16,
        failures_need: u16,
        timeline_need: u16,
        pin_timeline: bool,
    ) -> HeightsShareSnapshot {
        let retention = if pin_timeline {
            TimelineRetention::Pinned
        } else {
            TimelineRetention::OverflowOnly
        };
        let heights = Heights::share(free, tree_need, failures_need, timeline_need, retention);
        HeightsShareSnapshot {
            tree: heights.tree,
            failures: heights.failures,
            timeline: heights.timeline,
        }
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct TimeAxisSnapshot {
        pub step_secs: u64,
        pub span_secs: u64,
    }

    #[must_use]
    pub fn compute_time_axis(now_secs: u64, bar_cols: u16) -> TimeAxisSnapshot {
        let axis = TimeAxis::new(Duration::ZERO, Duration::from_secs(now_secs), bar_cols);
        TimeAxisSnapshot {
            step_secs: axis.step.as_secs(),
            span_secs: axis.span.as_secs(),
        }
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    pub struct JournalClassifiedSnapshot {
        pub severity: &'static str,
        pub text: String,
    }

    fn parse_severity(raw: &str) -> LineSeverity {
        match raw.to_ascii_lowercase().as_str() {
            "error" => LineSeverity::Error,
            "warning" => LineSeverity::Warning,
            _ => LineSeverity::Other,
        }
    }

    const fn severity_label(sev: LineSeverity) -> &'static str {
        match sev {
            LineSeverity::Error => "error",
            LineSeverity::Warning => "warning",
            LineSeverity::Other => "other",
        }
    }

    #[must_use]
    pub fn classify_journal_line(text: &str, reported: &str) -> JournalClassifiedSnapshot {
        let line = JournalLine::classified(text, parse_severity(reported));
        JournalClassifiedSnapshot {
            severity: severity_label(line.severity),
            text: line.text,
        }
    }

    #[derive(Clone, Copy, Debug)]
    pub struct FailureWidthInput<'a> {
        pub label: &'a str,
        pub reason: &'a str,
        pub journal_unreadable: bool,
        pub logs: &'a [(&'a str, &'a str)],
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct FailureColumnWidthsSnapshot {
        pub marker: u16,
        pub label: u16,
        pub telling: u16,
        pub reason: u16,
    }

    #[must_use]
    pub fn compute_failure_column_widths(
        items: &[FailureWidthInput<'_>],
        width: u16,
    ) -> FailureColumnWidthsSnapshot {
        let built: Vec<FailedUnit> = items
            .iter()
            .enumerate()
            .map(|(idx, item)| {
                let explanation = if item.journal_unreadable {
                    FailureExplanation::Explained(FailureCause {
                        reason: item.reason.to_owned(),
                        journal_excerpt: JournalExcerpt::Unreadable,
                    })
                } else if !item.logs.is_empty() {
                    let lines = item
                        .logs
                        .iter()
                        .map(|(text, sev)| JournalLine::classified(text, parse_severity(sev)))
                        .collect();
                    FailureExplanation::Explained(FailureCause {
                        reason: item.reason.to_owned(),
                        journal_excerpt: JournalExcerpt::Lines(lines),
                    })
                } else if !item.reason.is_empty() {
                    FailureExplanation::Reasoned(item.reason.to_owned())
                } else {
                    FailureExplanation::Unexplained
                };
                FailedUnit {
                    unit: format!("unit-{idx}.service"),
                    label: item.label.to_owned(),
                    kind: FailureKind::Broke,
                    explanation,
                }
            })
            .collect();
        let refs: Vec<&FailedUnit> = built.iter().collect();
        let colors = FailureColors::default();
        let glyphs = Glyphs::default();
        let panel = FailurePanel {
            newest_first: refs.clone(),
            colors: &colors,
            glyphs: &glyphs,
        };
        let widths = panel.column_widths(&refs, width);
        FailureColumnWidthsSnapshot {
            marker: widths.marker,
            label: widths.label,
            telling: widths.telling_line,
            reason: widths.reason,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct BootProjection {
    pub forest: Vec<BootTreeNode>,
    pub milestones: Vec<MilestoneRow>,
}

#[must_use]
pub fn project_boot(state: &BootJobs, timing: &Timing, now: Duration) -> BootProjection {
    #[expect(
        clippy::disallowed_methods,
        reason = "early in boot, before the keep window has passed, every finished unit is still kept"
    )]
    let keep_finished_after = state
        .screen_clock(now)
        .saturating_sub(timing.keep_finished_units_for);
    BootProjection {
        forest: state.waiting_forest(keep_finished_after),
        milestones: state.milestones(),
    }
}

fn rule(
    color: Color,
    frame: &'static border::Set<'static>,
    corner: &'static str,
    title: Line<'static>,
) -> Block<'static> {
    let titled: Vec<Span<'static>> = once(Span::styled(corner, color))
        .chain(title.spans)
        .collect();
    Block::new()
        .borders(Borders::TOP)
        .border_set(*frame)
        .border_style(color)
        .title(Line::from(titled))
}

fn shown_units(fitted_nodes: &[BootTreeNode]) -> usize {
    BootTreeNode::depth_first(fitted_nodes)
        .map(|node| match node {
            BootTreeNode::Stage { .. } => 1,
            BootTreeNode::Unit { folded_chain, .. } => 1 + folded_chain.len(),
        })
        .sum()
}

fn solved_widths(constraints: &[Constraint], width: u16) -> Rc<[Rect]> {
    Layout::horizontal(constraints)
        .spacing(COLUMN_GAP_WIDTH)
        .split(Rect::new(0, 0, width, TEXT_ROW_HEIGHT))
}

fn fit_width(text: &str, room: u16, ellipsis: &str) -> String {
    if text.width() <= usize::from(room) {
        return text.to_owned();
    }
    if room < text_width(ellipsis) {
        return ellipsis.unicode_truncate(usize::from(room)).0.to_owned();
    }
    let [kept_room, _] = Rect::new(0, 0, room, TEXT_ROW_HEIGHT)
        .layout(&Layout::horizontal([Fill(1), Length(text_width(ellipsis))]));
    let (kept, _) = text.unicode_truncate(usize::from(kept_room.width));
    format!("{kept}{ellipsis}")
}

fn unit_count(count: usize) -> String {
    match count {
        1 => "1 unit".to_owned(),
        count => format!("{count} units"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tree_takes_the_room_and_the_timeline_only_what_is_left() {
        let heights = Heights::share(30, 40, 0, 50, TimelineRetention::OverflowOnly);
        assert_eq!((heights.tree, heights.timeline), (30, 0));
        let heights = Heights::share(30, 12, 0, 50, TimelineRetention::OverflowOnly);
        assert_eq!((heights.tree, heights.timeline), (12, 18));
        let heights = Heights::share(30, 25, 0, 50, TimelineRetention::OverflowOnly);
        assert_eq!((heights.tree, heights.timeline), (30, 0));
        let heights = Heights::share(30, 12, 0, 8, TimelineRetention::OverflowOnly);
        assert_eq!((heights.tree, heights.timeline), (22, 8));
    }

    #[test]
    fn failures_come_before_the_timeline_and_keep_a_few_rows_beside_a_full_tree() {
        let heights = Heights::share(30, 12, 6, 50, TimelineRetention::OverflowOnly);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (12, 6, 12)
        );
        let heights = Heights::share(30, 40, 9, 50, TimelineRetention::OverflowOnly);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (26, 4, 0)
        );
        let heights = Heights::share(5, 40, 9, 50, TimelineRetention::OverflowOnly);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (5, 0, 0)
        );
    }

    #[test]
    fn pinned_timeline_reserves_adaptive_room_without_starving_the_tree() {
        // Portrait screen with an overflowing tree: full 9-row timeline stays intact.
        let heights = Heights::share(42, 50, 0, 9, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (33, 0, 9)
        );

        // Overflowing tree + failures: failures keeps 4 rows, timeline keeps 9 rows, tree takes rest.
        let heights = Heights::share(42, 50, 6, 9, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (29, 4, 9)
        );

        // Huge timeline on a compact landscape screen: capped at half non-failure space (50/50).
        let heights = Heights::share(20, 40, 0, 15, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (10, 0, 10)
        );

        // Small tree with huge timeline still lets timeline expand past its reserved floor.
        let heights = Heights::share(20, 6, 0, 15, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (6, 0, 14)
        );

        // Failure storm cannot wipe out a pinned timeline either.
        let heights = Heights::share(42, 10, 30, 9, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (10, 23, 9)
        );

        // Early boot with a single timeline entry (3 rows) still stays visible.
        let heights = Heights::share(40, 45, 0, 3, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (37, 0, 3)
        );

        // Tight screen still fits tree floor (4) + failures floor (4) + timeline (4).
        let heights = Heights::share(12, 40, 6, 9, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (4, 4, 4)
        );

        // Too tight for even 1 timeline bar beside tree + failure floors drops timeline gracefully.
        let heights = Heights::share(10, 40, 6, 9, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (6, 4, 0)
        );

        // Tiny terminal never panics or underflows.
        let heights = Heights::share(5, 40, 9, 50, TimelineRetention::Pinned);
        assert_eq!(
            (heights.tree, heights.failures, heights.timeline),
            (5, 0, 0)
        );
    }

    #[test]
    fn fit_width_never_exceeds_room_on_zero_or_narrow_columns() {
        assert_eq!(fit_width("systemd-udevd", 0, "…"), "");
        assert_eq!(fit_width("systemd-udevd", 0, "..."), "");
        assert_eq!(fit_width("systemd-udevd", 1, "..."), ".");
        assert_eq!(fit_width("systemd-udevd", 2, "..."), "..");
        assert_eq!(fit_width("systemd-udevd", 3, "..."), "...");
        assert_eq!(fit_width("systemd-udevd", 1, "…"), "…");
        assert_eq!(fit_width("中文测试", 3, "…"), "中…");
        assert_eq!(fit_width("中文测试", 2, "…"), "…");
        assert_eq!(fit_width("ok", 2, "..."), "ok");
    }
}
