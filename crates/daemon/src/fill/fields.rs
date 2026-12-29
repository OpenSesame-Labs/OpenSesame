//! A suggestion and the approved read must agree on the entry's field.
//! No generic line-one fallback for structured non-login items.
use super::{
    origin::{account_meta, entry_matches, is_login, login_of, matches_sites, WebOrigin},
    produced::{password_of, Filled},
    source::SourceError,
};
use opensesame_authenticator_core::{parse_totp, totp_code, OtpKind, OtpUri};
use opensesame_sealed_store::Entry;
use serde_json::Value;
use zeroize::Zeroizing;

#[derive(Clone, Copy, Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Field {
    Password,
    Username,
    OneTimeCode,
    CcName,
    CcNumber,
    CcExpMonth,
    CcExpYear,
    CcExp,
    CcCsc,
}

fn authenticator(entry: &Entry, meta: &Value) -> Option<OtpUri> {
    if let Some(otp) = &entry.otp {
        return (otp.kind == OtpKind::Totp).then(|| otp.clone());
    }
    if let Some(seed) = meta["totp"].as_str().filter(|s| !s.trim().is_empty()) {
        return parse_totp(seed).ok();
    }
    let values = &meta["values"];
    let method = if meta["kind"] == "credential" {
        &values["method"]
    } else {
        values["methods"]
            .as_array()?
            .iter()
            .find(|m| m["type"] == "authenticator")?
    };
    let secret = method["secret"].as_str()?.trim();
    if secret.is_empty() {
        return None;
    }
    parse_totp(secret).ok()
}

fn digits(text: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn card_part<'a>(entry: &'a Entry, meta: &'a Value, field: Field) -> Option<&'a str> {
    let values = &meta["values"];
    let part = match field {
        Field::CcName => values["cardholder"].as_str()?.trim(),
        Field::CcNumber => entry.secret.as_str(),
        Field::CcExpMonth => values["expMonth"].as_str()?,
        Field::CcExpYear => values["expYear"].as_str()?,
        Field::CcCsc => values["code"].as_str()?,
        _ => return None,
    };
    let valid = match field {
        Field::CcName => !part.is_empty() && !part.chars().any(char::is_control),
        Field::CcNumber => digits(part, 12, 19),
        Field::CcExpMonth => digits(part, 1, 2) && matches!(part.parse::<u8>(), Ok(1..=12)),
        Field::CcExpYear => digits(part, 4, 4),
        Field::CcCsc => digits(part, 3, 4),
        _ => false,
    };
    valid.then_some(part)
}

pub(super) fn eligible(entry: &Entry, origin: &WebOrigin, field: Option<Field>) -> bool {
    let Some(field) = field else {
        return entry_matches(&entry.trailer, origin);
    };
    let Some(meta) = account_meta(&entry.trailer) else {
        return entry_matches(&entry.trailer, origin)
            && match field {
                Field::Username => true,
                Field::Password => !entry.secret.is_empty(),
                Field::OneTimeCode => entry
                    .otp
                    .as_ref()
                    .is_some_and(|otp| otp.kind == OtpKind::Totp),
                _ => false,
            };
    };
    if !matches_sites(&meta, origin) || meta["values"]["retiredAt"].is_string() {
        return false;
    }
    let login = is_login(&meta);
    let credential =
        |kind: &str| meta["kind"] == "credential" && meta["values"]["method"]["type"] == kind;
    match field {
        Field::Username => {
            login
                && meta["username"]
                    .as_str()
                    .is_some_and(|user| !user.trim().is_empty())
        }
        Field::Password => {
            if !login && !credential("password") {
                return false;
            }
            // Mirror the facade's first-password selection without deriving a
            // password while listing suggestions.
            let values = &meta["values"];
            let method = std::iter::once(&values["method"])
                .chain(values["methods"].as_array().into_iter().flatten())
                .find(|method| method["type"] == "password");
            let Some(method) = method else {
                return !entry.secret.is_empty();
            };
            !method["sealed"].is_null()
                || method["generator"]["id"] == "sphinx"
                || method["secret"].as_str().is_some_and(|s| !s.is_empty())
                || (method["generator"]["id"] != "derived" && !entry.secret.is_empty())
        }
        Field::OneTimeCode => {
            (login || credential("authenticator")) && authenticator(entry, &meta).is_some()
        }
        _ if meta["kind"] != "card" => false,
        Field::CcExp => {
            card_part(entry, &meta, Field::CcExpMonth).is_some()
                && card_part(entry, &meta, Field::CcExpYear).is_some()
        }
        _ => card_part(entry, &meta, field).is_some(),
    }
}

pub(super) fn resolve(
    entry: &Entry,
    reference: &str,
    origin: &WebOrigin,
    field: Field,
) -> Result<Filled, SourceError> {
    if !eligible(entry, origin, Some(field)) {
        return Err(SourceError::Missing);
    }
    let value = match field {
        Field::Password => return password_of(entry),
        Field::Username => login_of(reference, &entry.trailer),
        Field::OneTimeCode => {
            let meta = account_meta(&entry.trailer).unwrap_or(Value::Null);
            let otp = authenticator(entry, &meta).ok_or(SourceError::Missing)?;
            let now = u64::try_from(opensesame_time::Utc::now().timestamp())
                .map_err(|_| SourceError::Failed)?;
            totp_code(&otp, now).map_err(|_| SourceError::Failed)?
        }
        _ => {
            let meta = account_meta(&entry.trailer).ok_or(SourceError::Missing)?;
            let part = |key| card_part(entry, &meta, key).ok_or(SourceError::Missing);
            match field {
                Field::CcExp => format!(
                    "{:0>2}/{}",
                    part(Field::CcExpMonth)?,
                    part(Field::CcExpYear)?
                ),
                _ => part(field)?.to_owned(),
            }
        }
    };
    Ok(Filled {
        value: Zeroizing::new(value),
        pepper: false,
    })
}
