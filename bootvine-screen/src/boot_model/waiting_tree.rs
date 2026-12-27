use std::{collections::HashSet, iter::from_fn, time::Duration};

use petgraph::{Direction::Incoming, graphmap::DiGraphMap};

use super::{
    BootJobs, FailureKind, JobKind, Outcome, PendingJob, PendingRun, Phase, Progress, RunDeadline,
    TransitionTime, UnitDescription, UnitFacts, UnitKind, UnitRecord,
    unit_facts::{display_label, summary},
};

type WaitingGraph<'a> = DiGraphMap<&'a str, ()>;

struct WaitingEdge<'a> {
    waiter: &'a str,
    dependency: &'a str,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnitStatus {
    Waiting,
    Running {
        queued_at: Duration,
        since: Duration,
        deadline: RunDeadline,
    },
    Failed(FailureKind),
    Done,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnitSummary {
    pub display_label: String,
    pub unit_description: UnitDescription,
    pub unit_kind: UnitKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StageProgress {
    Reached,
    Current,
    Upcoming,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BootTreeNode {
    Stage {
        target: UnitSummary,
        stage_progress: StageProgress,
        child_nodes: Vec<BootTreeNode>,
    },
    Unit {
        unit: UnitSummary,
        unit_status: UnitStatus,
        folded_chain: Vec<String>,
        child_nodes: Vec<BootTreeNode>,
    },
}

impl From<&UnitFacts> for UnitSummary {
    fn from(facts: &UnitFacts) -> Self {
        Self {
            display_label: display_label(facts),
            unit_description: summary(facts),
            unit_kind: facts.kind,
        }
    }
}

impl BootTreeNode {
    fn into_stage(self, stage_search: &mut StageSearch) -> Option<Self> {
        let Self::Unit {
            unit,
            unit_status,
            folded_chain,
            child_nodes,
        } = self
        else {
            return Some(self);
        };
        if unit_status == UnitStatus::Done && child_nodes.is_empty() {
            return None;
        }
        if unit.unit_kind != UnitKind::Target {
            return Some(Self::Unit {
                unit,
                unit_status,
                folded_chain,
                child_nodes,
            });
        }
        let stage_progress = match (unit_status, &stage_search) {
            (UnitStatus::Done, _) => StageProgress::Reached,
            (_, StageSearch::Searching) => {
                *stage_search = StageSearch::Found;
                StageProgress::Current
            }
            (_, StageSearch::Found) => StageProgress::Upcoming,
        };
        Some(Self::Stage {
            target: unit,
            stage_progress,
            child_nodes,
        })
    }

    #[must_use]
    pub fn summary(&self) -> &UnitSummary {
        match self {
            Self::Stage { target, .. } => target,
            Self::Unit { unit, .. } => unit,
        }
    }

    #[must_use]
    pub fn folded_chain(&self) -> &[String] {
        match self {
            Self::Stage { .. } => &[],
            Self::Unit { folded_chain, .. } => folded_chain,
        }
    }

    #[must_use]
    pub fn child_nodes(&self) -> &[Self] {
        match self {
            Self::Stage { child_nodes, .. } | Self::Unit { child_nodes, .. } => child_nodes,
        }
    }

    pub fn depth_first(forest: &[Self]) -> impl Iterator<Item = &Self> {
        let mut pending: Vec<&Self> = forest.iter().rev().collect();
        from_fn(move || {
            let node = pending.pop()?;
            pending.extend(node.child_nodes().iter().rev());
            Some(node)
        })
    }
}

enum StageSearch {
    Searching,
    Found,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum SiblingRank {
    RunningSince(Duration),
    Failed,
    Waiting,
}

impl UnitRecord {
    fn unit_status(&self) -> UnitStatus {
        match self.progress {
            Progress::Pending(job) => match self.pending_run(job) {
                PendingRun::RunningSince(since) => UnitStatus::Running {
                    queued_at: job.queued_at,
                    since,
                    deadline: self.run_deadline(job, since),
                },
                PendingRun::Waiting => UnitStatus::Waiting,
                PendingRun::FailedWhileQueued => UnitStatus::Failed(FailureKind::Broke),
            },
            Progress::Finished(Outcome::Failed(kind)) => UnitStatus::Failed(kind),
            Progress::Finished(_) | Progress::Untouched => UnitStatus::Done,
        }
    }
}

impl BootJobs {
    #[must_use]
    pub fn waiting_forest(&self, finished_since: Duration) -> Vec<BootTreeNode> {
        let milestones: HashSet<&str> = self.milestone_targets.iter().map(String::as_str).collect();
        let mut graph = WaitingGraph::new();
        self.units
            .iter()
            .filter(|(name, record)| match record.progress {
                Progress::Pending(_) | Progress::Finished(Outcome::Failed(_)) => true,
                Progress::Finished(Outcome::Succeeded { at }) => {
                    at >= finished_since || milestones.contains(name.as_str())
                }
                Progress::Finished(Outcome::Abandoned) => milestones.contains(name.as_str()),
                Progress::Untouched => false,
            })
            .for_each(|(name, _)| {
                graph.add_node(name.as_str());
            });
        let edges: Vec<WaitingEdge> = graph
            .nodes()
            .flat_map(|waiter| {
                self.waits_for(waiter, &graph)
                    .into_iter()
                    .map(move |dependency| WaitingEdge { waiter, dependency })
            })
            .collect();
        edges.into_iter().for_each(|edge| {
            graph.add_edge(edge.waiter, edge.dependency, ());
        });
        let root = self.root.unit().filter(|root| graph.contains_node(root));
        let stages: Vec<&str> = self
            .milestone_targets
            .iter()
            .map(String::as_str)
            .filter(|target| graph.contains_node(target))
            .chain(root.filter(|root| !milestones.contains(*root)))
            .collect();
        let (unblocked, leftovers) = if self.phase == Phase::User {
            (Vec::new(), Vec::new())
        } else {
            let mut unblocked: Vec<&str> = graph
                .nodes()
                .filter(|name| {
                    graph.neighbors_directed(name, Incoming).next().is_none()
                        && !stages.contains(name)
                })
                .collect();
            self.sort_siblings(&mut unblocked);
            let mut leftovers: Vec<&str> = graph.nodes().collect();
            self.sort_siblings(&mut leftovers);
            (unblocked, leftovers)
        };
        let mut visited = HashSet::new();
        let mut forest = Vec::new();
        let mut stage_search = StageSearch::Searching;
        for stage in stages {
            if !visited.contains(stage)
                && let Some(node) = self
                    .grow(stage, &graph, &milestones, &mut visited)
                    .into_stage(&mut stage_search)
            {
                forest.push(node);
            }
        }
        for top in unblocked.into_iter().chain(leftovers) {
            if visited.contains(top) {
                continue;
            }
            let node = self.grow(top, &graph, &milestones, &mut visited);
            if !matches!(&node, BootTreeNode::Unit {
                unit_status: UnitStatus::Done, child_nodes, ..
            } if child_nodes.is_empty())
            {
                forest.push(node);
            }
        }
        forest
    }

    fn grow<'a>(
        &'a self,
        unit: &'a str,
        graph: &WaitingGraph<'a>,
        milestones: &HashSet<&'a str>,
        visited: &mut HashSet<&'a str>,
    ) -> BootTreeNode {
        visited.insert(unit);
        let record = &self.units[unit];
        let candidates: Vec<&'a str> = graph
            .neighbors(unit)
            .filter(|dependency| !visited.contains(dependency) && !milestones.contains(dependency))
            .collect();
        let mut children: Vec<&'a str> = if candidates.len() <= 1 {
            candidates
        } else {
            let mut stack = Vec::new();
            let reachable: Vec<HashSet<&'a str>> = candidates
                .iter()
                .map(|&sibling| reachable_from(sibling, graph, milestones, visited, &mut stack))
                .collect();
            candidates
                .iter()
                .enumerate()
                .filter(|&(child_idx, &child)| {
                    let child_reaches = &reachable[child_idx];
                    !candidates
                        .iter()
                        .enumerate()
                        .any(|(sibling_idx, &sibling)| {
                            sibling_idx != child_idx
                                && reachable[sibling_idx].contains(child)
                                && !child_reaches.contains(sibling)
                        })
                })
                .map(|(_, &child)| child)
                .collect()
        };
        if children.len() > 1 {
            self.sort_siblings(&mut children);
        }
        visited.extend(children.iter().copied());
        BootTreeNode::Unit {
            unit: UnitSummary::from(&record.facts),
            unit_status: record.unit_status(),
            folded_chain: Vec::new(),
            child_nodes: children
                .into_iter()
                .map(|child| {
                    visited.remove(child);
                    self.grow(child, graph, milestones, visited)
                })
                .collect(),
        }
    }

    fn waits_for<'a>(&'a self, waiter: &str, graph: &WaitingGraph) -> Vec<&'a str> {
        let Some(record) = self.units.get(waiter) else {
            return Vec::new();
        };
        let takes_down = |waiting_record: &UnitRecord| match waiting_record.progress {
            Progress::Pending(PendingJob { kind, .. }) => kind == JobKind::TakesDown,
            Progress::Finished(_) => waiting_record.last_job_kind == Some(JobKind::TakesDown),
            Progress::Untouched => false,
        };
        let pending_job = |dependency: &&'a str| graph.contains_node(dependency);
        let taking_down = |dependency: &&'a str| takes_down(&self.units[*dependency]);
        let after = record.facts.after.iter().map(String::as_str);
        let before = record.facts.before.iter().map(String::as_str);
        if takes_down(record) {
            before.filter(pending_job).filter(taking_down).collect()
        } else {
            after
                .filter(pending_job)
                .chain(before.filter(pending_job).filter(taking_down))
                .collect()
        }
    }

    fn sort_siblings(&self, names: &mut [&str]) {
        let rank = |name: &str| {
            let record = &self.units[name];
            match record.progress {
                Progress::Pending(job) => match record.pending_run(job) {
                    PendingRun::RunningSince(since) => SiblingRank::RunningSince(since),
                    PendingRun::Waiting => SiblingRank::Waiting,
                    PendingRun::FailedWhileQueued => SiblingRank::Failed,
                },
                Progress::Finished(Outcome::Succeeded { at }) => {
                    SiblingRank::RunningSince(match record.activity.inactive_exit {
                        TransitionTime::At(started_at) => started_at,
                        TransitionTime::Unreported => at,
                    })
                }
                Progress::Finished(Outcome::Failed(_)) => SiblingRank::Failed,
                Progress::Finished(Outcome::Abandoned) | Progress::Untouched => {
                    SiblingRank::Waiting
                }
            }
        };
        names.sort_by(|left, right| rank(left).cmp(&rank(right)).then_with(|| left.cmp(right)));
    }
}

fn reachable_from<'a>(
    start: &'a str,
    graph: &WaitingGraph<'a>,
    milestones: &HashSet<&'a str>,
    visited: &HashSet<&'a str>,
    stack: &mut Vec<&'a str>,
) -> HashSet<&'a str> {
    stack.clear();
    stack.extend(
        graph
            .neighbors(start)
            .filter(|dep| !visited.contains(dep) && !milestones.contains(dep)),
    );
    if stack.is_empty() {
        return HashSet::new();
    }
    let mut seen = HashSet::new();
    seen.insert(start);
    while let Some(node) = stack.pop() {
        if seen.insert(node) {
            stack.extend(graph.neighbors(node).filter(|dep| {
                !visited.contains(dep) && !milestones.contains(dep) && !seen.contains(dep)
            }));
        }
    }
    seen
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::boot_test_fixtures::{nested_boot_sample, queued_boot, tree_outline, waiting};

    fn outline(state: &BootJobs) -> Vec<String> {
        tree_outline(&state.waiting_forest(Duration::MAX))
    }

    #[test]
    fn only_top_level_milestones_and_the_root_target_become_stages() {
        use crate::boot_model::JobResult;

        let mut state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting("custom.target", &["multi-user.target"]),
                waiting("basic.target", &["network.target"]),
                waiting("multi-user.target", &["basic.target"]),
                waiting("network.target", &[]),
                waiting("other.target", &[]),
            ],
        );
        state.finish_job(2, JobResult::Done, Duration::from_secs(1));
        let forest = state.waiting_forest(Duration::MAX);
        let nodes: Vec<_> = BootTreeNode::depth_first(&forest)
            .map(|node| {
                let progress = match node {
                    BootTreeNode::Stage { stage_progress, .. } => Some(*stage_progress),
                    BootTreeNode::Unit { .. } => None,
                };
                (node.summary().display_label.as_str(), progress)
            })
            .collect();
        assert_eq!(
            nodes,
            [
                ("basic.target", Some(StageProgress::Reached)),
                ("network.target", None),
                ("multi-user.target", Some(StageProgress::Current)),
                ("custom.target", Some(StageProgress::Upcoming)),
                ("other.target", None),
            ]
        );
    }

    #[test]
    fn pending_units_nest_under_what_waits_on_them() {
        assert_eq!(
            outline(&nested_boot_sample()),
            [
                "basic.target",
                "multi-user.target",
                "  docker",
                "    containerd",
                "  nm-wait",
                "    nm",
                "graphical.target",
            ]
        );
    }

    #[test]
    fn a_unit_sits_in_the_earliest_stage_that_waits_on_it() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting(
                    "multi-user.target",
                    &["basic.target", "dbus.service", "web.service"],
                ),
                waiting("basic.target", &["dbus.service"]),
                waiting("dbus.service", &[]),
                waiting("web.service", &[]),
            ],
        );
        assert_eq!(
            outline(&state),
            ["basic.target", "  dbus", "multi-user.target", "  web"]
        );
    }

    #[test]
    fn devices_show_their_description() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [waiting("dev-nvme1n1.device", &[]).described("Lexar SSD NM790 2TB")],
        );
        assert_eq!(
            state.waiting_forest(Duration::MAX)[0]
                .summary()
                .display_label,
            "Lexar SSD NM790 2TB"
        );
    }

    #[test]
    fn units_nest_under_the_deepest_pending_waiter() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting(
                    "demo.target",
                    &["report.service", "web.service", "db.service"],
                ),
                waiting("report.service", &["web.service"]),
                waiting("web.service", &["db.service"]),
                waiting("db.service", &[]),
            ],
        );
        assert_eq!(
            outline(&state),
            ["demo.target", "  report", "    web", "      db"]
        );
    }

    #[test]
    fn stopping_units_wait_on_what_was_ordered_after_them() {
        let state = queued_boot(
            Phase::Shutdown,
            Duration::ZERO,
            [
                waiting("poweroff.target", &["shutdown.target"]),
                waiting("shutdown.target", &[]).ordered_before(&["poweroff.target"]),
                waiting("network.target", &[])
                    .ordered_before(&["web.service"])
                    .stopping(),
                waiting("web.service", &["network.target"]).stopping(),
            ],
        );
        assert_eq!(
            outline(&state),
            [
                "shutdown.target",
                "poweroff.target",
                "network.target",
                "  web",
            ]
        );
    }

    #[test]
    fn starting_units_wait_on_stops_in_either_direction() {
        let state = queued_boot(
            Phase::Shutdown,
            Duration::ZERO,
            [
                waiting("shutdown.target", &[]).ordered_before(&["db.service"]),
                waiting("db.service", &["shutdown.target"]).stopping(),
            ],
        );
        assert_eq!(outline(&state), ["shutdown.target", "  db"]);
    }

    #[test]
    fn ordering_cycles_do_not_repeat_units() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting("a.service", &["b.service"]),
                waiting("b.service", &["a.service"]),
            ],
        );
        assert_eq!(
            BootTreeNode::depth_first(&state.waiting_forest(Duration::MAX)).count(),
            2
        );
    }

    #[test]
    fn finished_and_failed_stopping_units_keep_their_shutdown_nesting() {
        use crate::boot_model::JobResult;
        use crate::boot_test_fixtures::MS;

        let mut finished = queued_boot(
            Phase::Shutdown,
            Duration::ZERO,
            [
                waiting("network.target", &[])
                    .ordered_before(&["web.service"])
                    .stopping(),
                waiting("web.service", &["network.target"]).stopping(),
            ],
        );
        finished.finish_job(2, JobResult::Done, 1000 * MS);
        assert_eq!(
            tree_outline(&finished.waiting_forest(Duration::ZERO)),
            ["network.target", "  web"]
        );

        let mut failed = queued_boot(
            Phase::Shutdown,
            Duration::ZERO,
            [
                waiting("network.target", &[])
                    .ordered_before(&["web.service"])
                    .stopping(),
                waiting("web.service", &["network.target"]).stopping(),
            ],
        );
        failed.finish_job(2, JobResult::Failed, 1000 * MS);
        assert_eq!(
            tree_outline(&failed.waiting_forest(5000 * MS)),
            ["network.target", "  web"]
        );
    }

    #[test]
    fn ancestor_cycle_does_not_prune_siblings_in_user_phase() {
        let state = queued_boot(
            Phase::User,
            Duration::ZERO,
            [
                waiting("default.target", &["p.service"]),
                waiting("p.service", &["a.service", "b.service"]),
                waiting("a.service", &["p.service"]),
                waiting("b.service", &[]),
            ],
        );
        assert_eq!(outline(&state), ["default.target", "  p", "    a", "    b"]);
    }

    #[test]
    fn dag_edge_across_milestone_keeps_unit_in_earliest_stage() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting("basic.target", &["a.service", "c.service"]),
                waiting("a.service", &["multi-user.target"]),
                waiting("multi-user.target", &["c.service"]),
                waiting("c.service", &[]),
            ],
        );
        assert_eq!(
            outline(&state),
            ["basic.target", "  a", "  c", "multi-user.target"]
        );
    }

    #[test]
    fn queued_unit_entering_failed_state_shows_as_failed_and_sorts_before_waiting() {
        use crate::boot_model::{ActiveState, Activity};
        use crate::boot_test_fixtures::{MS, running};

        let mut state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting(
                    "multi-user.target",
                    &["waiting.service", "failed.service", "running.service"],
                ),
                waiting("waiting.service", &[]),
                waiting("failed.service", &[]),
                running("running.service", &[], 500 * MS),
            ],
        );
        state.update_activity(
            "failed.service",
            Activity {
                state: ActiveState::Failed,
                ..Activity::default()
            },
        );
        let forest = state.waiting_forest(Duration::MAX);
        assert_eq!(
            tree_outline(&forest),
            ["multi-user.target", "  running", "  failed", "  waiting"]
        );
        assert!(matches!(
            forest[0].child_nodes()[1],
            BootTreeNode::Unit {
                unit_status: UnitStatus::Failed(FailureKind::Broke),
                ..
            }
        ));
    }
}
