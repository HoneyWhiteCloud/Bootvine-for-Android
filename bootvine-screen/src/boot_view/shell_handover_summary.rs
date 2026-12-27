use std::time::Duration;

use ratatui_core::{
    buffer::Buffer,
    layout::{Constraint::Length, Layout, Rect},
    widgets::Widget,
};

use super::{
    ScreenLook, failures_with_own_cause,
    screen_chrome::{Footer, Header, TotalTime},
    screen_spacing::{RULED_ROW_HEIGHT, TEXT_ROW_HEIGHT},
    stage_summary::Stages,
};
use crate::boot_model::{BootJobs, boot_origin::BootOrigin};

pub struct ShellHandoverSummary<'a> {
    pub boot_jobs: &'a BootJobs,
    pub screen_look: ScreenLook,
    pub drawn_at: Duration,
    pub boot_origin: &'a BootOrigin,
}

impl ShellHandoverSummary<'_> {
    fn stages(&self) -> Stages<'_> {
        Stages {
            state: self.boot_jobs,
            now: self.drawn_at,
            colors: &self.screen_look.screen_colors.stages,
            glyphs: &self.screen_look.glyph_table,
        }
    }

    #[must_use]
    pub fn height(&self) -> u16 {
        let total = usize::from(TEXT_ROW_HEIGHT)
            + usize::from(self.stages().height())
            + usize::from(failures_with_own_cause(self.boot_jobs, &self.screen_look).height())
            + usize::from(RULED_ROW_HEIGHT);
        u16::try_from(total).unwrap_or(u16::MAX)
    }
}

impl Widget for ShellHandoverSummary<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        let stages = self.stages();
        let failure_panel = failures_with_own_cause(self.boot_jobs, &self.screen_look);
        let available = area
            .height
            .checked_sub(TEXT_ROW_HEIGHT + RULED_ROW_HEIGHT)
            .and_then(|remaining| remaining.checked_sub(stages.height()))
            .unwrap_or(0);
        let failure_height = failure_panel.height().min(available);
        let [header_area, stage_area, failure_area, footer_area] =
            area.layout(&Layout::vertical([
                Length(TEXT_ROW_HEIGHT),
                Length(stages.height()),
                Length(failure_height),
                Length(RULED_ROW_HEIGHT),
            ]));
        Header {
            origin: self.boot_origin,
            total: TotalTime::Shown(
                self.drawn_at
                    .checked_sub(self.boot_jobs.origin)
                    .unwrap_or_default(),
            ),
            colors: &self.screen_look.screen_colors.header,
            glyphs: &self.screen_look.glyph_table,
        }
        .render(header_area, buf);
        stages.render(stage_area, buf);
        if failure_height > 0 {
            failure_panel.render(failure_area, buf);
        }
        Footer {
            tally: self.boot_jobs.tally(),
            colors: &self.screen_look.screen_colors.footer,
            glyphs: &self.screen_look.glyph_table,
        }
        .render(footer_area, buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::{
            FailedUnit, FailureCause, FailureExplanation, FailureKind, JournalExcerpt, Phase,
        },
        boot_test_fixtures::test_vocabulary,
    };

    #[test]
    fn height_clamps_to_u16_max_without_overflow() {
        let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
        for index in 0..usize::from(u16::MAX) {
            state.failed.push(FailedUnit {
                unit: format!("noisy-{index}.service"),
                label: format!("noisy-{index}"),
                kind: FailureKind::Broke,
                explanation: FailureExplanation::Explained(FailureCause {
                    reason: "crashed".to_owned(),
                    journal_excerpt: JournalExcerpt::Lines(Vec::new()),
                }),
            });
        }
        let summary = ShellHandoverSummary {
            boot_jobs: &state,
            screen_look: ScreenLook::default(),
            drawn_at: Duration::from_secs(5),
            boot_origin: &BootOrigin::default(),
        };
        assert_eq!(summary.height(), u16::MAX);
    }

    #[test]
    fn short_viewport_caps_failure_panel_so_footer_stays_rendered() {
        let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
        for index in 0..24 {
            state.failed.push(FailedUnit {
                unit: format!("svc-{index}.service"),
                label: format!("svc-{index}"),
                kind: FailureKind::Broke,
                explanation: FailureExplanation::Explained(FailureCause {
                    reason: "exited with status 1".to_owned(),
                    journal_excerpt: JournalExcerpt::Lines(Vec::new()),
                }),
            });
        }
        let summary = ShellHandoverSummary {
            boot_jobs: &state,
            screen_look: ScreenLook::default(),
            drawn_at: Duration::from_secs(5),
            boot_origin: &BootOrigin::default(),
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
            footer_row.contains("× 24 failed"),
            "footer was crowded out on 24-row viewport: {footer_row:?}"
        );
    }
}
