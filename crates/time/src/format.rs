use std::fmt;

/// Fractional-second policy for RFC 3339 output.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SecondsFormat {
    AutoSi,
    Millis,
    Micros,
    Nanos,
    Secs,
}

/// Lazily displayable formatted date/time text.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Formatted(pub(crate) String);

pub(crate) fn year(value: i32) -> String {
    if value < 0 {
        format!("-{:04}", value.unsigned_abs())
    } else if value > 9_999 {
        format!("+{value}")
    } else {
        format!("{value:04}")
    }
}

impl fmt::Display for Formatted {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// The fewest of 0, 3, 6 or 9 digits that lose nothing.
pub(crate) const fn auto_digits(fraction: u32) -> u32 {
    if fraction == 0 {
        0
    } else if fraction.is_multiple_of(1_000_000) {
        3
    } else if fraction.is_multiple_of(1_000) {
        6
    } else {
        9
    }
}
