//! Site matching for fill by reference (ADR 0150 §6.4).
//!
//! Plain url: lines and stored URLs require the exact scheme, host and port.
//! Unscoped records and explicit wildcard rules match across origins. The separate
//! approval for a specific origin, entry and field still applies.

use url::Url;

/// Longest origin a caller may name; real origins are far shorter.
pub(crate) const MAX_ORIGIN_LEN: usize = 512;

/// Longest store path a caller may name as a reference.
pub(crate) const MAX_REFERENCE_LEN: usize = 256;

/// A web origin, held in the browser's ASCII serialization
/// (`https://example.com`, `http://127.0.0.1:8080`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct WebOrigin(String);

impl WebOrigin {
    /// The origin a caller asks for. It must already be the canonical
    /// serialization `location.origin` produces — lower-case host, no default
    /// port, no path, query, fragment or credentials — so the string the
    /// extension compared on the page and the string compared here are the
    /// same bytes. Only `http` and `https` have origins worth filling.
    pub(crate) fn parse_request(raw: &str) -> Option<Self> {
        if raw.is_empty() || raw.len() > MAX_ORIGIN_LEN {
            return None;
        }
        let origin = Self::of(&Url::parse(raw).ok()?)?;
        (origin.0 == raw).then_some(origin)
    }

    /// The origin of a URL an entry declares, which may carry a path.
    fn from_declared(raw: &str) -> Option<Self> {
        if raw.len() > MAX_ORIGIN_LEN * 4 {
            return None;
        }
        Self::of(&Url::parse(raw).ok()?)
    }

    fn of(url: &Url) -> Option<Self> {
        if !matches!(url.scheme(), "http" | "https") {
            return None;
        }
        let origin = url.origin();
        origin
            .is_tuple()
            .then(|| Self(origin.ascii_serialization()))
    }
}

/// The value of the first trailer line whose key is one of `keys`
/// (case-insensitive), trimmed. `key: value`, one per line.
fn trailer_values<'a>(trailer: &'a str, keys: &'a [&str]) -> impl Iterator<Item = &'a str> + 'a {
    trailer.lines().filter_map(move |line| {
        let (key, value) = line.split_once(':')?;
        let key = key.trim();
        keys.iter()
            .any(|wanted| key.eq_ignore_ascii_case(wanted))
            .then(|| value.trim())
    })
}

/// The metadata object an `OpenSesame` account entry's trailer carries (the
/// vault writes its sites and username there, ADR 0172), if it carries one: the
/// first non-`otpauth://` text, when it is a JSON object.
pub(super) fn account_meta(trailer: &str) -> Option<serde_json::Value> {
    let kept: Vec<&str> = trailer
        .lines()
        .filter(|line| {
            !line
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("otpauth://")
        })
        .collect();
    let text = kept.join("\n");
    let text = text.trim();
    text.starts_with('{')
        .then(|| serde_json::from_str(text).ok())
        .flatten()
}

/// Match the editor's whole-host wildcards with bounded work and no backtracking.
fn wildcard_matches(pattern: &str, origin: &WebOrigin) -> bool {
    let pattern = pattern.trim();
    if pattern == "*" {
        return true;
    }
    if pattern.is_empty()
        || pattern.len() > 256
        || !pattern
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".*?-".contains(&b))
    {
        return false;
    }
    let Ok(url) = Url::parse(&origin.0) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.strip_suffix('.').unwrap_or(host).as_bytes();
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    // matched[i] tracks whether the pattern so far covers the first i bytes.
    let mut matched = [false; 254];
    matched[0] = true;
    for token in pattern.bytes() {
        if token == b'*' {
            for i in 1..=host.len() {
                matched[i] |= matched[i - 1];
            }
        } else {
            for i in (0..host.len()).rev() {
                matched[i + 1] =
                    matched[i] && (token == b'?' || token.eq_ignore_ascii_case(&host[i]));
            }
            matched[0] = false;
        }
    }
    matched[host.len()]
}

/// Both discovery and an approved fill use the same site rules.
pub(crate) fn entry_matches(trailer: &str, origin: &WebOrigin) -> bool {
    let exact = |site: &str| WebOrigin::from_declared(site).as_ref() == Some(origin);
    let Some(meta) = account_meta(trailer) else {
        return trailer_values(trailer, &["url"]).any(exact);
    };
    is_login(&meta) && matches_sites(&meta, origin)
}

pub(super) fn is_login(meta: &serde_json::Value) -> bool {
    matches!(meta["kind"].as_str(), Some("account" | "login"))
        || (meta.get("kind").is_none() && meta["username"].is_string())
}

pub(super) fn matches_sites(meta: &serde_json::Value, origin: &WebOrigin) -> bool {
    let sites = match meta.get("uris") {
        None => &[][..],
        Some(serde_json::Value::Array(list)) => list.as_slice(),
        _ => return false,
    };
    let rules = match meta.get("uriMatches") {
        None => None,
        Some(serde_json::Value::Array(list))
            if list.len() == sites.len()
                && list.iter().all(|rule| {
                    matches!(
                        rule.as_str(),
                        Some("domain" | "host" | "exact" | "never" | "wildcard" | "regex")
                    )
                }) =>
        {
            Some(list)
        }
        _ => return false,
    };
    if !sites.iter().all(serde_json::Value::is_string) {
        return false;
    }
    if sites
        .iter()
        .all(|site| site.as_str().is_some_and(|text| text.trim().is_empty()))
    {
        return !rules
            .is_some_and(|list| list.iter().any(|rule| rule == "never" || rule == "regex"));
    }
    let exact = |site: &str| WebOrigin::from_declared(site).as_ref() == Some(origin);
    sites.iter().enumerate().any(|(index, site)| {
        let Some(site) = site.as_str() else {
            return false;
        };
        match rules.and_then(|list| list[index].as_str()) {
            Some("wildcard") => wildcard_matches(site, origin),
            Some("never" | "regex") => false,
            _ => exact(site),
        }
    })
}

/// The account name for an entry: an explicit `login:`/`username:`/`user:`
/// line, else the last path segment (the `pass`/gopass convention).
pub(crate) fn login_of(name: &str, trailer: &str) -> String {
    let declared = account_meta(trailer)
        .and_then(|meta| {
            meta.get("username")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
        })
        .filter(|username| !username.is_empty());
    if let Some(username) = declared {
        return username;
    }
    trailer_values(trailer, &["login", "username", "user"])
        .find(|value| !value.is_empty())
        .map_or_else(
            || name.rsplit('/').next().unwrap_or_default().to_string(),
            str::to_string,
        )
}

/// A reference is a logical store path: slash-separated, relative, with no
/// empty, `.` or `..` segment and no control character or backslash. The
/// store confines paths itself; this refuses the shapes before they reach it.
pub(crate) fn valid_reference(reference: &str) -> bool {
    !reference.is_empty()
        && reference.len() <= MAX_REFERENCE_LEN
        && !reference.contains('\\')
        && !reference.chars().any(char::is_control)
        && reference
            .split('/')
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

#[cfg(test)]
#[path = "origin_tests.rs"]
mod tests;
