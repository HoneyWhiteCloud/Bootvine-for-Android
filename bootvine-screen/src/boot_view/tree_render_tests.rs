use std::time::Duration;

use unicode_width::UnicodeWidthStr;

use super::screen_render_fixtures::{
    boot_in_progress, chain_boot, described_boot, render, render_with_panels,
};
use crate::{
    boot_model::{BootJobs, JobResult, Phase, TimeLimit, UnitTimeouts},
    boot_test_fixtures::{MS, queue_unit, queued_boot, running, waiting},
    boot_view::PanelOptions,
};

#[test]
fn failures_stay_in_the_stage_that_wanted_them() {
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [
            waiting("multi-user.target", &["basic.target", "web.service"]),
            waiting("basic.target", &["flaky.service", "quick.service"]),
            waiting("flaky.service", &[]),
            waiting("quick.service", &[]),
            waiting("web.service", &[]),
        ],
    );
    state.finish_job(3, JobResult::Failed, 1000 * MS);
    state.finish_job(4, JobResult::Done, 1000 * MS);
    state.finish_job(2, JobResult::Done, 1500 * MS);
    let lines = render(&state, 5000 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(lines[2].starts_with("   ├─ √ basic.target"), "{screen}");
    assert!(lines[3].starts_with("   │  └─ [×] flaky"), "{screen}");
    assert!(
        lines[4].starts_with("   └─ ◆ multi-user.target"),
        "{screen}"
    );
    assert!(lines[5].starts_with("      └─ [ ] web"), "{screen}");
    assert!(!screen.contains("quick"), "{screen}");
}

#[test]
fn finished_units_linger_in_place_before_leaving() {
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [
            waiting("multi-user.target", &["early.service", "late.service"]),
            running("early.service", &[], Duration::ZERO),
            running("late.service", &[], Duration::ZERO),
        ],
    );
    state.finish_job(2, JobResult::Done, 3000 * MS);
    let lingering = render(&state, 4000 * MS, 110, 24);
    let screen = lingering.join("\n");
    assert!(lingering[3].starts_with("      ├─ [√] early"), "{screen}");
    assert!(lingering[4].starts_with("      └─ [|] late"), "{screen}");
    let gone = render(&state, 5500 * MS, 110, 24);
    let tree: Vec<&String> = gone
        .iter()
        .take_while(|line| !line.contains(" Timeline "))
        .collect();
    assert!(
        tree.iter().all(|line| !line.contains("early")),
        "{}",
        gone.join("\n")
    );
}

#[test]
fn only_running_units_carry_a_timer() {
    let lines = render(&boot_in_progress(), 12_400 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(lines[2].ends_with("multi-user.target"), "{screen}");
    assert!(lines[3].ends_with("6.40s"), "{screen}");
    assert!(
        lines[5].contains("web") && lines[5].ends_with("Service"),
        "{screen}"
    );
}

fn timing_out_boot() -> BootJobs {
    let start_timeout = UnitTimeouts {
        start: TimeLimit::Within(Duration::from_secs(90)),
        ..UnitTimeouts::default()
    };
    queued_boot(
        Phase::Host,
        Duration::ZERO,
        [
            waiting(
                "multi-user.target",
                &["slow.service", "quick.service", "unlimited.service"],
            ),
            running("slow.service", &[], 1000 * MS).timing_out(start_timeout),
            running("quick.service", &[], 5000 * MS).timing_out(start_timeout),
            running("unlimited.service", &[], 1000 * MS),
        ],
    )
}

fn line_with<'a>(lines: &'a [String], text: &str) -> &'a str {
    lines
        .iter()
        .find(|line| line.contains(text))
        .unwrap_or_else(|| panic!("{text} missing\n{}", lines.join("\n")))
}

#[test]
fn slow_runs_show_their_timeout_in_a_column() {
    let lines = render(&timing_out_boot(), 7400 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(
        line_with(&lines, "Running").ends_with("Timeout"),
        "{screen}"
    );
    assert!(
        line_with(&lines, "slow").ends_with("6.40s     1m30s"),
        "{screen}"
    );
    assert!(line_with(&lines, "quick").ends_with("2.40s"), "{screen}");
    assert!(
        line_with(&lines, "unlimited").ends_with("6.40s"),
        "{screen}"
    );
}

#[test]
fn the_timeout_column_waits_for_a_slow_run() {
    let lines = render(&timing_out_boot(), 4000 * MS, 110, 24);
    assert!(
        lines.iter().all(|line| !line.contains("Timeout")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn narrow_screens_keep_the_timeout() {
    let lines = render(&timing_out_boot(), 7400 * MS, 50, 24);
    assert!(
        line_with(&lines, "slow").ends_with("1m30s"),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn chains_stay_unfolded_while_they_fit() {
    let lines = render(&chain_boot(), 5000 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(
        lines[3].starts_with("      └─ [ ] network-wait"),
        "{screen}"
    );
    assert!(
        lines[4].starts_with("         └─ network.target"),
        "{screen}"
    );
    assert!(
        lines[7].starts_with("                  └─ [-] udev-settle"),
        "{screen}"
    );
}

#[test]
fn chains_fold_when_short_and_shorten_to_their_ends_when_narrow() {
    let short_annotated = render(&chain_boot(), 5000 * MS, 140, 9);
    assert!(
        short_annotated[3]
            .starts_with("      └─ [ ] network-wait ─ network.target ─ network-manager ─ dbus"),
        "{}",
        short_annotated.join("\n")
    );
    assert!(
        short_annotated[4].starts_with("         └─ [-] udev-settle"),
        "{}",
        short_annotated.join("\n")
    );
    let narrow_annotated = render(&chain_boot(), 5000 * MS, 81, 8);
    assert!(
        narrow_annotated[3].starts_with("      └─ [ ] network-wait ─ … ─ dbus"),
        "{}",
        narrow_annotated.join("\n")
    );

    let compact = PanelOptions {
        compact_columns: true,
        ..PanelOptions::default()
    };
    let short_compact = render_with_panels(&chain_boot(), 5000 * MS, 110, 9, compact);
    assert!(
        short_compact[3]
            .starts_with("      └─ [ ] network-wait ─ network.target ─ network-manager ─ dbus"),
        "{}",
        short_compact.join("\n")
    );
    let narrow_compact = render_with_panels(&chain_boot(), 5000 * MS, 46, 8, compact);
    assert!(
        narrow_compact[3].starts_with("      └─ [ ] network-wait ─ … ─ dbus"),
        "{}",
        narrow_compact.join("\n")
    );
}

#[test]
fn descriptions_line_up_in_a_column() {
    let lines = render(&described_boot(), 3000 * MS, 110, 24);
    let screen = lines.join("\n");
    let column_of = |text: &str| {
        lines
            .iter()
            .find_map(|line| line.find(text).map(|at| line[..at].width()))
            .unwrap_or_else(|| panic!("{text} missing\n{screen}"))
    };
    assert_eq!(column_of("Multi-User System"), column_of("Description"));
    assert_eq!(
        column_of("Multi-User System"),
        column_of("Docker Application")
    );
    assert_eq!(
        column_of("Multi-User System"),
        column_of("Load/Save RF Kill")
    );
    assert!(column_of("Multi-User System") > column_of("systemd-rfkill"));
}

#[test]
fn non_service_units_carry_their_kind() {
    let mut state = described_boot();
    queue_unit(
        &mut state,
        9,
        running("docker.socket", &[], 1000 * MS).described("Docker Socket for the API"),
        Duration::ZERO,
    );
    let lines = render(&state, 3000 * MS, 110, 24);
    let screen = lines.join("\n");
    let socket_row = lines
        .iter()
        .find(|line| line.contains("Docker Socket"))
        .unwrap_or_else(|| panic!("{screen}"));
    assert!(socket_row.contains("[-] docker "), "{screen}");
    assert!(socket_row.contains(" Socket "), "{screen}");
    assert!(
        render(&described_boot(), 3000 * MS, 110, 24)
            .iter()
            .all(|line| !line.contains(" Socket ")),
        "{screen}"
    );
}

#[test]
fn narrow_screens_keep_names_and_drop_descriptions() {
    let lines = render(&described_boot(), 3000 * MS, 40, 24);
    let screen = lines.join("\n");
    assert!(screen.contains("systemd-rfkill"), "{screen}");
    assert!(!screen.contains("Docker"), "{screen}");
}

#[test]
fn overflowing_trees_are_cut_with_a_count() {
    let names: Vec<String> = (0..30).map(|id| format!("unit{id:02}.service")).collect();
    let state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        names.iter().map(|name| waiting(name, &[])),
    );
    let lines = render(&state, 1000 * MS, 110, 20);
    assert!(
        lines.iter().any(|line| line.starts_with("   … ")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn leaf_services_targets_and_scopes_show_icons_while_stage_headings_omit_target_tag() {
    use ratatui_core::layout::Size;

    use super::screen_render_fixtures::{draw_in_font, screen_lines};
    use crate::{
        boot_model::{
            BootTreeNode, StageProgress, UnitDescription, UnitKind, UnitStatus, UnitSummary,
        },
        boot_view::unit_tree::UnitTree,
        screen_glyphs::Glyphs,
        screen_settings::color_scheme::{Colors, TreeColors},
    };
    use ratatui_core::{buffer::Buffer, layout::Rect, text::Line, widgets::Widget};

    let mut state = described_boot();
    queue_unit(
        &mut state,
        10,
        waiting("multi-user.target", &["nested.target"]),
        Duration::ZERO,
    );
    queue_unit(
        &mut state,
        11,
        waiting("nested.target", &[]),
        Duration::ZERO,
    );

    let nerd_buf = draw_in_font(
        &state,
        3000 * MS,
        Size::new(110, 24),
        &Glyphs::fitting(|_| true),
        Colors::default(),
    );
    let nerd_lines = screen_lines(&nerd_buf);
    let nerd_screen = nerd_lines.join("\n");

    let stage_row = line_with(&nerd_lines, "multi-user.target");
    assert!(
        !stage_row.contains("Target"),
        "stage heading should not render a Target tag:\n{nerd_screen}"
    );
    let nested_target_row = line_with(&nerd_lines, "nested.target");
    assert!(
        nested_target_row.contains("\u{f140} Target"),
        "nested target should render Target icon and tag:\n{nerd_screen}"
    );
    let service_row = line_with(&nerd_lines, "docker");
    assert!(
        service_row.contains("\u{f013} Service"),
        "service row should render Service icon and tag:\n{nerd_screen}"
    );

    let summary = |label: &str, unit_kind| UnitSummary {
        display_label: label.to_owned(),
        unit_description: UnitDescription::Missing,
        unit_kind,
    };
    let scope_and_slice = [BootTreeNode::Stage {
        target: summary("multi-user.target", UnitKind::Target),
        stage_progress: StageProgress::Current,
        child_nodes: vec![
            BootTreeNode::Unit {
                unit: summary("pms-scan", UnitKind::Scope),
                unit_status: UnitStatus::Waiting,
                folded_chain: Vec::new(),
                child_nodes: Vec::new(),
            },
            BootTreeNode::Unit {
                unit: summary("ksud-post-fs-data", UnitKind::Slice),
                unit_status: UnitStatus::Done,
                folded_chain: Vec::new(),
                child_nodes: Vec::new(),
            },
        ],
    }];
    let glyphs = Glyphs::fitting(|_| true);
    let tree = UnitTree {
        phase: Line::from("Stage 2"),
        tree_nodes: &scope_and_slice,
        hidden: 0,
        now: Duration::ZERO,
        hide_runs_shorter_than: Duration::from_secs(1),
        compact_columns: false,
        colors: &TreeColors::default(),
        glyphs: &glyphs,
    };
    let area = Rect::new(0, 0, 110, 5);
    let mut buf = Buffer::empty(area);
    tree.render(area, &mut buf);
    let lines = screen_lines(&buf);
    let screen = lines.join("\n");
    assert!(!lines[1].contains("Target"), "{screen}");
    assert!(lines[2].contains("\u{f1b2} Scope"), "{screen}");
    assert!(lines[3].contains("\u{f0e8} Slice"), "{screen}");
}
