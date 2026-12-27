use std::time::Duration;

use crate::{
    boot_model::{BootChange, BootJobs, Phase},
    boot_view::{BootProjection, project_boot},
    screen_components::component::Component,
    screen_settings::config_file::Timing,
};

const PROJECTION_REFRESH: Duration = Duration::from_millis(100);

#[derive(Debug)]
pub enum BootScreenMessage {
    Changed(Vec<BootChange>),
    Tick,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PhaseChange {
    Entered(Phase),
    Unchanged,
}

pub struct BootScreen {
    pub boot_jobs: BootJobs,
    pub screen_timing: Timing,
    boot_projection: BootProjection,
    projected_at: Duration,
}

impl BootScreen {
    #[must_use]
    pub fn new(tracked: BootJobs, timing: Timing, now: Duration) -> Self {
        let now = tracked.screen_clock(now);
        let projection = project_boot(&tracked, &timing, now);
        Self {
            boot_jobs: tracked,
            screen_timing: timing,
            boot_projection: projection,
            projected_at: now,
        }
    }

    #[must_use]
    pub fn boot_projection(&self) -> &BootProjection {
        &self.boot_projection
    }

    pub fn project(&mut self, now: Duration) {
        let now = self.boot_jobs.screen_clock(now);
        self.boot_projection = project_boot(&self.boot_jobs, &self.screen_timing, now);
        self.projected_at = now;
    }
}

impl Component for BootScreen {
    type Message = BootScreenMessage;
    type Action = PhaseChange;

    fn update(&mut self, message: BootScreenMessage, now: Duration) -> PhaseChange {
        match message {
            BootScreenMessage::Changed(changes) => {
                let phase_before = self.boot_jobs.phase;
                changes
                    .into_iter()
                    .for_each(|change| self.boot_jobs.update(change));
                self.project(now);
                if self.boot_jobs.phase == phase_before {
                    PhaseChange::Unchanged
                } else {
                    PhaseChange::Entered(self.boot_jobs.phase)
                }
            }
            BootScreenMessage::Tick => {
                let since_projection = self
                    .boot_jobs
                    .screen_clock(now)
                    .checked_sub(self.projected_at)
                    .unwrap_or_default();
                if since_projection >= PROJECTION_REFRESH {
                    self.project(now);
                }
                PhaseChange::Unchanged
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::JobResult,
        boot_test_fixtures::{MS, queued_boot, running, tree_outline, waiting},
    };

    #[test]
    fn projection_follows_event_time_across_late_ticks_and_root_switch() {
        let jobs = queued_boot(
            Phase::Initrd,
            Duration::ZERO,
            [
                waiting("root.target", &["web.service"]),
                running("web.service", &[], MS),
            ],
        );
        let mut screen = BootScreen::new(jobs, Timing::default(), Duration::ZERO);
        let finished = BootChange::FinishJob {
            id: 2,
            result: JobResult::Done,
            at: 1000 * MS,
        };
        assert_eq!(
            screen.update(BootScreenMessage::Changed(vec![finished]), 800 * MS),
            PhaseChange::Unchanged
        );
        assert_eq!(screen.projected_at, 1000 * MS);
        screen.update(BootScreenMessage::Tick, 2000 * MS);
        screen.update(BootScreenMessage::Tick, 900 * MS);
        assert_eq!(screen.projected_at, 2000 * MS);
        assert_eq!(
            tree_outline(&screen.boot_projection().forest),
            ["root.target", "  web"]
        );
        screen.update(BootScreenMessage::Tick, 3100 * MS);
        assert_eq!(
            tree_outline(&screen.boot_projection().forest),
            ["root.target"]
        );
        let switch = BootChange::SwitchRoot { at: 3200 * MS };
        assert_eq!(
            screen.update(BootScreenMessage::Changed(vec![switch]), 3100 * MS),
            PhaseChange::Entered(Phase::Host)
        );
        assert_eq!(screen.projected_at, 3200 * MS);
    }
}
