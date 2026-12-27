use std::time::Duration;

use tracing::info;

use crate::{
    boot_model::{BootJobs, BootProgress},
    screen_components::{
        component::Component,
        screen_application::{Command, Subscription},
    },
    screen_settings::config_file::Timing,
};

pub const LATE_FAILURES_PATIENCE: Duration = Duration::from_millis(1200);

#[derive(Debug)]
pub enum WatchEnding {
    BootCompleted,
    ViewerLeft,
    ShellTookOver,
}

#[derive(Debug)]
pub enum Handover {
    Watching,
    HandingOver { deadline: Duration },
    SettlingForShell { deadline: Duration },
    Ended(WatchEnding),
}

#[derive(Debug)]
pub enum HandoverMessage {
    DeadlinePassed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShellStart {
    Starting,
    NotStarting,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StatusRelease {
    AtShutdown,
    Immediately,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DisplayManager {
    Running,
    NotRunning,
}

impl Component for Handover {
    type Message = HandoverMessage;
    type Action = Vec<Command>;

    fn update(&mut self, message: HandoverMessage, now: Duration) -> Vec<Command> {
        match message {
            HandoverMessage::DeadlinePassed => self.deadline_passed(now),
        }
    }
}

impl Handover {
    fn deadline_passed(&mut self, now: Duration) -> Vec<Command> {
        if self.deadline().is_none_or(|deadline| now < deadline) {
            return Vec::new();
        }
        match self {
            Self::HandingOver { .. } => {
                info!("nothing took the console, switching back");
                *self = Self::Ended(WatchEnding::BootCompleted);
                Vec::new()
            }
            Self::SettlingForShell { .. } => {
                *self = Self::Ended(WatchEnding::ShellTookOver);
                vec![Command::StayInFront]
            }
            Self::Watching | Self::Ended(_) => Vec::new(),
        }
    }

    pub fn subscriptions(&self) -> impl Iterator<Item = Subscription> + use<> {
        self.deadline().map(Subscription::DeadlineAt).into_iter()
    }

    #[must_use]
    pub fn deadline(&self) -> Option<Duration> {
        match self {
            Self::HandingOver { deadline } | Self::SettlingForShell { deadline } => Some(*deadline),
            Self::Watching | Self::Ended(_) => None,
        }
    }

    pub fn follow_boot(&mut self, boot: &BootJobs, timing: &Timing, now: Duration) {
        if !matches!(self, Self::Watching) {
            return;
        }
        let (reached, wait) = if let Some(display_manager) = boot.started_display_manager() {
            (display_manager, timing.wait_for_display_manager)
        } else if boot.progress() == BootProgress::Finished {
            (
                boot.root.unit().unwrap_or("boot"),
                timing.keep_final_frame_for,
            )
        } else {
            return;
        };
        info!(unit = reached, "reached, handing the console over");
        *self = Self::HandingOver {
            deadline: now.checked_add(wait).unwrap_or(Duration::MAX),
        };
    }

    pub fn settle_for_shell(&mut self, now: Duration) {
        *self = Self::SettlingForShell {
            deadline: now
                .checked_add(LATE_FAILURES_PATIENCE)
                .unwrap_or(Duration::MAX),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::{ActiveState, Activity, BootChange},
        boot_test_fixtures::{HANDOFF_UNIT, MS, nested_boot_sample, queue_unit, waiting},
    };

    #[test]
    fn display_manager_start_hands_over_before_the_boot_completes() {
        let mut state = nested_boot_sample();
        queue_unit(&mut state, 20, waiting(HANDOFF_UNIT, &[]), 500 * MS);
        let timing = Timing::default();
        let mut handover = Handover::Watching;
        handover.follow_boot(&state, &timing, 1000 * MS);
        assert!(matches!(handover, Handover::Watching));
        state.update(BootChange::UpdateActivity {
            unit: HANDOFF_UNIT.to_owned(),
            activity: Activity {
                state: ActiveState::Active,
                ..Activity::default()
            },
        });
        handover.follow_boot(&state, &timing, 6000 * MS);
        assert_eq!(state.progress(), BootProgress::InProgress);
        assert_eq!(
            handover.deadline(),
            Some(6000 * MS + timing.wait_for_display_manager)
        );
        handover.follow_boot(&state, &timing, 9000 * MS);
        assert_eq!(
            handover.deadline(),
            Some(6000 * MS + timing.wait_for_display_manager)
        );
    }

    #[test]
    fn handover_deadlines_clamp_at_duration_max_without_panicking() {
        let mut state = nested_boot_sample();
        state.update(BootChange::BootFinished);
        let timing = Timing {
            keep_final_frame_for: Duration::MAX,
            ..Timing::default()
        };
        let mut handover = Handover::Watching;
        handover.follow_boot(&state, &timing, Duration::from_secs(10));
        assert_eq!(handover.deadline(), Some(Duration::MAX));

        handover.settle_for_shell(Duration::MAX);
        assert_eq!(handover.deadline(), Some(Duration::MAX));
    }
}
