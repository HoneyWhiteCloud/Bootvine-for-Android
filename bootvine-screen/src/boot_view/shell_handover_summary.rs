use std::time::Duration;

use ratatui_core::{
    buffer::Buffer,
    layout::{Constraint::Length, Layout, Rect},
    widgets::Widget,
};

use super::{
    failures_with_own_cause,
    screen_chrome::{Footer, Header, TotalTime},
    screen_spacing::{RULED_ROW_HEIGHT, TEXT_ROW_HEIGHT},
    stage_summary::Stages,
};
use crate::{
    boot_model::{BootState, boot_origin::BootOrigin},
    screen_settings::{color_scheme::Colors, font_glyphs::Glyphs},
};

pub struct ShellHandoverSummary<'a> {
    pub state: &'a BootState,
    pub colors: Colors,
    pub glyphs: &'a Glyphs,
    pub now: Duration,
    pub origin: &'a BootOrigin,
}

impl ShellHandoverSummary<'_> {
    fn stages(&self) -> Stages<'_> {
        Stages {
            state: self.state,
            now: self.now,
            colors: &self.colors.stages,
            glyphs: self.glyphs,
        }
    }

    #[must_use]
    pub fn height(&self) -> u16 {
        let total = usize::from(TEXT_ROW_HEIGHT)
            + usize::from(self.stages().height())
            + usize::from(failures_with_own_cause(self.state, &self.colors, self.glyphs).height())
            + usize::from(RULED_ROW_HEIGHT);
        u16::try_from(total.min(usize::from(u16::MAX))).expect("the height is capped at u16::MAX")
    }
}

impl Widget for ShellHandoverSummary<'_> {
    #[expect(
        clippy::disallowed_methods,
        reason = "boot timestamps mix systemd samples with this process's clock reads and can \
                  arrive out of order; showing zero keeps the boot screen up where a panic would \
                  blank the console"
    )]
    fn render(self, area: Rect, buf: &mut Buffer) {
        let stages = self.stages();
        let stage_height = stages.height();
        let fixed_chrome = TEXT_ROW_HEIGHT
            .checked_add(stage_height)
            .and_then(|rows| rows.checked_add(RULED_ROW_HEIGHT));
        let failure_budget = fixed_chrome
            .and_then(|chrome| area.height.checked_sub(chrome))
            .unwrap_or(0);
        let failure_panel = failures_with_own_cause(self.state, &self.colors, self.glyphs);
        let failure_height = failure_panel.height().min(failure_budget);
        let [header_area, stage_area, failure_area, footer_area] =
            area.layout(&Layout::vertical([
                Length(TEXT_ROW_HEIGHT),
                Length(stage_height),
                Length(failure_height),
                Length(RULED_ROW_HEIGHT),
            ]));
        Header {
            origin: self.origin,
            total: TotalTime::Shown(self.now.saturating_sub(self.state.origin)),
            colors: &self.colors.header,
            glyphs: self.glyphs,
        }
        .render(header_area, buf);
        stages.render(stage_area, buf);
        if failure_height > 0 {
            failure_panel.render(failure_area, buf);
        }
        Footer {
            tally: self.state.tally(),
            colors: &self.colors.footer,
            glyphs: self.glyphs,
        }
        .render(footer_area, buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::{
            FailedUnit, FailureCause, FailureExplanation, FailureKind, JournalExcerpt, JournalLine,
            LineSeverity, Phase,
        },
        boot_test_fixtures::test_vocabulary,
    };

    #[test]
    fn height_clamps_to_u16_max_without_overflow() {
        let mut state = BootState::new(Phase::Host, &test_vocabulary());
        state.failed.push(FailedUnit {
            unit: "noisy.service".to_owned(),
            label: "noisy".to_owned(),
            kind: FailureKind::Broke,
            explanation: FailureExplanation::Explained(FailureCause {
                reason: "crashed".to_owned(),
                journal_excerpt: JournalExcerpt::Lines(vec![
                    JournalLine::classified(
                        "line",
                        LineSeverity::Other
                    );
                    usize::from(u16::MAX)
                ]),
            }),
        });
        let summary = ShellHandoverSummary {
            state: &state,
            colors: Colors::default(),
            glyphs: &Glyphs::default(),
            now: Duration::from_secs(5),
            origin: &BootOrigin::default(),
        };
        assert_eq!(summary.height(), u16::MAX);
    }

    #[test]
    fn short_viewport_caps_failure_panel_so_footer_stays_rendered() {
        let mut state = BootState::new(Phase::Host, &test_vocabulary());
        for index in 0..6 {
            state.failed.push(FailedUnit {
                unit: format!("svc-{index}.service"),
                label: format!("svc-{index}"),
                kind: FailureKind::Broke,
                explanation: FailureExplanation::Explained(FailureCause {
                    reason: "exited with status 1".to_owned(),
                    journal_excerpt: JournalExcerpt::Lines(vec![
                        JournalLine::classified("log line 1", LineSeverity::Other),
                        JournalLine::classified("log line 2", LineSeverity::Other),
                        JournalLine::classified("log line 3", LineSeverity::Other),
                        JournalLine::classified("log line 4", LineSeverity::Other),
                        JournalLine::classified("log line 5", LineSeverity::Other),
                    ]),
                }),
            });
        }
        let summary = ShellHandoverSummary {
            state: &state,
            colors: Colors::default(),
            glyphs: &Glyphs::default(),
            now: Duration::from_secs(5),
            origin: &BootOrigin::default(),
        };
        assert!(summary.height() > 24);
        let area = Rect::new(0, 0, 80, 24);
        let mut buf = Buffer::empty(area);
        summary.render(area, &mut buf);
        let footer_row: String = (0..area.width)
            .map(|col| buf[(col, area.height - 1)].symbol())
            .collect::<String>()
            .trim_end()
            .to_owned();
        assert!(
            footer_row.contains("× 6 failed"),
            "footer was crowded out on 24-row viewport: {footer_row:?}"
        );
    }
}
