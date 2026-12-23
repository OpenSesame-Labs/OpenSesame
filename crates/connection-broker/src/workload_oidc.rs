//! Workload OIDC verification (ADR 0230).
//!
//! A workload presents the token its platform minted for it (GitHub Actions,
//! a Vercel Function, any OIDC issuer an owner configured). The token is
//! checked against the one workload identity it names: exact issuer, exact
//! audience, the identity's subject rule, signature by a key the issuer
//! publishes, and a short validity window. The issuer comes from the stored
//! row, never from the token, so a token cannot choose who verifies it.
//!
//! Keys are fetched from the issuer's own discovery document, cached per
//! issuer, and fetched at most once per [`REFETCH_FLOOR`] per issuer, whether
//! the last attempt succeeded or not: concurrent requests wait on one fetch,
//! and a token naming an unknown key cannot make the Host fetch again.
//!
//! The only way to a [`VerifiedWorkload`] is [`ConnectionBroker::authenticate_workload`],
//! and the config-read and transit operations take one (ADR 0178): no caller
//! can reach them with a row it looked up or built itself.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use jsonwebtoken::{decode, decode_header, jwk::JwkSet, Algorithm, DecodingKey, Validation};
use serde::Deserialize;

use crate::error::Result as BrokerResult;
use crate::workload::WorkloadIdentity;
use crate::ConnectionBroker;

const MAX_TOKEN_BYTES: usize = 8192;
const MAX_DOCUMENT_BYTES: usize = 64 * 1024;
const KEYS_TTL: Duration = Duration::from_secs(600);
const REFETCH_FLOOR: Duration = Duration::from_secs(30);
const LEEWAY_SECONDS: u64 = 30;
/// Longest token lifetime accepted. Platform tokens live minutes to an hour.
const MAX_LIFETIME_SECONDS: i64 = 2 * 3600;

/// Every failure is this one value: the caller learns nothing about which
/// check refused it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Refused;

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct WorkloadClaims {
    pub sub: String,
    pub iat: i64,
    pub exp: i64,
}

/// Proof that a presented token verified against this workload identity.
/// Constructed only by [`ConnectionBroker::authenticate_workload`]; the
/// config-read and transit operations take it instead of a row.
#[derive(Debug, Clone)]
pub struct VerifiedWorkload {
    identity: WorkloadIdentity,
    subject: String,
}

impl VerifiedWorkload {
    #[must_use]
    pub fn identity(&self) -> &WorkloadIdentity {
        &self.identity
    }

    /// The token's `sub`, which matched the identity's subject rule.
    #[must_use]
    pub fn subject(&self) -> &str {
        &self.subject
    }

    /// The crate's own tests act as an already-verified workload.
    #[cfg(test)]
    pub(crate) fn assume(identity: WorkloadIdentity) -> Self {
        let subject = identity.subject.clone();
        Self { identity, subject }
    }
}

impl ConnectionBroker {
    /// The workload `id` names, once `token` has proved itself to it.
    /// `Ok(None)` for every refusal, whichever check failed and whether or
    /// not the row exists. `loopback_permitted` admits a plain-http loopback
    /// issuer and is true only outside production safeguards.
    ///
    /// # Errors
    ///
    /// Only when storage cannot be read.
    pub async fn authenticate_workload(
        &self,
        id: &str,
        token: &str,
        loopback_permitted: bool,
    ) -> BrokerResult<Option<VerifiedWorkload>> {
        let Some(identity) = self.find_workload(id).await? else {
            return Ok(None);
        };
        let now = opensesame_time::Utc::now().timestamp();
        Ok(verify(&identity, token, now, loopback_permitted)
            .await
            .ok()
            .map(|claims| VerifiedWorkload {
                identity,
                subject: claims.sub,
            }))
    }
}

struct IssuerKeys {
    keys: BTreeMap<String, (Algorithm, DecodingKey)>,
    fetched: Instant,
}

#[derive(Default)]
struct Cache {
    issuers: HashMap<String, IssuerKeys>,
    /// When a fetch for the issuer last started, successful or not.
    attempted: HashMap<String, Instant>,
    /// One refresh at a time per issuer; others wait and reuse its result.
    refreshing: HashMap<String, Arc<tokio::sync::Mutex<()>>>,
}

fn cache() -> &'static Mutex<Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// Fetch a small JSON document over a client pinned to public addresses: an
/// owner-configured issuer cannot point the Host at its own network. The body
/// is read incrementally and abandoned past [`MAX_DOCUMENT_BYTES`], whatever
/// the response claims about its length.
async fn fetch_json<T: for<'de> Deserialize<'de>>(url: &str, loopback: bool) -> Result<T, Refused> {
    let client = crate::workload::issuer_client(url, loopback)
        .await
        .map_err(|_| Refused)?;
    let mut response = client.get(url).send().await.map_err(|_| Refused)?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|length| length > MAX_DOCUMENT_BYTES as u64)
    {
        return Err(Refused);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Refused)? {
        if body.len() + chunk.len() > MAX_DOCUMENT_BYTES {
            return Err(Refused);
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| Refused)
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    jwks_uri: String,
}

fn same_origin(a: &url::Url, b: &url::Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// Public signing keys only: RSA for RS256, P-256 for ES256. Anything else in
/// the set — private members, other curves, encryption keys — is skipped.
fn usable_keys(set: JwkSet) -> BTreeMap<String, (Algorithm, DecodingKey)> {
    use jsonwebtoken::jwk::{AlgorithmParameters, PublicKeyUse};
    let mut keys = BTreeMap::new();
    for jwk in set.keys {
        let Some(kid) = jwk.common.key_id.clone().filter(|kid| kid.len() <= 256) else {
            continue;
        };
        if matches!(jwk.common.public_key_use, Some(ref usage) if *usage != PublicKeyUse::Signature)
        {
            continue;
        }
        let algorithm = match &jwk.algorithm {
            _ if opensesame_proof::assert_proof_key_strength(&jwk).is_err() => continue,
            AlgorithmParameters::RSA(_) => Algorithm::RS256,
            AlgorithmParameters::EllipticCurve(_) => Algorithm::ES256,
            _ => continue,
        };
        if let Ok(key) = DecodingKey::from_jwk(&jwk) {
            keys.insert(kid, (algorithm, key));
        }
    }
    keys
}

async fn fetch_keys(
    issuer: &str,
    loopback: bool,
) -> Result<BTreeMap<String, (Algorithm, DecodingKey)>, Refused> {
    let issuer_url = url::Url::parse(issuer).map_err(|_| Refused)?;
    // OIDC Discovery §4: the path is appended to the issuer without its
    // trailing slash, and the document's issuer must match exactly.
    let document: Discovery = fetch_json(
        &format!(
            "{}/.well-known/openid-configuration",
            issuer.trim_end_matches('/')
        ),
        loopback,
    )
    .await?;
    let jwks_url = url::Url::parse(&document.jwks_uri).map_err(|_| Refused)?;
    // The document must be this issuer's, and its keys must live with it.
    if document.issuer != issuer || !same_origin(&issuer_url, &jwks_url) {
        return Err(Refused);
    }
    let set: JwkSet = fetch_json(jwks_url.as_str(), loopback).await?;
    Ok(usable_keys(set))
}

/// The cached key, if the issuer's keys are fresh and include `kid`.
fn cached_key(issuer: &str, kid: &str) -> Result<Option<(Algorithm, DecodingKey)>, Refused> {
    let cache = cache().lock().map_err(|_| Refused)?;
    Ok(cache
        .issuers
        .get(issuer)
        .filter(|entry| entry.fetched.elapsed() < KEYS_TTL)
        .and_then(|entry| entry.keys.get(kid).cloned()))
}

async fn key_for(
    issuer: &str,
    kid: &str,
    loopback: bool,
) -> Result<(Algorithm, DecodingKey), Refused> {
    if let Some(found) = cached_key(issuer, kid)? {
        return Ok(found);
    }
    let gate = {
        let mut cache = cache().lock().map_err(|_| Refused)?;
        Arc::clone(cache.refreshing.entry(issuer.to_string()).or_default())
    };
    let _refreshing = gate.lock().await;
    // Another request may have refreshed while this one waited.
    if let Some(found) = cached_key(issuer, kid)? {
        return Ok(found);
    }
    {
        let mut cache = cache().lock().map_err(|_| Refused)?;
        if cache
            .attempted
            .get(issuer)
            .is_some_and(|at| at.elapsed() < REFETCH_FLOOR)
        {
            return Err(Refused);
        }
        cache.attempted.insert(issuer.to_string(), Instant::now());
    }
    let keys = fetch_keys(issuer, loopback).await?;
    let found = keys.get(kid).cloned();
    cache().lock().map_err(|_| Refused)?.issuers.insert(
        issuer.to_string(),
        IssuerKeys {
            keys,
            fetched: Instant::now(),
        },
    );
    found.ok_or(Refused)
}

/// Verify `token` as `workload`. `now` is Unix seconds. `loopback` admits a
/// plain-http loopback issuer and is true only outside production safeguards.
///
/// # Errors
///
/// [`Refused`] for any failure, whichever check it was.
pub(crate) async fn verify(
    workload: &WorkloadIdentity,
    token: &str,
    now: i64,
    loopback: bool,
) -> Result<WorkloadClaims, Refused> {
    if token.is_empty() || token.len() > MAX_TOKEN_BYTES {
        return Err(Refused);
    }
    let header = decode_header(token).map_err(|_| Refused)?;
    if !matches!(header.alg, Algorithm::RS256 | Algorithm::ES256) {
        return Err(Refused);
    }
    let kid = header.kid.ok_or(Refused)?;
    let (algorithm, key) = key_for(&workload.issuer, &kid, loopback).await?;
    if algorithm != header.alg {
        return Err(Refused);
    }
    let mut policy = Validation::new(algorithm);
    policy.set_issuer(&[&workload.issuer]);
    policy.set_audience(&[&workload.audience]);
    policy.set_required_spec_claims(&["exp", "iat", "iss", "aud", "sub"]);
    policy.leeway = LEEWAY_SECONDS;
    policy.validate_nbf = true;
    let claims = decode::<WorkloadClaims>(token, &key, &policy)
        .map_err(|_| Refused)?
        .claims;
    let leeway = i64::try_from(LEEWAY_SECONDS).map_err(|_| Refused)?;
    if claims.iat > now + leeway
        || claims.exp <= now - leeway
        || claims.exp.saturating_sub(claims.iat) > MAX_LIFETIME_SECONDS
        || !workload.subject_matches(&claims.sub)
    {
        return Err(Refused);
    }
    Ok(claims)
}

#[cfg(test)]
#[path = "workload_oidc_tests.rs"]
mod tests;
