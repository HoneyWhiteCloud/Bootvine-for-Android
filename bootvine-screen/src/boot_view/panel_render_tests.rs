use std::{iter::once, time::Duration};

use ratatui_core::{layout::Size, style::Color};

use super::{
    PanelOptions, PasswordPrompt, ShownPrompt,
    screen_render_fixtures::{
        boot_in_progress, draw_in_font, render, render_prompted, render_with_panels, screen_lines,
    },
};
use crate::{
    boot_model::{
        ActiveState, Activity, BootJobs, FailureCause, JobResult, JournalExcerpt, JournalLine,
        LineSeverity, Phase, RunEnding,
    },
    boot_test_fixtures::{
        HANDOFF_UNIT, MS, queue_unit, queued_boot, running, test_vocabulary, waiting,
    },
    screen_components::{password_request::RequestHint, prompt::AnswerState},
    screen_glyphs::Glyphs,
    screen_settings::color_scheme::Colors,
};

const CRYPTSETUP_MESSAGE: &str =
    "Please enter passphrase for disk Samsung SSD 980 PRO 1TB (cryptroot):";

#[test]
fn the_stage_says_when_the_manager_has_not_answered_yet() {
    let mut state = BootJobs::new(Phase::Host, &test_vocabulary());
    let lines = render(&state, 500 * MS, 110, 24);
    assert!(
        lines[1].contains("Stage 2") && lines[1].contains("waiting for the system manager"),
        "{}",
        lines.join("\n")
    );
    state.set_root("graphical.target".to_owned());
    let lines = render(&state, 500 * MS, 110, 24);
    assert!(
        lines.iter().all(|line| !line.contains("system manager")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn a_nerd_font_on_a_truecolor_terminal_gets_the_rich_look() {
    let buffer = draw_in_font(
        &boot_in_progress(),
        12_400 * MS,
        Size::new(110, 24),
        &Glyphs::fitting(|_| true),
        Colors::default(),
    );
    let lines = screen_lines(&buffer);
    let screen = lines.join("\n");
    assert!(
        lines[0].starts_with(" \u{f108} ryzen \u{e0b0} \u{f313} NixOS 26.11 \u{e0b0}"),
        "{screen}"
    );
    assert_eq!(buffer[(1, 0)].bg, Colors::default().header.host_background);
    assert!(lines.iter().any(|line| line.contains("╰─ ")), "{screen}");
    assert!(
        lines.iter().any(|line| line.contains("\u{f04c} web")),
        "{screen}"
    );
    assert!(
        lines.iter().any(|line| line.starts_with("╭─ Timeline")),
        "{screen}"
    );
    assert!(lines.iter().any(|line| line.contains("━━━")), "{screen}");
    let footer = lines.last().expect("the screen has a footer");
    assert!(
        footer.starts_with("∑ \u{f04b} 2 running \u{e0b1} \u{f00c} 2 done"),
        "{screen}"
    );
    assert!(lines.iter().all(|line| !line.contains(" · ")), "{screen}");
}

#[test]
fn tree_on_top_timeline_below() {
    let lines = render(&boot_in_progress(), 12_400 * MS, 110, 24);
    let screen = lines.join("\n");
    assert_eq!(
        lines[0], "ryzen │ NixOS 26.11 │ generation 2771 │ Linux 7.2.9",
        "{screen}"
    );
    assert!(lines[1].starts_with("└─ Stage 2  12.4s"), "{screen}");
    assert!(lines[1].ends_with("Running"), "{screen}");
    assert!(
        lines[2].starts_with("   ├─ ◆ multi-user.target"),
        "{screen}"
    );
    assert!(
        lines[3].starts_with("   │  ├─ [|] systemd-rfkill"),
        "{screen}"
    );
    assert!(lines[4].starts_with("   │  ├─ [|] docker"), "{screen}");
    assert!(lines[5].starts_with("   │  └─ [ ] web"), "{screen}");
    assert!(lines[6].starts_with("   ├─ ○ graphical.target"), "{screen}");
    assert!(lines[7].starts_with("   └─ [×] nvidia-powerd"), "{screen}");
    let timeline = lines
        .iter()
        .position(|line| line.contains(" Timeline "))
        .expect("timeline panel");
    assert!(
        lines[timeline + 1].starts_with(&format!("{:29}Kernel", "")),
        "{screen}"
    );
    assert!(
        lines[timeline + 2].starts_with("√ sysinit.target (2 units)"),
        "{screen}"
    );
    assert!(lines[timeline + 3].starts_with("√ udev-settle"), "{screen}");
    assert!(lines[timeline + 3].contains('■'), "{screen}");
    assert!(
        lines[timeline + 4].starts_with("► systemd-rfkill"),
        "{screen}"
    );
    assert!(
        lines[timeline + 4].contains("·█")
            && lines[timeline + 4].ends_with(['▏', '▎', '▍', '▌', '▋', '▊', '▉', '█']),
        "{screen}"
    );
    assert!(lines[timeline + 5].starts_with("► docker"), "{screen}");
    assert!(
        lines[timeline..].iter().all(|line| !line.contains(" web")),
        "{screen}"
    );
    assert!(!screen.contains("root switch"), "{screen}");
    assert!(
        lines[23].starts_with("√ 2 done  2 running  3 waiting  × 1 failed"),
        "{screen}"
    );
}

#[test]
fn password_prompt_floats_over_a_dimmed_view() {
    let buffer = render_prompted(
        &boot_in_progress(),
        12_400 * MS,
        110,
        24,
        ShownPrompt::Asking(PasswordPrompt {
            message: CRYPTSETUP_MESSAGE,
            hint: &RequestHint::Hidden,
            input: "***".to_owned(),
            answer: AnswerState::Typing,
        }),
    );
    let lines = screen_lines(&buffer);
    let screen = lines.join("\n");
    let title_row = lines
        .iter()
        .position(|line| line.contains("┌ Password "))
        .unwrap_or_else(|| panic!("{screen}"));
    assert!(lines[title_row].starts_with(' '), "{screen}");
    assert!(
        lines[title_row + 1].contains(&format!("│  {CRYPTSETUP_MESSAGE}")),
        "{screen}"
    );
    assert!(lines[title_row + 3].contains("│  > ***_"), "{screen}");
    assert!(lines[title_row + 4].contains("Enter unlock"), "{screen}");
    assert!(
        lines[23].starts_with("√ 2 done  2 running  3 waiting  × 1 failed"),
        "{screen}"
    );
    assert_eq!(
        buffer[(0, 0)].fg,
        Colors::default().password.backdrop,
        "{screen}"
    );
    let corner = buffer
        .content
        .iter()
        .find(|cell| cell.symbol() == "┌")
        .unwrap_or_else(|| panic!("{screen}"));
    assert_eq!(corner.fg, Colors::default().password.frame, "{screen}");
}

#[test]
fn answered_password_prompt_shows_it_is_checking() {
    let lines = screen_lines(&render_prompted(
        &boot_in_progress(),
        12_400 * MS,
        110,
        24,
        ShownPrompt::Asking(PasswordPrompt {
            message: CRYPTSETUP_MESSAGE,
            hint: &RequestHint::Hidden,
            input: String::new(),
            answer: AnswerState::Sent,
        }),
    ));
    assert!(
        lines.iter().any(|line| line.contains("│  Checking…")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn long_password_messages_wrap_inside_narrow_screens() {
    let lines = screen_lines(&render_prompted(
        &boot_in_progress(),
        12_400 * MS,
        50,
        24,
        ShownPrompt::Asking(PasswordPrompt {
            message: CRYPTSETUP_MESSAGE,
            hint: &RequestHint::Hidden,
            input: String::new(),
            answer: AnswerState::Typing,
        }),
    ));
    let screen = lines.join("\n");
    assert!(
        lines.iter().any(|line| line.contains("(cryptroot):")),
        "{screen}"
    );
    assert!(lines.iter().any(|line| line.contains("> _")), "{screen}");
}

#[test]
fn a_rejected_passphrase_is_called_out_under_the_hint() {
    let buffer = render_prompted(
        &boot_in_progress(),
        12_400 * MS,
        110,
        24,
        ShownPrompt::Asking(PasswordPrompt {
            message: CRYPTSETUP_MESSAGE,
            hint: &RequestHint::Shown("This demo unlocks with the passphrase \"demo\"".to_owned()),
            input: String::new(),
            answer: AnswerState::Rejected,
        }),
    );
    let lines = screen_lines(&buffer);
    let screen = lines.join("\n");
    let message_row = lines
        .iter()
        .position(|line| line.contains(CRYPTSETUP_MESSAGE))
        .unwrap_or_else(|| panic!("{screen}"));
    assert!(
        lines[message_row + 1].contains("│  This demo unlocks with the passphrase \"demo\""),
        "{screen}"
    );
    assert!(
        lines[message_row + 3].contains("│  Wrong passphrase, try again"),
        "{screen}"
    );
    assert!(lines[message_row + 4].contains("│  > _"), "{screen}");
    let rejection_row = u16::try_from(message_row + 3).expect("row fits the screen");
    let warning = (0..buffer.area.width)
        .map(|column| &buffer[(column, rejection_row)])
        .find(|cell| cell.symbol() == "W")
        .unwrap_or_else(|| panic!("{screen}"));
    assert_eq!(warning.fg, Color::LightRed, "{screen}");
}

#[test]
fn sub_second_runs_stay_off_the_timeline() {
    let mut state = boot_in_progress();
    queue_unit(
        &mut state,
        20,
        running("blink.service", &[], 4000 * MS),
        4000 * MS,
    );
    state.finish_job(20, JobResult::Done, 4400 * MS);
    let lines = render(&state, 12_400 * MS, 110, 24);
    assert!(
        lines.iter().all(|line| !line.contains("blink")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn long_timeline_labels_end_in_an_ellipsis() {
    let mut state = boot_in_progress();
    queue_unit(
        &mut state,
        30,
        running("sys-kernel-config.mount", &[], 2000 * MS)
            .described("Kernel Configuration File System"),
        2000 * MS,
    );
    state.finish_job(30, JobResult::Done, 4000 * MS);
    let lines = render(&state, 12_400 * MS, 110, 24);
    assert!(
        lines
            .iter()
            .any(|line| line.starts_with("√ Kernel Configuration File…")),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn narrow_screens_drop_the_timeline() {
    let lines = render(&boot_in_progress(), 12_400 * MS, 37, 24);
    assert!(
        lines.iter().all(|line| !line.contains('■')),
        "{}",
        lines.join("\n")
    );
    assert!(lines[3].contains("systemd-rfkill"), "{}", lines.join("\n"));
}

#[test]
fn finished_stages_collapse_into_a_summary_rule() {
    let mut state = queued_boot(
        Phase::Initrd,
        Duration::ZERO,
        [waiting("initrd.target", &[])],
    );
    state.finish_job(1, JobResult::Done, 6000 * MS);
    state.switch_root(7200 * MS);
    state.set_root("graphical.target".to_owned());
    queue_unit(&mut state, 2, waiting("graphical.target", &[]), 7300 * MS);
    let lines = render(&state, 17_300 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(lines[0].ends_with("17.3s"), "{screen}");
    assert!(
        lines[1].starts_with("├─ Initrd   ■ done in 7.2s │ 1 unit"),
        "{screen}"
    );
    assert!(lines[2].starts_with("└─ Stage 2  10.1s"), "{screen}");
    assert!(lines[3].starts_with("   └─ ◆ graphical.target"), "{screen}");
    let timeline = lines
        .iter()
        .position(|line| line.contains(" Timeline "))
        .expect("timeline panel");
    let initrd_bar = &lines[timeline + 2];
    assert!(initrd_bar.starts_with("√ Initrd (1 unit)"), "{screen}");
    assert!(initrd_bar.ends_with("■│"), "{screen}");
}

#[test]
fn narrow_stage_summary_keeps_the_time_unit_and_failures() {
    let mut state = queued_boot(
        Phase::Initrd,
        Duration::ZERO,
        [
            waiting("initrd.target", &["net.service"]),
            waiting("net.service", &[]),
        ],
    );
    state.finish_job(2, JobResult::Failed, 3000 * MS);
    state.finish_job(1, JobResult::Done, 6000 * MS);
    state.switch_root(12_200 * MS);
    let lines = render(&state, 13_500 * MS, 48, 24);
    assert!(
        lines[1].contains("■ 12.2s │ 1 unit │ × 1 failed"),
        "{}",
        lines[1]
    );
}

#[test]
fn completion_without_a_display_manager_hands_back_the_console() {
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [waiting("graphical.target", &[])],
    );
    state.finish_job(1, JobResult::Done, 9000 * MS);
    let lines = render(&state, 9500 * MS, 110, 24);
    assert!(
        lines[1].starts_with("└─ ■ Boot finished in 9.5s │ handing over to the console"),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn completion_names_the_display_manager_that_started() {
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [waiting("graphical.target", &[])],
    );
    queue_unit(&mut state, 2, waiting(HANDOFF_UNIT, &[]), 500 * MS);
    state.update_activity(
        HANDOFF_UNIT,
        Activity {
            state: ActiveState::Active,
            ..Activity::default()
        },
    );
    state.finish_job(1, JobResult::Done, 9000 * MS);
    let lines = render(&state, 9500 * MS, 110, 24);
    assert!(
        lines[1]
            .starts_with("└─ ■ Boot finished in 9.5s │ handing over to display-manager.service"),
        "{}",
        lines.join("\n")
    );
    let narrow = render(&state, 9500 * MS, 48, 24);
    assert!(
        narrow[1].ends_with("Boot 9.5s │ display-manager.service"),
        "{}",
        narrow[1]
    );
}

#[test]
fn shutdown_in_progress_names_its_stage() {
    let mut state = queued_boot(
        Phase::Shutdown,
        20_000 * MS,
        [waiting("poweroff.target", &[])],
    );
    state.origin = 20_000 * MS;
    let lines = render(&state, 21_500 * MS, 110, 24);
    assert!(
        lines[1].starts_with("└─ Shutdown 1.5s") && lines[1].ends_with("Running"),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn shutdown_announces_the_handover_once_the_manager_exits() {
    let mut state = BootJobs::new(Phase::Shutdown, &test_vocabulary());
    state.origin = 20_000 * MS;
    state.run_ending = RunEnding::ManagerExited { at: 24_200 * MS };
    let lines = render(&state, 30_000 * MS, 110, 24);
    assert!(
        lines[1].starts_with("└─ ■ Shutdown finished in 4.2s │ handing over to systemd-shutdown"),
        "{}",
        lines.join("\n")
    );
}

#[test]
fn the_timeline_keeps_only_the_slowest_finished_runs() {
    let quick_units: Vec<String> = (0..10)
        .map(|index| format!("run{index:02}.service"))
        .collect();
    let after: Vec<&str> = quick_units
        .iter()
        .map(String::as_str)
        .chain(["slow.service"])
        .collect();
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [
            waiting("multi-user.target", &after),
            running("slow.service", &[], Duration::ZERO),
        ],
    );
    quick_units.iter().zip(10..).for_each(|(name, id)| {
        queue_unit(
            &mut state,
            id,
            running(name, &[], Duration::ZERO),
            Duration::ZERO,
        );
        state.finish_job(id, JobResult::Done, (1000 * id - 9000) * MS);
    });
    let lines = render(&state, 20_000 * MS, 110, 40);
    let screen = lines.join("\n");
    let timeline = lines
        .iter()
        .position(|line| line.contains(" Timeline "))
        .expect("timeline panel");
    let (tree, panel) = lines.split_at(timeline);
    assert!(tree.iter().all(|line| !line.contains('…')), "{screen}");
    let shown: Vec<&str> = quick_units
        .iter()
        .map(|name| name.trim_end_matches(".service"))
        .filter(|label| panel.iter().any(|line| line.contains(label)))
        .collect();
    assert_eq!(
        shown,
        ["run05", "run06", "run07", "run08", "run09"],
        "{screen}"
    );
}

fn explained_nvidia_failure() -> BootJobs {
    let mut state = boot_in_progress();
    state.explain_failure(
        "nvidia-powerd.service",
        FailureCause {
            reason: "exited with status 1".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![
                JournalLine::classified(
                    "ERROR! Failed to get system power limits",
                    LineSeverity::Other,
                ),
                JournalLine::classified("giving up", LineSeverity::Other),
            ]),
        },
    );
    state
}

#[test]
fn failures_show_their_reason_and_journal_lines_above_the_timeline() {
    let lines = render(&explained_nvidia_failure(), 12_400 * MS, 110, 30);
    let screen = lines.join("\n");
    let failures = lines
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    let timeline = lines
        .iter()
        .position(|line| line.contains(" Timeline "))
        .expect("timeline panel");
    assert!(failures < timeline, "{screen}");
    let row = &lines[failures + 1];
    assert!(row.starts_with("× nvidia-powerd"), "{screen}");
    assert!(
        row.contains("Failed to get system power limits"),
        "{screen}"
    );
    assert!(row.ends_with("exited with status 1"), "{screen}");
    assert!(!row.contains("ERROR!"), "{screen}");
    assert!(!screen.contains("giving up"), "{screen}");
    assert!(lines[failures + 2].contains(" Timeline "), "{screen}");
}

#[test]
fn failure_lines_are_cut_to_a_narrow_screen() {
    let lines = render(&explained_nvidia_failure(), 12_400 * MS, 30, 30);
    let screen = lines.join("\n");
    let failures = lines
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    assert_eq!(
        lines[failures + 1],
        "× nvidia-powerd Failed to get…",
        "{screen}"
    );
    assert!(!screen.contains("exited with"), "{screen}");
}

#[test]
fn a_failure_whose_journal_cannot_be_read_says_so() {
    let mut state = boot_in_progress();
    state.explain_failure(
        "nvidia-powerd.service",
        FailureCause {
            reason: "exited with status 1".to_owned(),
            journal_excerpt: JournalExcerpt::Unreadable,
        },
    );
    let lines = render(&state, 12_400 * MS, 110, 30);
    let screen = lines.join("\n");
    let failures = lines
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    let row = &lines[failures + 1];
    assert!(row.starts_with("× nvidia-powerd"), "{screen}");
    assert!(
        row.contains("the journal of this unit could not be read"),
        "{screen}"
    );
    assert!(row.ends_with("exited with status 1"), "{screen}");
}

#[test]
fn failure_telling_lines_use_theme_severity_colors() {
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        [
            waiting(
                "multi-user.target",
                &["err.service", "warn.service", "info.service"],
            ),
            waiting("err.service", &[]),
            waiting("warn.service", &[]),
            waiting("info.service", &[]),
        ],
    );
    state.finish_job(2, JobResult::Failed, 1000 * MS);
    state.finish_job(3, JobResult::Failed, 2000 * MS);
    state.finish_job(4, JobResult::Failed, 3000 * MS);
    state.explain_failure(
        "err.service",
        FailureCause {
            reason: "status 1".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                "ERROR! fatal init",
                LineSeverity::Other,
            )]),
        },
    );
    state.explain_failure(
        "warn.service",
        FailureCause {
            reason: "status 2".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                "[WARN] slow probe",
                LineSeverity::Other,
            )]),
        },
    );
    state.explain_failure(
        "info.service",
        FailureCause {
            reason: "status 3".to_owned(),
            journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                "plain message",
                LineSeverity::Other,
            )]),
        },
    );

    let colors = Colors::default();
    let buffer = draw_in_font(
        &state,
        4000 * MS,
        Size::new(110, 24),
        &Glyphs::fitting(|_| true),
        colors,
    );
    let lines = screen_lines(&buffer);
    let screen = lines.join("\n");
    let find_cell_fg = |needle: &str| {
        let (row_idx, col_idx) = lines
            .iter()
            .enumerate()
            .find_map(|(r, line)| {
                line.find(needle)
                    .map(|byte_idx| (r, line[..byte_idx].chars().count()))
            })
            .unwrap_or_else(|| panic!("missing {needle:?}\n{screen}"));
        buffer[(
            u16::try_from(col_idx).expect("col fits"),
            u16::try_from(row_idx).expect("row fits"),
        )]
            .fg
    };

    assert_eq!(find_cell_fg("fatal init"), colors.failures.error_line);
    assert_eq!(find_cell_fg("slow probe"), colors.failures.warning_line);
    assert_eq!(find_cell_fg("plain message"), colors.failures.log);
    assert_eq!(find_cell_fg("status 1"), colors.failures.reason);
}

#[test]
fn dependency_failures_stay_out_of_the_failure_panel() {
    let mut state = queued_boot(
        Phase::Host,
        1000 * MS,
        [
            waiting("multi-user.target", &["web.service"]),
            waiting("web.service", &[]),
        ],
    );
    state.finish_job(2, JobResult::Dependency, 2000 * MS);
    let lines = render(&state, 3000 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(!screen.contains(" Failures "), "{screen}");
    assert!(screen.contains("[×] web"), "{screen}");
    assert!(screen.contains("× 1 failed"), "{screen}");
}

#[test]
fn pinned_timeline_survives_an_overflowing_tree_while_default_drops_it() {
    let extra_units: Vec<String> = (0..28)
        .map(|index| format!("svc{index:02}.service"))
        .collect();
    let after: Vec<&str> = extra_units
        .iter()
        .map(String::as_str)
        .chain(["slow-running.service"])
        .collect();
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        once(waiting("multi-user.target", &after))
            .chain(extra_units.iter().map(|name| waiting(name, &[])))
            .chain(once(running("slow-running.service", &[], 2000 * MS))),
    );
    queue_unit(
        &mut state,
        100,
        running("early-heavy.service", &[], 500 * MS),
        500 * MS,
    );
    state.finish_job(100, JobResult::Done, 3500 * MS);

    let unpinned = render_with_panels(&state, 6000 * MS, 80, 24, PanelOptions::default());
    let unpinned_screen = unpinned.join("\n");
    assert!(
        !unpinned_screen.contains(" Timeline "),
        "unpinned timeline should give way to the overflowing tree:\n{unpinned_screen}"
    );

    let pinned = render_with_panels(
        &state,
        6000 * MS,
        80,
        24,
        PanelOptions {
            pin_timeline: true,
            ..PanelOptions::default()
        },
    );
    let pinned_screen = pinned.join("\n");
    assert!(
        pinned_screen.contains(" Timeline "),
        "pinned timeline should stay visible:\n{pinned_screen}"
    );
    assert!(
        pinned_screen.contains("early-heavy"),
        "finished slow run should remain on pinned timeline:\n{pinned_screen}"
    );
    assert!(
        pinned_screen.contains("slow-running"),
        "running service should remain visible:\n{pinned_screen}"
    );
    assert!(
        pinned.iter().any(|line| line.contains(" more")),
        "overflowing tree should collapse with a hidden-unit count:\n{pinned_screen}"
    );
}

#[test]
fn a_unit_failing_while_its_job_is_queued_is_drawn_and_counted_once_as_failed() {
    use crate::boot_test_fixtures::nested_boot_sample;

    let mut state = nested_boot_sample();
    state.update_activity(
        "nm.service",
        Activity {
            state: ActiveState::Failed,
            ..Activity::default()
        },
    );
    let lines = render(&state, 3000 * MS, 110, 24);
    let screen = lines.join("\n");
    assert!(screen.contains("   │     └─ [×] nm"), "{screen}");
    let failures = lines
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    assert_eq!(lines[failures + 1], "× nm", "{screen}");
    assert_eq!(
        lines.last().expect("footer").as_str(),
        "√ 0 done  1 running  5 waiting  × 1 failed",
        "{screen}"
    );

    state.finish_job(4, JobResult::Timeout, 2000 * MS);
    let timed_out = render(&state, 3000 * MS, 110, 24);
    let timed_out_screen = timed_out.join("\n");
    let failures = timed_out
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    assert!(
        timed_out[failures + 2].contains(" Timeline "),
        "{timed_out_screen}"
    );
    assert!(
        timed_out.last().expect("footer").ends_with("× 1 failed"),
        "{timed_out_screen}"
    );
}

#[test]
fn pinned_timeline_and_single_line_failure_panel_coordinate_heights_and_overflow() {
    let ok_units: Vec<String> = (0..18).map(|i| format!("ok{i:02}.service")).collect();
    let fail_units: Vec<String> = (0..6).map(|i| format!("bad{i:02}.service")).collect();
    let after: Vec<&str> = ok_units
        .iter()
        .chain(fail_units.iter())
        .map(String::as_str)
        .collect();
    let mut state = queued_boot(
        Phase::Host,
        Duration::ZERO,
        once(waiting("multi-user.target", &after))
            .chain(ok_units.iter().map(|name| waiting(name, &[])))
            .chain(fail_units.iter().map(|name| waiting(name, &[]))),
    );
    for (idx, name) in fail_units.iter().enumerate() {
        let job_id = u32::try_from(2 + ok_units.len() + idx).expect("job id fits");
        state.finish_job(job_id, JobResult::Failed, 1000 * MS);
        state.explain_failure(
            name,
            FailureCause {
                reason: "status 1".to_owned(),
                journal_excerpt: JournalExcerpt::Lines(vec![JournalLine::classified(
                    "ERROR! failed unit",
                    LineSeverity::Other,
                )]),
            },
        );
    }
    queue_unit(
        &mut state,
        100,
        running("early-heavy.service", &[], 500 * MS),
        500 * MS,
    );
    state.finish_job(100, JobResult::Done, 3500 * MS);

    let lines = render_with_panels(
        &state,
        6000 * MS,
        80,
        16,
        PanelOptions {
            pin_timeline: true,
            ..PanelOptions::default()
        },
    );
    let screen = lines.join("\n");
    assert!(screen.contains(" Failures "), "{screen}");
    assert!(screen.contains(" Timeline "), "{screen}");
    assert!(
        lines.iter().any(|line| line.contains("more failed")),
        "expected failure panel overflow when squeezed beside overflowing tree and pinned timeline:\n{screen}"
    );
    let failures_idx = lines
        .iter()
        .position(|line| line.contains(" Failures "))
        .expect("failure panel");
    let timeline_idx = lines
        .iter()
        .position(|line| line.contains(" Timeline "))
        .expect("timeline panel");
    assert!(failures_idx < timeline_idx, "{screen}");
    let overflow_line = &lines[timeline_idx - 1];
    assert!(overflow_line.starts_with("… "), "{screen}");
    let shown_fail_rows = timeline_idx - failures_idx - 2;
    let hidden_count: usize = overflow_line
        .trim_start_matches("… ")
        .split_whitespace()
        .next()
        .and_then(|s| s.parse().ok())
        .expect("numeric overflow count");
    assert_eq!(shown_fail_rows + hidden_count, 6, "{screen}");
}
