use std::{borrow::Cow, iter::successors};

use crate::boot_model::{BootTreeNode, UnitKind, UnitStatus};

const MIN_FOLDED_LINKS: usize = 2;

fn count_forest_nodes(nodes: &[BootTreeNode]) -> usize {
    BootTreeNode::depth_first(nodes).count()
}

pub(super) fn nodes_within_height(
    forest: &[BootTreeNode],
    budget: usize,
) -> Cow<'_, [BootTreeNode]> {
    if count_forest_nodes(forest) <= budget {
        return Cow::Borrowed(forest);
    }
    let folded = fold_forest(forest.to_vec());
    if count_forest_nodes(&folded) <= budget {
        return Cow::Owned(folded);
    }
    let annotated: Vec<AnnotatedNode<'_>> = forest.iter().map(AnnotatedNode::from_node).collect();
    let base_folded = fold_forest(prune_annotated(&annotated, 0));
    let essential = count_forest_nodes(&base_folded);
    #[expect(
        clippy::disallowed_methods,
        reason = "when the running units alone exceed the budget there is no spare room \
                  for folded rows"
    )]
    let spare = budget.saturating_sub(essential + 1);
    if spare == 0 {
        return Cow::Owned(base_folded);
    }
    let target_rows = budget - 1;
    for attempt in (1..=spare).rev() {
        let candidate = fold_forest(prune_annotated(&annotated, attempt));
        if count_forest_nodes(&candidate) <= target_rows {
            return Cow::Owned(candidate);
        }
    }
    Cow::Owned(base_folded)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TreeAnchor {
    Anchored,
    Prunable,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RunningPath {
    LeadsThere,
    LeadsNowhere,
}

struct AnnotatedNode<'a> {
    node: &'a BootTreeNode,
    path: RunningPath,
    children: Vec<AnnotatedNode<'a>>,
}

impl<'a> AnnotatedNode<'a> {
    fn from_node(node: &'a BootTreeNode) -> Self {
        let children: Vec<Self> = node.child_nodes().iter().map(Self::from_node).collect();
        let path = match node {
            BootTreeNode::Unit {
                unit_status: UnitStatus::Running { .. } | UnitStatus::Failed(_),
                ..
            } => RunningPath::LeadsThere,
            BootTreeNode::Stage { .. } | BootTreeNode::Unit { .. } => {
                if children
                    .iter()
                    .any(|child| child.path == RunningPath::LeadsThere)
                {
                    RunningPath::LeadsThere
                } else {
                    RunningPath::LeadsNowhere
                }
            }
        };
        Self {
            node,
            path,
            children,
        }
    }

    fn keep_on_paths_to_running(
        &self,
        anchor: TreeAnchor,
        spare: &mut usize,
    ) -> Option<BootTreeNode> {
        if anchor == TreeAnchor::Prunable && self.path == RunningPath::LeadsNowhere {
            *spare = spare.checked_sub(1)?;
        }
        let child_nodes = self
            .children
            .iter()
            .filter_map(|child| child.keep_on_paths_to_running(TreeAnchor::Prunable, spare))
            .collect();
        Some(match self.node {
            BootTreeNode::Stage {
                target,
                stage_progress,
                ..
            } => BootTreeNode::Stage {
                target: target.clone(),
                stage_progress: *stage_progress,
                child_nodes,
            },
            BootTreeNode::Unit {
                unit,
                unit_status,
                folded_chain,
                ..
            } => BootTreeNode::Unit {
                unit: unit.clone(),
                unit_status: *unit_status,
                folded_chain: folded_chain.clone(),
                child_nodes,
            },
        })
    }
}

fn root_anchor(node: &BootTreeNode) -> TreeAnchor {
    match node.summary().unit_kind {
        UnitKind::Target => TreeAnchor::Anchored,
        _ => TreeAnchor::Prunable,
    }
}

fn prune_annotated(annotated: &[AnnotatedNode<'_>], mut spare: usize) -> Vec<BootTreeNode> {
    annotated
        .iter()
        .filter_map(|root| root.keep_on_paths_to_running(root_anchor(root.node), &mut spare))
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ChainRole {
    Link,
    End,
}

#[derive(Clone, Copy)]
enum ChainFolding {
    Root,
    Nested,
}

fn fold_forest(forest: Vec<BootTreeNode>) -> Vec<BootTreeNode> {
    forest
        .into_iter()
        .map(|root| root.fold(ChainFolding::Root))
        .collect()
}

impl BootTreeNode {
    fn chain_role(&self) -> ChainRole {
        match self {
            Self::Unit {
                unit_status: UnitStatus::Waiting,
                child_nodes,
                ..
            } if child_nodes.len() == 1 => ChainRole::Link,
            Self::Stage { .. } | Self::Unit { .. } => ChainRole::End,
        }
    }

    fn foldable_links(&self) -> usize {
        successors(Some(self), |cursor| {
            (cursor.chain_role() == ChainRole::Link
                && cursor.child_nodes()[0].chain_role() == ChainRole::Link)
                .then(|| &cursor.child_nodes()[0])
        })
        .count()
        .checked_sub(1)
        .expect("successors yields at least the starting node")
    }

    fn fold(self, folding: ChainFolding) -> Self {
        let links = match folding {
            ChainFolding::Nested => self.foldable_links(),
            ChainFolding::Root => 0,
        };
        match self {
            Self::Stage {
                target,
                stage_progress,
                child_nodes,
            } => Self::Stage {
                target,
                stage_progress,
                child_nodes: fold_nested(child_nodes),
            },
            Self::Unit {
                unit,
                unit_status,
                mut folded_chain,
                mut child_nodes,
            } => {
                if links >= MIN_FOLDED_LINKS {
                    (0..links).for_each(|_| {
                        let Self::Unit {
                            unit: linked_unit,
                            child_nodes: linked_children,
                            ..
                        } = child_nodes.remove(0)
                        else {
                            unreachable!("only units are links of a chain");
                        };
                        folded_chain.push(linked_unit.display_label);
                        child_nodes = linked_children;
                    });
                }
                Self::Unit {
                    unit,
                    unit_status,
                    folded_chain,
                    child_nodes: fold_nested(child_nodes),
                }
            }
        }
    }
}

fn fold_nested(child_nodes: Vec<BootTreeNode>) -> Vec<BootTreeNode> {
    child_nodes
        .into_iter()
        .map(|child| child.fold(ChainFolding::Nested))
        .collect()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::{
        boot_model::{BootJobs, Phase},
        boot_test_fixtures::{
            activating, nested_boot_sample, queued_boot, running, tree_outline, waiting,
        },
    };

    fn chain_state(waits: &[(&str, &[&str])], running_unit: &str) -> BootJobs {
        queued_boot(
            Phase::Host,
            Duration::ZERO,
            waits.iter().map(|(name, after)| {
                if *name == running_unit {
                    running(name, after, Duration::ZERO)
                } else {
                    waiting(name, after)
                }
            }),
        )
    }

    fn fitted_outline(state: &BootJobs, budget: usize) -> Vec<String> {
        tree_outline(&nodes_within_height(
            &state.waiting_forest(Duration::MAX),
            budget,
        ))
    }

    #[test]
    fn only_chains_leading_to_running_units_stay_in_view() {
        assert_eq!(
            fitted_outline(&nested_boot_sample(), 0),
            [
                "basic.target",
                "multi-user.target",
                "  docker",
                "  nm-wait",
                "    nm",
                "graphical.target",
            ]
        );
    }

    #[test]
    fn spare_rows_bring_back_waiting_units_under_kept_parents() {
        let state = chain_state(
            &[
                ("root.target", &["a.service", "b.service"]),
                ("a.service", &["a1.service"]),
                ("a1.service", &["a2.service"]),
                ("a2.service", &[]),
                ("b.service", &[]),
            ],
            "b.service",
        );
        assert_eq!(fitted_outline(&state, 4), ["root.target", "  b", "  a"]);
        assert_eq!(
            fitted_outline(&state, 5),
            ["root.target", "  b", "  a", "    a1", "      a2"]
        );
    }

    #[test]
    fn single_child_waiting_chains_fold_into_one_row() {
        let state = chain_state(
            &[
                ("root.target", &["a.service"]),
                ("a.service", &["b.target"]),
                ("b.target", &["c.service"]),
                ("c.service", &["d.service"]),
                ("d.service", &[]),
            ],
            "d.service",
        );
        assert_eq!(
            fitted_outline(&state, 0),
            ["root.target", "  a > b.target > c", "    d"]
        );
    }

    #[test]
    fn branches_and_short_chains_stay_unfolded() {
        let state = chain_state(
            &[
                ("root.target", &["a.service"]),
                ("a.service", &["b.service", "c.service"]),
                ("b.service", &["d.service"]),
                ("c.service", &[]),
                ("d.service", &[]),
            ],
            "d.service",
        );
        let mut both = chain_state(
            &[
                ("root.target", &["a.service"]),
                ("a.service", &["b.service", "c.service"]),
                ("b.service", &[]),
                ("c.service", &[]),
            ],
            "b.service",
        );
        both.update_activity("c.service", activating(Duration::ZERO));
        assert_eq!(
            fitted_outline(&state, 0),
            ["root.target", "  a", "    b", "      d"]
        );
        assert_eq!(
            fitted_outline(&both, 0),
            ["root.target", "  a", "    b", "    c"]
        );
    }

    #[test]
    fn with_nothing_running_only_the_root_target_stays_in_view() {
        let state = queued_boot(
            Phase::Host,
            Duration::ZERO,
            [
                waiting("demo.target", &["idle.service"]),
                waiting("idle.service", &[]),
            ],
        );
        assert_eq!(fitted_outline(&state, 0), ["demo.target"]);
    }

    #[test]
    fn spare_budget_uses_folded_essential_height() {
        let state = chain_state(
            &[
                (
                    "root.target",
                    &[
                        "a.service",
                        "s1.service",
                        "s2.service",
                        "s3.service",
                        "s4.service",
                    ],
                ),
                ("a.service", &["b.service"]),
                ("b.service", &["c.service"]),
                ("c.service", &["d.service"]),
                ("d.service", &[]),
                ("s1.service", &[]),
                ("s2.service", &[]),
                ("s3.service", &[]),
                ("s4.service", &[]),
            ],
            "d.service",
        );
        // Full folded tree has 7 rows (> budget 6). Unfolded essential has 5 rows (root, a, b, c, d),
        // while folded essential has 3 rows (root, a > b > c, d). With budget 6, spare = 6 - (3 + 1) = 2.
        assert_eq!(
            fitted_outline(&state, 6),
            ["root.target", "  a > b > c", "    d", "  s1", "  s2"]
        );
    }

    #[test]
    fn restoring_a_sibling_that_unfolds_a_chain_never_exceeds_budget() {
        // Essential path: root.target -> a -> b -> c -> d (running), folded to 3 rows.
        // Restoring sibling `idle` directly under `a` breaks the `a > b > c` fold and expands
        // the tree to 6 rows, which must NOT exceed tight height budgets (4 or 5).
        let state = chain_state(
            &[
                ("root.target", &["a.service"]),
                ("a.service", &["b.service", "idle.service"]),
                ("b.service", &["c.service"]),
                ("c.service", &["d.service"]),
                ("d.service", &[]),
                ("idle.service", &[]),
            ],
            "d.service",
        );
        for budget in 4..=5 {
            let forest = state.waiting_forest(Duration::MAX);
            let rows = nodes_within_height(&forest, budget);
            assert!(
                count_forest_nodes(&rows) < budget,
                "budget={budget} exceeded: len={} rows={rows:?}",
                count_forest_nodes(&rows)
            );
        }
    }
}
