//! What a workload identity's fields may say (ADR 0230): its id, its issuer
//! and its subject rule, an exact `sub` or a prefix ending in one `*`.
//!
//! Issuers such as GitHub Actions are shared by everyone, and the caller picks
//! the audience, so the subject is what says whose workload this is. A prefix
//! must therefore hold at least two complete segments: `repo:acme/*` and
//! `owner:acme:*` name an owner, while `repo:*` admits every repository on the
//! platform and `repo:acme*` also admits `repo:acme-evil/app`.

const MIN_COMPLETE_SEGMENTS: usize = 2;

/// The literal part of a prefix rule that names an owner. `None` for an exact
/// rule and for a prefix too broad to accept.
fn accepted_prefix(rule: &str) -> Option<&str> {
    let prefix = rule.strip_suffix('*')?;
    // What follows the last delimiter is unfinished: `acme` in `repo:acme*`.
    let end = prefix.rfind([':', '/'])?;
    let complete = prefix[..end]
        .split([':', '/'])
        .filter(|segment| !segment.is_empty())
        .count();
    (complete >= MIN_COMPLETE_SEGMENTS && !prefix.contains('*')).then_some(prefix)
}

/// Whether `rule` may be stored.
pub(super) fn valid_subject(rule: &str) -> bool {
    printable(rule, 512) && (!rule.contains('*') || accepted_prefix(rule).is_some())
}

/// Whether a verified `sub` satisfies `rule`. A rule that could not be stored
/// matches nothing, however it came to be in a row.
pub(super) fn subject_matches(rule: &str, subject: &str) -> bool {
    if rule.contains('*') {
        accepted_prefix(rule)
            .is_some_and(|prefix| subject.len() > prefix.len() && subject.starts_with(prefix))
    } else {
        subject == rule
    }
}

/// Whether `id` has the shape of a workload id. Anything else is caller text
/// that must not be logged: it could be a token pasted in the wrong place.
#[must_use]
pub fn is_workload_id(id: &str) -> bool {
    id.strip_prefix("wl_")
        .is_some_and(|rest| rest.len() == 36 && uuid::Uuid::try_parse(rest).is_ok())
}

/// HTTPS issuers only, plus loopback HTTP for local development and tests.
pub(super) fn valid_issuer(issuer: &str) -> bool {
    let Ok(url) = url::Url::parse(issuer) else {
        return false;
    };
    let loopback = url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    (url.scheme() == "https" || loopback)
        && issuer.len() <= 256
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

pub(super) fn printable(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && !value.chars().any(char::is_control)
}
