use std::{mem::replace, time::Duration};

use zeroize::{Zeroize, Zeroizing};

use crate::screen_components::{
    component::{Component, Viewed},
    password_request::TypingDisplay,
};

const ROOM_FOR_TYPING: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyPress {
    Character(char),
    Enter,
    Backspace,
    Escape,
    ClearLine,
    Interrupt,
    Other,
}

pub struct PassphraseInput {
    typed_passphrase: Zeroizing<String>,
    typing_display: TypingDisplay,
}

impl From<TypingDisplay> for PassphraseInput {
    fn from(display: TypingDisplay) -> Self {
        Self {
            typed_passphrase: Zeroizing::new(String::with_capacity(ROOM_FOR_TYPING)),
            typing_display: display,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum KeyEffect {
    Submitted(Zeroizing<String>),
    Edited,
}

impl Component for PassphraseInput {
    type Message = KeyPress;
    type Action = KeyEffect;

    fn update(&mut self, key: KeyPress, _now: Duration) -> KeyEffect {
        match key {
            KeyPress::Enter => {
                return KeyEffect::Submitted(Zeroizing::new(replace(
                    &mut *self.typed_passphrase,
                    String::with_capacity(ROOM_FOR_TYPING),
                )));
            }
            KeyPress::Backspace => {
                if let Some(last) = self.typed_passphrase.chars().next_back() {
                    let kept = self.typed_passphrase.len() - last.len_utf8();
                    let mut retained = Zeroizing::new(String::with_capacity(ROOM_FOR_TYPING));
                    retained.push_str(&self.typed_passphrase[..kept]);
                    self.typed_passphrase.zeroize();
                    self.typed_passphrase = retained;
                }
            }
            KeyPress::ClearLine => self.typed_passphrase.zeroize(),
            KeyPress::Character(character)
                if self.typed_passphrase.len() + character.len_utf8() <= ROOM_FOR_TYPING =>
            {
                self.typed_passphrase.push(character);
            }
            KeyPress::Character(_) | KeyPress::Escape | KeyPress::Interrupt | KeyPress::Other => {}
        }
        KeyEffect::Edited
    }
}

impl Viewed for PassphraseInput {
    type View<'view> = String;

    fn view(&self, _now: Duration) -> String {
        match self.typing_display {
            TypingDisplay::Silent => String::new(),
            TypingDisplay::Plain => self.typed_passphrase.to_string(),
            TypingDisplay::Masked => "*".repeat(self.typed_passphrase.chars().count()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(text: &str) -> PassphraseInput {
        let mut typed = PassphraseInput::from(TypingDisplay::Masked);
        text.chars().for_each(|character| {
            assert_eq!(
                typed.update(KeyPress::Character(character), Duration::ZERO),
                KeyEffect::Edited
            );
        });
        typed
    }

    #[test]
    fn hides_what_is_typed() {
        let mut typed = typed("secret");
        typed.update(KeyPress::Backspace, Duration::ZERO);
        assert_eq!(typed.view(Duration::ZERO), "*****");
    }

    #[test]
    fn clearing_the_line_empties_it() {
        let mut typed = typed("secret");
        typed.update(KeyPress::ClearLine, Duration::ZERO);
        assert_eq!(typed.typed_passphrase.as_str(), "");
    }

    #[test]
    fn enter_hands_over_what_was_typed() {
        let mut typed = typed("secret");
        let submitted = typed.update(KeyPress::Enter, Duration::ZERO);
        assert_eq!(
            submitted,
            KeyEffect::Submitted(Zeroizing::new("secret".to_owned()))
        );
        assert_eq!(typed.typed_passphrase.as_str(), "");
        assert!(typed.typed_passphrase.capacity() >= ROOM_FOR_TYPING);
    }

    #[test]
    fn backspace_and_clear_preserve_preallocated_capacity() {
        let mut typed = typed("séc");
        typed.update(KeyPress::Backspace, Duration::ZERO);
        assert_eq!(typed.typed_passphrase.as_str(), "sé");
        assert!(typed.typed_passphrase.capacity() >= ROOM_FOR_TYPING);
        typed.update(KeyPress::Backspace, Duration::ZERO);
        assert_eq!(typed.typed_passphrase.as_str(), "s");
        assert!(typed.typed_passphrase.capacity() >= ROOM_FOR_TYPING);
        typed.update(KeyPress::ClearLine, Duration::ZERO);
        assert_eq!(typed.typed_passphrase.as_str(), "");
        assert!(typed.typed_passphrase.capacity() >= ROOM_FOR_TYPING);
    }
}
