use std::{
    collections::{HashMap, hash_map::Entry},
    time::Duration,
};

use super::{
    ActiveState, Activity, BootJobs, BootProgress, DisplayHandoff, FailedUnit, FailureCause,
    FailureExplanation, FailureKind, FinishedRun, FinishedStage, JobKind, JobResult, JobTracking,
    JournalLines, ManagerVocabulary, Outcome, PendingJob, PendingRun, Phase, Progress, Root,
    RunDeadline, RunEnding, RunOutcome, ShellJob, ShellReadiness, Tally, TransitionTime, UnitFacts,
    UnitKind, UnitRecord, unit_facts::display_label,
};

impl UnitRecord {
    fn transition_started(&self, kind: JobKind) -> TransitionTime {
        match kind {
            JobKind::TakesDown => self.activity.active_exit,
            JobKind::BringsUp | JobKind::Unknown => self.activity.inactive_exit,
        }
    }

    pub(super) fn pending_run(&self, job: PendingJob) -> PendingRun {
        match self.activity.state {
            ActiveState::Activating | ActiveState::Deactivating | ActiveState::Reloading => {
                PendingRun::RunningSince(match self.transition_started(job.kind) {
                    TransitionTime::At(started_at) => started_at,
                    TransitionTime::Unreported => job.queued_at,
                })
            }
            ActiveState::Failed => PendingRun::FailedWhileQueued,
            ActiveState::Unknown | ActiveState::Active | ActiveState::Inactive => {
                PendingRun::Waiting
            }
        }
    }

    pub(super) fn run_deadline(&self, job: PendingJob, since: Duration) -> RunDeadline {
        let timeouts = self.facts.timeouts;
        let transition = match job.kind {
            JobKind::TakesDown => timeouts.stop,
            JobKind::BringsUp | JobKind::Unknown => timeouts.start,
        };
        transition
            .deadline_from(since)
            .min(timeouts.job_running.deadline_from(since))
            .min(timeouts.job.deadline_from(job.queued_at))
    }

    fn finished_bringing_up(&self) -> bool {
        matches!(self.progress, Progress::Finished(_))
            && self.last_job_kind != Some(JobKind::TakesDown)
    }
}

impl BootJobs {
    #[must_use]
    pub fn new(phase: Phase, vocabulary: &ManagerVocabulary) -> Self {
        let handoff = match phase {
            Phase::Initrd | Phase::Host => DisplayHandoff::ToUnit(vocabulary.handoff_unit.clone()),
            Phase::User | Phase::Shutdown => DisplayHandoff::NotExpected,
        };
        Self {
            phase,
            origin: Duration::ZERO,
            root: Root::Unresolved,
            failed: Vec::new(),
            finished_stages: Vec::new(),
            finished_runs: Vec::new(),
            handoff,
            handoff_started: false,
            run_ending: RunEnding::Ongoing,
            milestone_targets: vocabulary.milestones_for(phase),
            shell_units: vocabulary.shell_units.clone(),
            shutdown_successor: vocabulary.shutdown_successor.clone(),
            units: HashMap::new(),
            jobs: HashMap::new(),
            latest_report: Duration::ZERO,
        }
    }

    pub fn set_root(&mut self, root: String) {
        if self.phase == Phase::User && !self.milestone_targets.contains(&root) {
            self.milestone_targets.push(root.clone());
        }
        if !matches!(&self.root, Root::Queued(current) if current == &root) {
            let already_queued = self.units.get(&root).is_some_and(|record| {
                matches!(
                    record.progress,
                    Progress::Pending(PendingJob {
                        kind: JobKind::BringsUp,
                        ..
                    })
                ) || record.finished_bringing_up()
            });
            self.root = if already_queued {
                Root::Queued(root)
            } else {
                Root::Awaiting(root)
            };
        }
    }

    pub fn track_unit(&mut self, facts: UnitFacts, activity: Activity) {
        let failed = (activity.state == ActiveState::Failed)
            .then(|| (facts.name.clone(), display_label(&facts)));
        match self.units.entry(facts.name.clone()) {
            Entry::Occupied(mut entry) => {
                let record = entry.get_mut();
                record.facts = facts;
                record.activity = record.activity.merge(activity);
            }
            Entry::Vacant(entry) => {
                entry.insert(UnitRecord {
                    facts,
                    activity,
                    progress: Progress::Untouched,
                    last_job_kind: None,
                });
            }
        }
        self.latest_report = activity
            .reported_times()
            .fold(self.latest_report, Duration::max);
        if let Some((unit, label)) = failed {
            self.record_failure(&unit, label, FailureKind::Broke);
        }
    }

    pub fn update_activity(&mut self, unit: &str, activity: Activity) {
        let Some(record) = self.units.get_mut(unit) else {
            return;
        };
        record.activity = record.activity.merge(activity);
        self.latest_report = activity
            .reported_times()
            .fold(self.latest_report, Duration::max);
        if activity.state == ActiveState::Failed {
            let label = display_label(&record.facts);
            self.record_failure(unit, label, FailureKind::Broke);
        }
    }

    fn record_failure(&mut self, unit: &str, label: String, kind: FailureKind) {
        match self.failed.iter_mut().find(|failed| failed.unit == unit) {
            Some(known) if kind != FailureKind::Broke => known.kind = kind,
            Some(_) => {}
            None => self.failed.push(FailedUnit {
                unit: unit.to_owned(),
                label,
                kind,
                explanation: FailureExplanation::Unexplained,
            }),
        }
    }

    pub fn reason_failure(&mut self, unit: &str, reason: String) {
        if let Some(failed) = self.failed.iter_mut().find(|failed| {
            failed.unit == unit && failed.explanation == FailureExplanation::Unexplained
        }) {
            failed.explanation = FailureExplanation::Reasoned(reason);
        }
    }

    pub fn explain_failure(&mut self, unit: &str, cause: FailureCause) {
        if let Some(failed) = self.failed.iter_mut().find(|failed| failed.unit == unit) {
            failed.explanation = FailureExplanation::Explained(cause);
        }
    }

    #[must_use]
    pub fn shell_job(&self) -> ShellJob {
        if self
            .jobs
            .values()
            .any(|unit| self.shell_units.contains(unit))
        {
            ShellJob::Queued
        } else {
            ShellJob::NotQueued
        }
    }

    #[must_use]
    pub fn journal_lines(&self) -> JournalLines {
        if self.failed.iter().any(|failed| {
            failed.kind != FailureKind::DependencyFailed
                && !matches!(failed.explanation, FailureExplanation::Explained(_))
        }) {
            JournalLines::Awaited
        } else {
            JournalLines::Complete
        }
    }

    #[must_use]
    pub fn shell_readiness(&self) -> ShellReadiness {
        match (self.shell_job(), self.journal_lines()) {
            (ShellJob::Queued, JournalLines::Complete) => ShellReadiness::Settled,
            (ShellJob::NotQueued, _) | (_, JournalLines::Awaited) => ShellReadiness::Waiting,
        }
    }

    pub fn queue_job(&mut self, id: u32, unit: &str, kind: JobKind, at: Duration) {
        if self.enqueue(id, unit, kind, at) == JobTracking::Tracked
            && kind == JobKind::BringsUp
            && self.root == Root::Awaiting(unit.to_owned())
        {
            self.root = Root::Queued(unit.to_owned());
        }
    }

    fn enqueue(&mut self, id: u32, unit: &str, kind: JobKind, at: Duration) -> JobTracking {
        if let Some(tracked) = self.jobs.get(&id) {
            return if tracked == unit {
                JobTracking::Tracked
            } else {
                JobTracking::IdTaken
            };
        }
        let Some(record) = self.units.get_mut(unit) else {
            return JobTracking::UnknownUnit;
        };
        if let Progress::Pending(previous) = record.progress {
            self.jobs.remove(&previous.id);
        }
        record.progress = Progress::Pending(PendingJob {
            id,
            queued_at: at,
            kind,
        });
        record.last_job_kind = Some(kind);
        self.latest_report = self.latest_report.max(at);
        self.jobs.insert(id, unit.to_owned());
        JobTracking::Tracked
    }

    pub fn finish_job(&mut self, id: u32, result: JobResult, at: Duration) {
        self.latest_report = self.latest_report.max(at);
        let Some(unit) = self.jobs.remove(&id) else {
            return;
        };
        let outcome = match result {
            JobResult::Done => Outcome::Succeeded { at },
            JobResult::Skipped | JobResult::Canceled | JobResult::Collected => Outcome::Abandoned,
            JobResult::Failed => Outcome::Failed(FailureKind::Broke),
            JobResult::Timeout => Outcome::Failed(FailureKind::TimedOut),
            JobResult::Dependency => Outcome::Failed(FailureKind::DependencyFailed),
        };
        let Some(record) = self.units.get_mut(&unit) else {
            return;
        };
        let job = match record.progress {
            Progress::Pending(job) if job.id == id => job,
            _ => return,
        };
        let label = display_label(&record.facts);
        record.progress = Progress::Finished(outcome);
        let started_at = record.transition_started(job.kind);
        let is_target = record.facts.kind == UnitKind::Target;
        if let Outcome::Failed(kind) = outcome {
            self.record_failure(&unit, label.clone(), kind);
        }
        if let TransitionTime::At(started_at) = started_at
            && job.kind != JobKind::Unknown
            && (self.origin..=at).contains(&started_at)
            && !is_target
        {
            self.finished_runs.push(FinishedRun {
                label,
                started_at,
                finished_at: at,
                outcome: match outcome {
                    Outcome::Failed(_) => RunOutcome::Failed,
                    Outcome::Succeeded { .. } | Outcome::Abandoned => RunOutcome::Ended,
                },
            });
        }
    }

    pub fn switch_root(&mut self, at: Duration) {
        if self.started_display_manager().is_some() {
            self.handoff_started = true;
        }
        let finished_here = self
            .units
            .values()
            .filter(|record| {
                matches!(
                    record.progress,
                    Progress::Finished(Outcome::Succeeded { .. } | Outcome::Abandoned)
                )
            })
            .count();
        let started_at = self
            .finished_stages
            .last()
            .map_or(self.origin, |stage| stage.reached_at);
        let at = at.max(started_at).max(self.origin);
        self.latest_report = self.latest_report.max(at);
        self.finished_stages.push(FinishedStage {
            label: self.phase.label(),
            finished_units: finished_here,
            failed_units: self
                .units
                .values()
                .filter(|record| {
                    matches!(record.progress, Progress::Finished(Outcome::Failed(_)))
                        || record.activity.state == ActiveState::Failed
                })
                .count(),
            started_at,
            reached_at: at,
        });
        self.phase = Phase::Host;
        self.root = Root::Unresolved;
        self.units.clear();
        self.jobs.clear();
    }

    pub fn forget_jobs(&mut self) {
        self.jobs.clear();
        self.units
            .values_mut()
            .filter(|record| matches!(record.progress, Progress::Pending(_)))
            .for_each(|record| record.progress = Progress::Untouched);
    }

    #[must_use]
    pub fn progress(&self) -> BootProgress {
        let (Phase::Host | Phase::User) = self.phase else {
            return BootProgress::InProgress;
        };
        let root_finished = matches!(
            &self.root,
            Root::Queued(root)
                if self
                    .units
                    .get(root)
                    .is_some_and(UnitRecord::finished_bringing_up)
        );
        if self.run_ending == RunEnding::BootFinished || root_finished {
            BootProgress::Finished
        } else {
            BootProgress::InProgress
        }
    }

    #[must_use]
    pub fn started_display_manager(&self) -> Option<&str> {
        let DisplayHandoff::ToUnit(unit) = &self.handoff else {
            return None;
        };
        match self.units.get(unit) {
            Some(record) => match record.activity.state {
                ActiveState::Unknown | ActiveState::Inactive => None,
                ActiveState::Activating
                | ActiveState::Active
                | ActiveState::Deactivating
                | ActiveState::Reloading
                | ActiveState::Failed => Some(unit),
            },
            None if self.handoff_started => Some(unit),
            None => None,
        }
    }

    #[must_use]
    pub fn tally(&self) -> Tally {
        let carried = Tally {
            done: self
                .finished_stages
                .iter()
                .map(|stage| stage.finished_units)
                .sum(),
            failed: self.failed.len(),
            ..Tally::default()
        };
        self.units.values().fold(carried, |mut tally, record| {
            match record.progress {
                Progress::Pending(job) => match record.pending_run(job) {
                    PendingRun::RunningSince(_) => tally.running += 1,
                    PendingRun::Waiting => tally.waiting += 1,
                    PendingRun::FailedWhileQueued => {}
                },
                Progress::Finished(Outcome::Succeeded { .. } | Outcome::Abandoned) => {
                    tally.done += 1;
                }
                Progress::Finished(Outcome::Failed(_)) | Progress::Untouched => {}
            }
            tally
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::{
            BootChange, BootTreeNode, JournalExcerpt, JournalLine, LineSeverity, TimeLimit,
            UnitStatus, UnitTimeouts,
        },
        boot_test_fixtures::{
            HANDOFF_UNIT, MS, activating, facts, nested_boot_sample as sample, queue_unit,
            queued_boot, running, test_vocabulary, waiting,
        },
    };

    #[derive(Debug, PartialEq, Eq)]
    struct KindOfFailure<'state> {
        unit: &'state str,
        kind: FailureKind,
    }

    fn failure_kinds(state: &BootJobs) -> Vec<KindOfFailure<'_>> {
        state
            .failed
            .iter()
            .map(|failed| KindOfFailure {
                unit: &failed.unit,
                kind: failed.kind,
            })
            .collect()
    }

    #[test]
    fn job_results_keep_their_failure_kind() {
        let mut state = sample();
        state.finish_job(4, JobResult::Timeout, 2000 * MS);
        state.finish_job(3, JobResult::Dependency, 2000 * MS);
        assert_eq!(
            failure_kinds(&state),
            [
                KindOfFailure {
                    unit: "nm.service",
                    kind: FailureKind::TimedOut
                },
                KindOfFailure {
                    unit: "nm-wait.service",
                    kind: FailureKind::DependencyFailed
                },
            ]
        );
    }

    #[test]
    fn a_collected_job_on_a_multi_device_mount_source_is_not_a_failure() {
        let mut state = BootJobs::new(Phase::Initrd, &test_vocabulary());
        queue_unit(
            &mut state,
            1,
            waiting("dev-nvme0n1p1:-dev-nvme1n1p3.device", &[]),
            500 * MS,
        );
        state.finish_job(1, JobResult::Collected, 2000 * MS);
        assert!(state.failed.is_empty());
        assert_eq!(state.tally().failed, 0);
    }

    #[test]
    fn a_unit_entering_the_failed_state_counts_without_a_failed_job() {
        let mut state = sample();
        state.update_activity(
            "nm.service",
            Activity {
                state: ActiveState::Failed,
                ..Activity::default()
            },
        );
        assert_eq!(
            failure_kinds(&state),
            [KindOfFailure {
                unit: "nm.service",
                kind: FailureKind::Broke
            }]
        );
        assert_eq!(
            state.tally(),
            Tally {
                done: 0,
                running: 1,
                waiting: 5,
                failed: 1,
            }
        );
        assert!(
            BootTreeNode::depth_first(&state.waiting_forest(Duration::MAX)).any(
                |node| matches!(node, BootTreeNode::Unit {
                    unit, unit_status: UnitStatus::Failed(FailureKind::Broke), ..
                } if unit.display_label == "nm")
            )
        );
        state.finish_job(4, JobResult::Timeout, 2000 * MS);
        assert_eq!(
            failure_kinds(&state),
            [KindOfFailure {
                unit: "nm.service",
                kind: FailureKind::TimedOut
            }]
        );
        assert_eq!(state.tally().failed, 1);
    }

    #[test]
    fn an_explanation_attaches_to_its_failed_unit() {
        let mut state = sample();
        let cause = FailureCause {
            reason: "exited with status 1".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                "no carrier",
                LineSeverity::Other,
            )]),
        };
        state.explain_failure("nm.service", cause.clone());
        assert!(state.failed.is_empty());
        state.finish_job(4, JobResult::Failed, 2000 * MS);
        state.explain_failure("nm.service", cause.clone());
        assert_eq!(
            state.failed[0].explanation,
            FailureExplanation::Explained(cause)
        );
    }

    #[test]
    fn a_shell_waits_for_its_start_job_and_the_journal_lines_of_every_failure() {
        let mut state = sample();
        assert_eq!(state.shell_job(), ShellJob::NotQueued);
        state.finish_job(4, JobResult::Failed, 2000 * MS);
        assert_eq!(state.journal_lines(), JournalLines::Awaited);
        state.reason_failure("nm.service", "exited with status 1".to_owned());
        assert_eq!(state.journal_lines(), JournalLines::Awaited);
        state.explain_failure(
            "nm.service",
            FailureCause {
                reason: "exited with status 1".to_owned(),
                journal_excerpt: JournalExcerpt::Lines(Vec::new()),
            },
        );
        assert_eq!(state.journal_lines(), JournalLines::Complete);
        state.reason_failure("nm.service", "exited with status 1".to_owned());
        assert_eq!(state.journal_lines(), JournalLines::Complete);
        queue_unit(&mut state, 30, waiting("emergency.service", &[]), 2100 * MS);
        assert_eq!(state.shell_job(), ShellJob::Queued);
    }

    #[test]
    fn failures_are_listed_and_not_counted_as_done() {
        let mut state = sample();
        state.finish_job(4, JobResult::Failed, 2000 * MS);
        assert_eq!(
            state
                .failed
                .iter()
                .map(|failed| failed.label.as_str())
                .collect::<Vec<_>>(),
            ["nm"]
        );
        let tally = state.tally();
        assert_eq!(tally.failed, 1);
        assert_eq!(tally.done, 0);
        assert_eq!(tally.running, 1);
        assert_eq!(tally.waiting, 5);
    }

    #[test]
    fn boot_completes_when_the_root_job_is_gone() {
        let mut state = sample();
        assert_eq!(state.progress(), BootProgress::InProgress);
        (1..=7).for_each(|id| state.finish_job(id, JobResult::Done, 5000 * MS));
        assert_eq!(state.progress(), BootProgress::Finished);
    }

    #[test]
    fn reconnecting_keeps_the_boot_running() {
        let mut state = sample();
        state.forget_jobs();
        assert_eq!(state.progress(), BootProgress::InProgress);
    }

    #[test]
    fn reconnecting_keeps_the_finished_units() {
        let mut state = sample();
        state.finish_job(7, JobResult::Done, 2000 * MS);
        let tally = state.tally();
        let milestones = state.milestones();
        state.forget_jobs();
        assert_eq!(state.tally().done, tally.done);
        assert_eq!(state.milestones(), milestones);
        assert!(!milestones.is_empty());
    }

    #[test]
    fn boot_completes_once_the_requeued_root_job_is_gone() {
        let mut state = sample();
        state.forget_jobs();
        state.queue_job(20, "graphical.target", JobKind::BringsUp, 6000 * MS);
        assert_eq!(state.progress(), BootProgress::InProgress);
        state.finish_job(20, JobResult::Done, 7000 * MS);
        assert_eq!(state.progress(), BootProgress::Finished);
    }

    #[test]
    fn display_manager_activation_does_not_complete_the_boot() {
        let mut state = sample();
        queue_unit(&mut state, 20, waiting(HANDOFF_UNIT, &[]), 500 * MS);
        assert_eq!(state.started_display_manager(), None);
        state.update_activity(HANDOFF_UNIT, activating(6000 * MS));
        assert_eq!(state.progress(), BootProgress::InProgress);
        assert_eq!(state.started_display_manager(), Some(HANDOFF_UNIT));
    }

    #[test]
    fn boot_finished_hands_the_console_over() {
        let mut state = sample();
        queue_unit(&mut state, 20, waiting(HANDOFF_UNIT, &[]), 500 * MS);
        state.update(BootChange::BootFinished);
        assert_eq!(state.progress(), BootProgress::Finished);
    }

    #[test]
    fn boot_finished_is_ignored_in_the_initrd() {
        let mut state = BootJobs::new(Phase::Initrd, &test_vocabulary());
        state.update(BootChange::BootFinished);
        assert_eq!(state.progress(), BootProgress::InProgress);
    }

    #[test]
    fn switching_root_freezes_the_initrd_summary() {
        let mut state = queued_boot(
            Phase::Initrd,
            Duration::ZERO,
            [waiting("initrd.target", &[]), waiting("sysroot.mount", &[])],
        );
        state.finish_job(2, JobResult::Done, 1000 * MS);
        state.finish_job(1, JobResult::Done, 1500 * MS);
        assert_eq!(state.progress(), BootProgress::InProgress);
        state.switch_root(2000 * MS);
        assert_eq!(state.phase, Phase::Host);
        assert_eq!(
            state.finished_stages,
            [FinishedStage {
                label: "Initrd",
                finished_units: 2,
                failed_units: 0,
                started_at: Duration::ZERO,
                reached_at: 2000 * MS,
            }]
        );
        assert_eq!(state.milestones()[0].reached_at, 2000 * MS);
        assert_eq!(state.tally().done, 2);
        assert!(state.waiting_forest(Duration::MAX).is_empty());
    }

    #[test]
    fn display_manager_started_in_stage_one_survives_switch_root() {
        let mut state = BootJobs::new(Phase::Initrd, &test_vocabulary());
        let unit = "compositor.service";
        state.update(BootChange::SetHandoff(unit.to_owned()));
        queue_unit(&mut state, 1, waiting(unit, &[]), 200 * MS);
        state.update_activity(unit, activating(400 * MS));
        assert_eq!(state.started_display_manager(), Some(unit));
        state.switch_root(1000 * MS);
        state.update(BootChange::SetHandoff(unit.to_owned()));
        assert_eq!(state.started_display_manager(), Some(unit));
        state.update(BootChange::SetHandoff(HANDOFF_UNIT.to_owned()));
        assert_eq!(state.started_display_manager(), None);
    }

    #[test]
    fn stage_one_failures_are_not_counted_as_done_after_switch_root() {
        let mut state = queued_boot(
            Phase::Initrd,
            Duration::ZERO,
            [waiting("broken.service", &[])],
        );
        state.finish_job(1, JobResult::Failed, 1000 * MS);
        state.switch_root(2000 * MS);
        let tally = state.tally();
        assert_eq!(tally.done, 0);
        assert_eq!(tally.failed, 1);
        assert_eq!(
            state.finished_stages,
            [FinishedStage {
                label: "Initrd",
                finished_units: 0,
                failed_units: 1,
                started_at: Duration::ZERO,
                reached_at: 2000 * MS,
            }]
        );
        state.switch_root(5000 * MS);
        assert_eq!(state.finished_stages[1].label, "Stage 2");
        assert_eq!(state.finished_stages[1].started_at, 2000 * MS);
        assert_eq!(state.finished_stages[1].reached_at, 5000 * MS);
    }

    #[test]
    fn stopped_units_join_the_timeline_from_when_they_began_stopping() {
        let mut state = BootJobs::new(Phase::Shutdown, &test_vocabulary());
        state.origin = 1000 * MS;
        state.track_unit(facts("db.service", &[]), Activity::default());
        state.queue_job(1, "db.service", JobKind::TakesDown, 1000 * MS);
        state.update_activity(
            "db.service",
            Activity {
                state: ActiveState::Deactivating,
                active_exit: TransitionTime::At(1200 * MS),
                ..Activity::default()
            },
        );
        assert_eq!(
            first_unit_status(&state),
            UnitStatus::Running {
                queued_at: 1000 * MS,
                since: 1200 * MS,
                deadline: RunDeadline::Unlimited,
            }
        );
        state.finish_job(1, JobResult::Done, 1700 * MS);
        assert_eq!(
            state.finished_runs,
            [FinishedRun {
                label: "db".to_owned(),
                started_at: 1200 * MS,
                finished_at: 1700 * MS,
                outcome: RunOutcome::Ended,
            }]
        );
    }

    fn first_unit_status(state: &BootJobs) -> UnitStatus {
        let BootTreeNode::Unit { unit_status, .. } = state.waiting_forest(Duration::MAX)[0] else {
            panic!("the first node is not a unit");
        };
        unit_status
    }

    fn deadline_of(state: &BootJobs) -> RunDeadline {
        match first_unit_status(state) {
            UnitStatus::Running { deadline, .. } => deadline,
            UnitStatus::Waiting | UnitStatus::Failed(_) | UnitStatus::Done => {
                panic!("the first row is not running")
            }
        }
    }

    #[test]
    fn the_earliest_timer_sets_the_deadline() {
        let state = queued_boot(
            Phase::Host,
            1000 * MS,
            [
                running("web.service", &[], 3000 * MS).timing_out(UnitTimeouts {
                    start: TimeLimit::Within(90_000 * MS),
                    job: TimeLimit::Within(10_000 * MS),
                    ..UnitTimeouts::default()
                }),
            ],
        );
        assert_eq!(deadline_of(&state), RunDeadline::At(11_000 * MS));
    }

    #[test]
    fn stopping_units_run_against_the_stop_timeout() {
        let mut state = queued_boot(
            Phase::Shutdown,
            Duration::ZERO,
            [waiting("db.service", &[])
                .stopping()
                .timing_out(UnitTimeouts {
                    start: TimeLimit::Within(5000 * MS),
                    stop: TimeLimit::Within(90_000 * MS),
                    ..UnitTimeouts::default()
                })],
        );
        assert_eq!(first_unit_status(&state), UnitStatus::Waiting);
        state.update_activity(
            "db.service",
            Activity {
                state: ActiveState::Deactivating,
                active_exit: TransitionTime::At(2000 * MS),
                ..Activity::default()
            },
        );
        assert_eq!(deadline_of(&state), RunDeadline::At(92_000 * MS));
    }

    #[test]
    fn set_root_after_queue_or_finish_promotes_directly_to_queued() {
        let mut pending_first = BootJobs::new(Phase::Host, &test_vocabulary());
        queue_unit(&mut pending_first, 1, waiting("graphical.target", &[]), MS);
        pending_first.set_root("graphical.target".to_owned());
        assert_eq!(
            pending_first.root,
            Root::Queued("graphical.target".to_owned())
        );
        assert_eq!(pending_first.progress(), BootProgress::InProgress);
        pending_first.finish_job(1, JobResult::Done, 2 * MS);
        assert_eq!(pending_first.progress(), BootProgress::Finished);

        let mut finished_first = BootJobs::new(Phase::Host, &test_vocabulary());
        queue_unit(&mut finished_first, 1, waiting("graphical.target", &[]), MS);
        finished_first.finish_job(1, JobResult::Done, 2 * MS);
        finished_first.set_root("graphical.target".to_owned());
        assert_eq!(
            finished_first.root,
            Root::Queued("graphical.target".to_owned())
        );
        assert_eq!(finished_first.progress(), BootProgress::Finished);
    }

    #[test]
    fn set_root_repeat_call_promotes_awaiting_root_once_unit_finishes() {
        let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
        state.track_unit(facts("multi-user.target", &[]), Activity::default());
        state.set_root("multi-user.target".to_owned());
        assert_eq!(state.root, Root::Awaiting("multi-user.target".to_owned()));

        state.queue_job(1, "multi-user.target", JobKind::Unknown, MS);
        state.finish_job(1, JobResult::Done, 2 * MS);
        assert_eq!(state.root, Root::Awaiting("multi-user.target".to_owned()));

        state.set_root("multi-user.target".to_owned());
        assert_eq!(state.root, Root::Queued("multi-user.target".to_owned()));
        assert_eq!(state.progress(), BootProgress::Finished);
    }

    #[test]
    fn tracking_an_already_failed_unit_records_its_failure() {
        let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
        state.track_unit(
            facts("broken.service", &[]),
            Activity {
                state: ActiveState::Failed,
                ..Activity::default()
            },
        );
        assert_eq!(
            failure_kinds(&state),
            [KindOfFailure {
                unit: "broken.service",
                kind: FailureKind::Broke,
            }]
        );
        assert_eq!(state.tally().failed, 1);
    }

    #[test]
    fn superseded_jobs_are_evicted_and_cannot_record_stale_failures() {
        let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
        queue_unit(&mut state, 10, waiting("emergency.service", &[]), MS);
        state.queue_job(20, "emergency.service", JobKind::BringsUp, 2 * MS);
        // Stale job 10 finishing as Failed must not record a failure.
        state.finish_job(10, JobResult::Failed, 3 * MS);
        assert!(state.failed.is_empty());
        assert_eq!(state.tally().failed, 0);
        // Finishing active job 20 clears shell_job (proving job 10 was evicted).
        state.finish_job(20, JobResult::Done, 4 * MS);
        assert_eq!(state.shell_job(), ShellJob::NotQueued);
        assert_eq!(state.tally().done, 1);
    }

    #[test]
    fn finished_takes_down_job_on_root_does_not_promote_or_complete_boot() {
        let mut set_root_after_stop = BootJobs::new(Phase::Host, &test_vocabulary());
        queue_unit(
            &mut set_root_after_stop,
            1,
            waiting("graphical.target", &[]).stopping(),
            MS,
        );
        set_root_after_stop.finish_job(1, JobResult::Done, 2 * MS);
        set_root_after_stop.set_root("graphical.target".to_owned());
        assert_eq!(
            set_root_after_stop.root,
            Root::Awaiting("graphical.target".to_owned())
        );
        assert_eq!(set_root_after_stop.progress(), BootProgress::InProgress);

        let mut queued_then_stopped = BootJobs::new(Phase::Host, &test_vocabulary());
        queued_then_stopped.set_root("graphical.target".to_owned());
        queue_unit(
            &mut queued_then_stopped,
            1,
            waiting("graphical.target", &[]),
            MS,
        );
        assert_eq!(
            queued_then_stopped.root,
            Root::Queued("graphical.target".to_owned())
        );
        queued_then_stopped.queue_job(2, "graphical.target", JobKind::TakesDown, 2 * MS);
        queued_then_stopped.finish_job(2, JobResult::Done, 3 * MS);
        assert_eq!(queued_then_stopped.progress(), BootProgress::InProgress);
    }

    #[test]
    fn switch_root_counts_state_only_failed_units() {
        let mut state = BootJobs::new(Phase::Initrd, &test_vocabulary());
        state.track_unit(
            facts("crash.service", &[]),
            Activity {
                state: ActiveState::Failed,
                ..Activity::default()
            },
        );
        state.track_unit(facts("late-crash.service", &[]), Activity::default());
        state.update_activity(
            "late-crash.service",
            Activity {
                state: ActiveState::Failed,
                ..Activity::default()
            },
        );
        state.switch_root(2000 * MS);
        assert_eq!(state.finished_stages.len(), 1);
        assert_eq!(state.finished_stages[0].finished_units, 0);
        assert_eq!(state.finished_stages[0].failed_units, 2);
        assert_eq!(state.tally().failed, 2);
    }
}
