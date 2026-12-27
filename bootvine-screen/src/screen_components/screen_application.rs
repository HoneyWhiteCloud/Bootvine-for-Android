use std::{fmt::Debug, hash::Hash, path::PathBuf, rc::Rc, time::Duration};

use tracing::info;

use crate::{
    boot_model::{BootChange, BootProgress, Scope, ShellReadiness, boot_origin::BootOrigin},
    boot_view::{BootView, PanelOptions, ScreenLook, ShellHandoverSummary},
    screen_components::{
        boot_screen::{BootScreen, BootScreenMessage, PhaseChange},
        component::{Component, Viewed},
        console_claim::{
            ConsoleClaim, ConsoleMessage, Foreground, ForegroundMove, Lending, OwnConsole,
            OwnTerminalPlacement, OwnTerminalSwitch, Refresh, TerminalSwitch,
        },
        handover::{DisplayManager, Handover, HandoverMessage, ShellStart, WatchEnding},
        passphrase_input::KeyPress,
        password_request::{PasswordAnswer, PasswordRequest, PromptAsker, PromptDeadline},
        prompt::{Prompt, PromptAction, PromptMessage},
    },
    screen_settings::color_scheme::Colors,
};

pub struct BootWatch {
    pub boot_screen: BootScreen,
    pub boot_origin: BootOrigin,
    pub screen_colors: Colors,
    pub watch_scope: Scope,
    pub password_prompt: Prompt,
    pub console_claim: ConsoleClaim,
    pub handover_state: Handover,
}

#[derive(Debug)]
pub enum Message {
    Boot(Vec<BootChange>),
    Tick,
    KeyPressed(KeyPress),
    PasswordRequestsListed(Vec<PasswordRequest>),
    TerminalActivated(u16),
    OriginRead(BootOrigin),
    ShellQueryAnswered(ShellStart),
    DisplayManagerAnswered(DisplayManager),
    Terminated,
    Prompt(PromptMessage),
    Console(ConsoleMessage),
    Handover(HandoverMessage),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Command {
    TakeForeground,
    ActivateOwnTerminal,
    QuietKernel,
    InspectConsole,
    ReadOrigin,
    SendAnswer {
        file: PathBuf,
        answer: PasswordAnswer,
    },
    AskShellStarting,
    AskDisplayManagerState,
    StayInFront,
    StepAside,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Subscription {
    AbandonmentOf {
        file: PathBuf,
        deadline: PromptDeadline,
        asker: PromptAsker,
    },
    FrameTicks,
    DeadlineAt(Duration),
}

const _: () = {
    fn plain_data<Value: Clone + Eq + Debug>() {}
    fn diffable<Value: Clone + Eq + Hash + Debug>() {}
    let _ = plain_data::<Command>;
    let _ = diffable::<Subscription>;
};

pub enum ScreenView<'a> {
    Boot(BootView<'a>),
    ShellSummary(ShellHandoverSummary<'a>),
    Unchanged,
}

impl Component for BootWatch {
    type Message = Message;
    type Action = Vec<Command>;

    fn update(&mut self, message: Message, now: Duration) -> Vec<Command> {
        match message {
            Message::Boot(changes) => self.follow_boot_changes(changes, now),
            Message::Tick => {
                self.boot_screen.update(BootScreenMessage::Tick, now);
                Vec::new()
            }
            Message::KeyPressed(key) => self.press_key(key, now),
            Message::PasswordRequestsListed(listed) => self.follow_requests(listed, now),
            Message::TerminalActivated(active) => self.switch_terminal(active),
            Message::OriginRead(origin) => {
                self.boot_origin = origin;
                Vec::new()
            }
            Message::ShellQueryAnswered(ShellStart::Starting) => {
                info!("a shell is starting, leaving the failures above it");
                self.handover_state.settle_for_shell(now);
                self.finish_when_settled()
            }
            Message::ShellQueryAnswered(ShellStart::NotStarting) => {
                self.handover_state = Handover::Ended(WatchEnding::ViewerLeft);
                Vec::new()
            }
            Message::DisplayManagerAnswered(display_manager) => {
                self.display_manager_answered(display_manager)
            }
            Message::Terminated => self.terminate(),
            Message::Prompt(prompt_message) => {
                self.password_prompt.update(prompt_message, now);
                Vec::new()
            }
            Message::Console(console_message) => self.console_claim.update(console_message, now),
            Message::Handover(handover_message) => {
                self.handover_state.update(handover_message, now)
            }
        }
    }
}

impl Viewed for BootWatch {
    type View<'view> = ScreenView<'view>;

    fn view(&self, now: Duration) -> ScreenView<'_> {
        let now = self.boot_screen.boot_jobs.screen_clock(now);
        let look = ScreenLook {
            screen_colors: self.screen_colors,
            glyph_table: Rc::clone(&self.console_claim.console_look.glyph_table),
        };
        match &self.handover_state {
            Handover::Ended(WatchEnding::ShellTookOver) => {
                ScreenView::ShellSummary(ShellHandoverSummary {
                    boot_jobs: &self.boot_screen.boot_jobs,
                    screen_look: look,
                    drawn_at: now,
                    boot_origin: &self.boot_origin,
                })
            }
            Handover::Watching | Handover::HandingOver { .. }
                if self.console_claim.console_lending != Lending::Lent =>
            {
                ScreenView::Boot(BootView {
                    boot_jobs: &self.boot_screen.boot_jobs,
                    boot_projection: self.boot_screen.boot_projection(),
                    screen_look: look,
                    screen_timing: &self.boot_screen.screen_timing,
                    drawn_at: now,
                    boot_origin: &self.boot_origin,
                    password_prompt: self.password_prompt.view(now),
                    panels: PanelOptions::default(),
                })
            }
            Handover::Watching
            | Handover::HandingOver { .. }
            | Handover::SettlingForShell { .. }
            | Handover::Ended(_) => ScreenView::Unchanged,
        }
    }
}

impl BootWatch {
    #[must_use]
    pub fn subscriptions(&self) -> Vec<Subscription> {
        let animating = matches!(
            self.handover_state,
            Handover::Watching | Handover::HandingOver { .. }
        ) && self.console_claim.console_lending != Lending::Lent
            && self.boot_screen.boot_jobs.progress() == BootProgress::InProgress;
        self.password_prompt
            .subscriptions()
            .chain(animating.then_some(Subscription::FrameTicks))
            .chain(self.handover_state.subscriptions())
            .collect()
    }

    fn follow_boot_changes(&mut self, changes: Vec<BootChange>, now: Duration) -> Vec<Command> {
        let origin = match self
            .boot_screen
            .update(BootScreenMessage::Changed(changes), now)
        {
            PhaseChange::Entered(_) => Some(Command::ReadOrigin),
            PhaseChange::Unchanged => None,
        };
        let pending_switch = match self.console_claim.own_terminal_switch() {
            OwnTerminalSwitch::Pending => Some(Command::ActivateOwnTerminal),
            OwnTerminalSwitch::Settled => None,
        };
        self.handover_state.follow_boot(
            &self.boot_screen.boot_jobs,
            &self.boot_screen.screen_timing,
            now,
        );
        origin
            .into_iter()
            .chain(pending_switch)
            .chain([Command::InspectConsole])
            .chain(self.finish_when_settled())
            .collect()
    }

    fn finish_when_settled(&mut self) -> Vec<Command> {
        if matches!(self.handover_state, Handover::SettlingForShell { .. })
            && self.boot_screen.boot_jobs.shell_readiness() == ShellReadiness::Settled
        {
            self.handover_state = Handover::Ended(WatchEnding::ShellTookOver);
            return vec![Command::StayInFront];
        }
        Vec::new()
    }

    fn press_key(&mut self, key: KeyPress, now: Duration) -> Vec<Command> {
        match self
            .password_prompt
            .update(PromptMessage::KeyPressed(key), now)
        {
            PromptAction::Quit => {
                self.handover_state = Handover::Ended(WatchEnding::ViewerLeft);
                Vec::new()
            }
            PromptAction::Submitted {
                request,
                passphrase,
            } => vec![Command::SendAnswer {
                file: request.file,
                answer: PasswordAnswer {
                    socket: request.socket,
                    passphrase,
                },
            }],
            PromptAction::Absorbed => Vec::new(),
        }
    }

    fn follow_requests(&mut self, listed: Vec<PasswordRequest>, now: Duration) -> Vec<Command> {
        if self.watch_scope != Scope::System {
            return Vec::new();
        }
        let foreground_move = self.console_claim.foreground_move(listed.len());
        let prompt_message = match self.console_claim.foreground_state {
            Foreground::Holding | Foreground::Switching => PromptMessage::RequestsListed(listed),
            Foreground::StayingBehind => PromptMessage::RequestsHidden(listed),
        };
        self.password_prompt.update(prompt_message, now);
        match foreground_move {
            ForegroundMove::TakeForeground => vec![Command::TakeForeground],
            ForegroundMove::Stay => Vec::new(),
        }
    }

    fn leave_console_to_another_program(&mut self) -> Vec<Command> {
        info!("another program took the console, leaving it there");
        self.console_claim.foreground_state = Foreground::StayingBehind;
        self.handover_state = Handover::Ended(WatchEnding::BootCompleted);
        vec![Command::StayInFront]
    }

    fn switch_terminal(&mut self, active: u16) -> Vec<Command> {
        if matches!(self.console_claim.own_console, OwnConsole::Virtual(own) | OwnConsole::Hosted(own) if own == active)
        {
            self.console_claim
                .own_terminal_placed(OwnTerminalPlacement::InFront);
            return Vec::new();
        }
        if self.console_claim.terminal_switched(active) == TerminalSwitch::Ignored {
            return Vec::new();
        }
        match self.handover_state {
            Handover::Watching => vec![Command::AskDisplayManagerState],
            Handover::HandingOver { .. } => self.leave_console_to_another_program(),
            Handover::SettlingForShell { .. } | Handover::Ended(_) => Vec::new(),
        }
    }

    fn display_manager_answered(&mut self, display_manager: DisplayManager) -> Vec<Command> {
        if !matches!(
            self.handover_state,
            Handover::Watching | Handover::HandingOver { .. }
        ) {
            return Vec::new();
        }
        match display_manager {
            DisplayManager::Running => self.leave_console_to_another_program(),
            DisplayManager::NotRunning => {
                self.console_claim.request(Refresh::Repaint);
                vec![Command::ActivateOwnTerminal]
            }
        }
    }

    fn terminate(&mut self) -> Vec<Command> {
        if self.watch_scope == Scope::System
            && self.console_claim.foreground_state != Foreground::StayingBehind
            && matches!(self.console_claim.own_console, OwnConsole::Virtual(_))
            && matches!(
                self.handover_state,
                Handover::Watching | Handover::HandingOver { .. }
            )
        {
            return vec![Command::AskShellStarting];
        }
        self.handover_state = Handover::Ended(WatchEnding::ViewerLeft);
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        boot_model::{Activity, BootJobs, ConsolePrompt, JobKind, Phase},
        boot_test_fixtures::{MS, facts, test_vocabulary},
        boot_view::console_palette::ConsoleLook,
        screen_components::console_claim::MarkerPresence,
        screen_components::{
            handover::LATE_FAILURES_PATIENCE,
            password_request::tests::cryptsetup_request,
            prompt::{Passphrase, ShownRequest},
        },
        screen_settings::config_file::Timing,
    };

    fn watching_model() -> BootWatch {
        BootWatch {
            boot_screen: BootScreen::new(
                BootJobs::new(Phase::Host, &test_vocabulary()),
                Timing::default(),
                Duration::ZERO,
            ),
            boot_origin: BootOrigin::default(),
            screen_colors: Colors::default(),
            watch_scope: Scope::System,
            password_prompt: Prompt::default(),
            console_claim: ConsoleClaim::new(
                OwnConsole::Virtual(12),
                Foreground::Holding,
                MarkerPresence::Absent,
                ConsoleLook::default(),
            ),
            handover_state: Handover::Watching,
        }
    }

    #[test]
    fn a_switch_the_kernel_never_completed_is_asked_again_on_each_boot_change() {
        let mut model = watching_model();
        let _ = model.update(
            Message::Console(ConsoleMessage::OwnTerminalPlaced(
                OwnTerminalPlacement::Behind,
            )),
            MS,
        );
        assert!(
            model
                .update(shell_job_queued(), 2 * MS)
                .contains(&Command::ActivateOwnTerminal)
        );
        assert_eq!(
            model.update(Message::TerminalActivated(12), 3 * MS),
            Vec::new()
        );
        assert!(
            !model
                .update(shell_job_queued(), 4 * MS)
                .contains(&Command::ActivateOwnTerminal)
        );
    }

    #[test]
    fn a_console_prompt_by_another_program_sends_the_screen_behind_until_it_ends() {
        let mut model = watching_model();
        assert_eq!(
            model.update(
                Message::Console(ConsoleMessage::PromptChanged(ConsolePrompt::Showing)),
                MS
            ),
            vec![Command::StepAside]
        );
        assert_eq!(
            model.console_claim.foreground_state,
            Foreground::StayingBehind
        );
        assert_eq!(
            model.update(
                Message::Console(ConsoleMessage::PromptChanged(ConsolePrompt::Showing)),
                MS
            ),
            Vec::new()
        );
        assert_eq!(
            model.update(
                Message::Console(ConsoleMessage::PromptChanged(ConsolePrompt::Absent)),
                MS
            ),
            vec![Command::TakeForeground]
        );
    }

    fn shell_job_queued() -> Message {
        Message::Boot(vec![
            BootChange::TrackUnit {
                facts: facts("emergency.service", &[]),
                activity: Activity::default(),
            },
            BootChange::QueueJob {
                id: 90,
                unit: "emergency.service".to_owned(),
                kind: JobKind::BringsUp,
                at: 2000 * MS,
            },
        ])
    }

    fn press(key: KeyPress) -> Message {
        Message::KeyPressed(key)
    }

    #[test]
    fn a_shell_takes_over_once_its_start_job_is_in_the_model() {
        let mut model = watching_model();
        assert_eq!(
            model.update(Message::Terminated, MS),
            vec![Command::AskShellStarting]
        );
        assert_eq!(
            model.update(Message::ShellQueryAnswered(ShellStart::Starting), MS),
            Vec::<Command>::new()
        );
        assert!(matches!(
            model.handover_state,
            Handover::SettlingForShell { .. }
        ));
        assert!(
            model
                .update(shell_job_queued(), 2 * MS)
                .contains(&Command::StayInFront)
        );
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::ShellTookOver)
        ));
    }

    #[test]
    fn a_shell_that_never_shows_up_takes_over_at_the_deadline() {
        let mut model = watching_model();
        let _ = model.update(Message::ShellQueryAnswered(ShellStart::Starting), MS);
        assert_eq!(
            model.update(Message::Handover(HandoverMessage::DeadlinePassed), 2 * MS),
            Vec::<Command>::new()
        );
        assert_eq!(
            model.update(
                Message::Handover(HandoverMessage::DeadlinePassed),
                MS + LATE_FAILURES_PATIENCE
            ),
            vec![Command::StayInFront]
        );
    }

    #[test]
    fn stopping_without_a_shell_leaves_at_once() {
        let mut model = watching_model();
        let _ = model.update(Message::Terminated, MS);
        let _ = model.update(Message::ShellQueryAnswered(ShellStart::NotStarting), MS);
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::ViewerLeft)
        ));
    }

    #[test]
    fn another_terminal_is_reclaimed_while_watching_unless_a_display_manager_runs() {
        let mut model = watching_model();
        assert_eq!(
            model.update(Message::TerminalActivated(1), MS),
            vec![Command::AskDisplayManagerState]
        );
        assert_eq!(
            model.update(
                Message::DisplayManagerAnswered(DisplayManager::NotRunning),
                MS
            ),
            vec![Command::ActivateOwnTerminal]
        );
        assert_eq!(model.console_claim.pending_refresh, Refresh::Repaint);
        let _ = model.update(Message::TerminalActivated(1), 2 * MS);
        assert_eq!(
            model.update(
                Message::DisplayManagerAnswered(DisplayManager::Running),
                2 * MS
            ),
            vec![Command::StayInFront]
        );
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::BootCompleted)
        ));
    }

    #[test]
    fn a_terminal_taken_while_handing_over_is_left_to_the_display_manager() {
        let mut model = watching_model();
        model.handover_state = Handover::HandingOver { deadline: 10 * MS };
        assert_eq!(
            model.update(Message::TerminalActivated(1), 2 * MS),
            vec![Command::StayInFront]
        );
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::BootCompleted)
        ));
    }

    #[test]
    fn a_typed_passphrase_is_sent_to_the_requests_socket() {
        let mut model = watching_model();
        let _ = model.update(
            Message::PasswordRequestsListed(vec![cryptsetup_request("ask.x")]),
            MS,
        );
        let _ = model.update(press(KeyPress::Character('q')), MS);
        assert!(
            !matches!(model.handover_state, Handover::Ended(_)),
            "q is typed into the prompt, not a quit"
        );
        assert_eq!(
            model.update(press(KeyPress::Enter), MS),
            vec![Command::SendAnswer {
                file: PathBuf::from("ask.x"),
                answer: PasswordAnswer {
                    socket: PathBuf::from("/run/systemd/ask-password/sck.1"),
                    passphrase: Passphrase::from("q"),
                },
            }]
        );
        let _ = model.update(press(KeyPress::Escape), MS);
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::ViewerLeft)
        ));
    }

    #[test]
    fn a_terminal_drawn_by_kmscon_is_left_to_the_display_manager_that_takes_it() {
        let mut model = watching_model();
        model.console_claim = ConsoleClaim::new(
            OwnConsole::Hosted(12),
            Foreground::Holding,
            MarkerPresence::Absent,
            ConsoleLook::default(),
        );
        assert_eq!(
            model.update(Message::TerminalActivated(1), MS),
            vec![Command::AskDisplayManagerState]
        );
        model.handover_state = Handover::HandingOver { deadline: 10 * MS };
        assert_eq!(
            model.update(Message::TerminalActivated(12), 2 * MS),
            Vec::new()
        );
        assert!(matches!(model.handover_state, Handover::HandingOver { .. }));
        assert_eq!(
            model.update(Message::TerminalActivated(1), 3 * MS),
            vec![Command::StayInFront]
        );
        assert!(matches!(
            model.handover_state,
            Handover::Ended(WatchEnding::BootCompleted)
        ));
    }

    #[test]
    fn a_terminal_drawn_by_kmscon_shows_the_password_prompt() {
        let mut model = watching_model();
        model.console_claim = ConsoleClaim::new(
            OwnConsole::Hosted(12),
            Foreground::Holding,
            MarkerPresence::Absent,
            ConsoleLook::default(),
        );
        assert_eq!(
            model.update(
                Message::PasswordRequestsListed(vec![cryptsetup_request("ask.x")]),
                MS
            ),
            Vec::<Command>::new()
        );
        assert!(matches!(
            model.password_prompt.shown_request,
            ShownRequest::Asking(_)
        ));
    }

    #[test]
    fn bootvine_comes_forward_once_another_agents_prompt_is_gone() {
        let mut model = watching_model();
        model.console_claim.foreground_state = Foreground::StayingBehind;
        assert_eq!(
            model.update(
                Message::PasswordRequestsListed(vec![cryptsetup_request("ask.x")]),
                MS
            ),
            Vec::<Command>::new()
        );
        assert!(matches!(
            model.password_prompt.shown_request,
            ShownRequest::Idle
        ));
        assert_eq!(
            model.update(Message::PasswordRequestsListed(Vec::new()), MS),
            vec![Command::TakeForeground]
        );
    }

    #[test]
    fn subscriptions_follow_the_model() {
        let mut model = watching_model();
        assert!(model.subscriptions().contains(&Subscription::FrameTicks));
        let _ = model.update(
            Message::PasswordRequestsListed(vec![cryptsetup_request("ask.x")]),
            MS,
        );
        assert!(
            model
                .subscriptions()
                .iter()
                .any(|subscription| matches!(subscription, Subscription::AbandonmentOf { .. }))
        );
        let _ = model.update(
            Message::Console(ConsoleMessage::ResumeMarker(MarkerPresence::Present)),
            MS,
        );
        assert!(!model.subscriptions().contains(&Subscription::FrameTicks));
        model.handover_state = Handover::HandingOver { deadline: 10 * MS };
        assert!(
            model
                .subscriptions()
                .contains(&Subscription::DeadlineAt(10 * MS))
        );
    }

    #[test]
    fn hosted_console_settles_switching_when_its_own_terminal_activates() {
        let mut model = watching_model();
        model.console_claim = ConsoleClaim::new(
            OwnConsole::Hosted(12),
            Foreground::Switching,
            MarkerPresence::Absent,
            ConsoleLook::default(),
        );
        assert_eq!(
            model.console_claim.own_terminal_switch(),
            OwnTerminalSwitch::Pending
        );
        assert_eq!(model.update(Message::TerminalActivated(12), MS), Vec::new());
        assert_eq!(model.console_claim.foreground_state, Foreground::Holding);
        assert_eq!(
            model.console_claim.own_terminal_switch(),
            OwnTerminalSwitch::Settled
        );
        assert!(
            !model
                .update(shell_job_queued(), 2 * MS)
                .contains(&Command::ActivateOwnTerminal)
        );
    }

    #[test]
    fn undelivered_answer_restores_typing_so_user_can_retry() {
        let mut model = watching_model();
        let _ = model.update(
            Message::PasswordRequestsListed(vec![cryptsetup_request("ask.x")]),
            MS,
        );
        let _ = model.update(press(KeyPress::Character('a')), MS);
        assert_eq!(
            model.update(press(KeyPress::Enter), MS).len(),
            1,
            "first enter submits"
        );
        assert!(
            model.update(press(KeyPress::Enter), MS).is_empty(),
            "double enter is ignored while awaiting delivery"
        );
        let _ = model.update(
            Message::Prompt(PromptMessage::AnswerUndelivered(PathBuf::from("ask.x"))),
            2 * MS,
        );
        let _ = model.update(press(KeyPress::Character('b')), 2 * MS);
        assert_eq!(
            model.update(press(KeyPress::Enter), 2 * MS),
            vec![Command::SendAnswer {
                file: PathBuf::from("ask.x"),
                answer: PasswordAnswer {
                    socket: PathBuf::from("/run/systemd/ask-password/sck.1"),
                    passphrase: Passphrase::from("b"),
                },
            }]
        );
    }
}
