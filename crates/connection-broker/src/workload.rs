//! Workload identities (ADR 0230): a CI job or a serverless function proves
//! who it is with its platform's own OIDC token, and the Host — not the
//! caller — decides what that identity may reach. Two reaches exist:
//!
//! - **Config read.** The values of named project configs in one environment.
//!   This is the explicit export grant ADR 0005 asks for: an owner or admin
//!   wrote the row, and the row names the configs. ADR 0052's value API stays
//!   write-only for every other caller.
//! - **Transit.** Seal and open opaque bytes under a named project key derived
//!   from the deployment seal key. The workload never holds the key; the
//!   ciphertext only opens for the same project, key name and context.
//!
//! Token verification is [`oidc`]. Config read and transit
//! take its [`VerifiedWorkload`] proof, never a bare row (ADR 0178).

use std::collections::BTreeMap;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};

use crate::crypto::{open_with_ad, seal_with_ad, SealedBlob};
use crate::error::{BrokerError, Result};
use crate::secret_config::{valid_key_name, valid_slug, StoreSecretSource};
use crate::store;
use crate::sync_target::SyncSecretSource;
use crate::workload::rows as workload_store;

#[cfg(any(test, feature = "oidc-issuer-stand-in"))]
#[path = "workload_issuer_stand_in.rs"]
pub mod issuer_stand_in;
#[path = "workload_oidc.rs"]
pub mod oidc;
#[path = "workload_store.rs"]
mod rows;
#[path = "workload_rules.rs"]
mod rules;

pub use oidc::VerifiedWorkload;
pub use rules::is_workload_id;
use rules::{printable, valid_issuer};

/// Every config in the granted environment.
pub const ANY_CONFIG: &str = "*";
const MAX_LIST: usize = 64;
const MAX_TRANSIT_BYTES: usize = 64 * 1024;
const MAX_CONTEXT_BYTES: usize = 512;
const CIPHERTEXT_PREFIX: &str = "oswt1:";
const ENVIRONMENTS: &[&str] = &["development", "staging", "production", "custom"];

/// A workload identity row. Metadata only; safe to return to its managers.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct WorkloadIdentity {
    pub id: String,
    pub organization_id: String,
    pub project_id: String,
    pub name: String,
    /// Exact OIDC issuer the token must carry (`iss`).
    pub issuer: String,
    /// Exact audience the token must carry (one of `aud`).
    pub audience: String,
    /// Exact `sub`, or a prefix naming an owner and ending in `*`.
    pub subject: String,
    /// The config environment the workload may read. `None`: no config read.
    pub environment: Option<String>,
    /// Config slugs the workload may read; `["*"]` is every config in
    /// `environment`.
    pub config_slugs: Vec<String>,
    /// Transit key names the workload may seal and open with.
    pub transit_keys: Vec<String>,
    pub created_by: Option<String>,
    pub created_at: String,
}

impl WorkloadIdentity {
    /// Whether a verified `sub` claim satisfies this identity's subject rule.
    #[must_use]
    pub fn subject_matches(&self, subject: &str) -> bool {
        rules::subject_matches(&self.subject, subject)
    }

    fn may_read(&self, slug: &str) -> bool {
        self.environment.is_some()
            && self
                .config_slugs
                .iter()
                .any(|granted| granted == ANY_CONFIG || granted == slug)
    }

    fn may_use_key(&self, key: &str) -> bool {
        self.transit_keys.iter().any(|granted| granted == key)
    }
}

/// The create request. Validated in full before anything is stored.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateWorkload {
    pub name: String,
    pub issuer: String,
    pub audience: String,
    pub subject: String,
    #[serde(default)]
    pub environment: Option<String>,
    #[serde(default)]
    pub config_slugs: Vec<String>,
    #[serde(default)]
    pub transit_keys: Vec<String>,
}

fn invalid(message: &str) -> BrokerError {
    BrokerError::Invalid(message.into())
}

impl CreateWorkload {
    fn validate(&self) -> Result<()> {
        if !valid_slug(&self.name) {
            return Err(invalid(
                "name must be lowercase [a-z0-9-], at most 64 chars",
            ));
        }
        if !valid_issuer(&self.issuer) {
            return Err(invalid(
                "issuer must be an https URL with no query or fragment",
            ));
        }
        if !printable(&self.audience, 256) {
            return Err(invalid("audience must be 1-256 printable characters"));
        }
        if !rules::valid_subject(&self.subject) {
            return Err(invalid(
                "subject must be an exact value, or a prefix that names an owner and ends in a \
                 single `*`, such as `repo:acme/*`",
            ));
        }
        if let Some(environment) = &self.environment {
            if !ENVIRONMENTS.contains(&environment.as_str()) {
                return Err(invalid("environment is not a config environment"));
            }
        }
        if self.config_slugs.len() > MAX_LIST || self.transit_keys.len() > MAX_LIST {
            return Err(invalid("at most 64 configs and 64 transit keys"));
        }
        if self.environment.is_none() != self.config_slugs.is_empty() {
            return Err(invalid("config_slugs and environment are granted together"));
        }
        if !self
            .config_slugs
            .iter()
            .all(|slug| slug == ANY_CONFIG || valid_slug(slug))
        {
            return Err(invalid("config_slugs holds an invalid slug"));
        }
        if !self.transit_keys.iter().all(|key| valid_key_name(key)) {
            return Err(invalid("transit_keys holds an invalid key name"));
        }
        if self.config_slugs.is_empty() && self.transit_keys.is_empty() {
            return Err(invalid(
                "a workload must be granted a config or a transit key",
            ));
        }
        Ok(())
    }
}

/// Associated data binding transit ciphertext to its tenant, project, key and
/// caller-chosen context. Length-prefixed so no two tuples encode alike.
fn transit_ad(workload: &WorkloadIdentity, key: &str, context: &str) -> Vec<u8> {
    let mut ad = b"opensesame-workload-transit-v1".to_vec();
    for part in [
        workload.organization_id.as_str(),
        workload.project_id.as_str(),
        key,
        context,
    ] {
        ad.extend_from_slice(&(part.len() as u64).to_be_bytes());
        ad.extend_from_slice(part.as_bytes());
    }
    ad
}

fn encode_blob(blob: &SealedBlob) -> Result<String> {
    let nonce_len = u8::try_from(blob.nonce.len()).map_err(|_| invalid("nonce length"))?;
    let mut bytes = vec![nonce_len];
    bytes.extend_from_slice(&blob.nonce);
    bytes.extend_from_slice(&blob.ciphertext);
    Ok(format!(
        "{CIPHERTEXT_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(bytes)
    ))
}

fn decode_blob(text: &str) -> Result<SealedBlob> {
    let unreadable = || invalid("ciphertext is not a workload transit ciphertext");
    let body = text
        .strip_prefix(CIPHERTEXT_PREFIX)
        .ok_or_else(unreadable)?;
    let bytes = URL_SAFE_NO_PAD.decode(body).map_err(|_| unreadable())?;
    let (&nonce_len, rest) = bytes.split_first().ok_or_else(unreadable)?;
    if rest.len() < usize::from(nonce_len) {
        return Err(unreadable());
    }
    let (nonce, ciphertext) = rest.split_at(usize::from(nonce_len));
    Ok(SealedBlob {
        ciphertext: ciphertext.to_vec(),
        nonce: nonce.to_vec(),
        aad_digest: String::new(),
    })
}

fn checked_transit(workload: &WorkloadIdentity, key: &str, context: &str) -> Result<()> {
    if !workload.may_use_key(key) {
        return Err(BrokerError::MaterializationDenied);
    }
    if context.len() > MAX_CONTEXT_BYTES || context.chars().any(char::is_control) {
        return Err(invalid("context must be at most 512 printable bytes"));
    }
    Ok(())
}

/// The client the Host uses to read an issuer's discovery document or keys:
/// HTTPS to globally routable addresses, pinned against DNS rebinding, no
/// proxy, no redirects. Plain-http loopback only when `loopback_permitted`
/// (development and test deployments).
///
/// # Errors
///
/// `Invalid` when the URL is not HTTPS, does not resolve, or resolves only to
/// internal addresses.
pub async fn issuer_client(url: &str, loopback_permitted: bool) -> Result<reqwest::Client> {
    crate::egress::pinned_public_client(url, std::time::Duration::from_secs(5), loopback_permitted)
        .await
}

impl crate::ConnectionBroker {
    /// # Errors
    ///
    /// Returns an error when the request is invalid or storage fails.
    pub async fn create_workload(
        &self,
        organization_id: &str,
        project_id: &str,
        create: CreateWorkload,
        actor_id: Option<&str>,
    ) -> Result<WorkloadIdentity> {
        create.validate()?;
        let row = WorkloadIdentity {
            id: format!("wl_{}", uuid::Uuid::now_v7()),
            organization_id: organization_id.to_string(),
            project_id: project_id.to_string(),
            name: create.name,
            // Exact, trailing slash included: it is compared with `iss`.
            issuer: create.issuer,
            audience: create.audience,
            subject: create.subject,
            environment: create.environment,
            config_slugs: create.config_slugs,
            transit_keys: create.transit_keys,
            created_by: actor_id.map(str::to_string),
            created_at: workload_store::now(),
        };
        workload_store::insert(&self.pool, &row).await?;
        Ok(row)
    }

    /// # Errors
    ///
    /// Returns an error when storage cannot be read.
    pub async fn list_workloads(
        &self,
        organization_id: &str,
        project_id: &str,
    ) -> Result<Vec<WorkloadIdentity>> {
        workload_store::list(&self.pool, organization_id, project_id).await
    }

    /// Unscoped lookup by id. Metadata only: acting as the workload takes
    /// [`crate::ConnectionBroker::authenticate_workload`].
    ///
    /// # Errors
    ///
    /// Returns an error when storage cannot be read.
    pub async fn find_workload(&self, id: &str) -> Result<Option<WorkloadIdentity>> {
        if !is_workload_id(id) {
            return Ok(None);
        }
        workload_store::get(&self.pool, id).await
    }

    /// # Errors
    ///
    /// Returns `WorkloadNotFound` when no such workload exists in the tenant.
    pub async fn delete_workload(&self, organization_id: &str, id: &str) -> Result<()> {
        if workload_store::delete(&self.pool, organization_id, id).await? {
            Ok(())
        } else {
            Err(BrokerError::WorkloadNotFound)
        }
    }

    /// Resolved values of one granted config for a verified workload.
    /// A config outside the grant reads exactly like a missing one.
    ///
    /// # Errors
    ///
    /// `ConfigNotFound` outside the grant; seal or storage failures otherwise.
    pub async fn workload_config_values(
        &self,
        verified: &VerifiedWorkload,
        slug: &str,
    ) -> Result<BTreeMap<String, String>> {
        let workload = verified.identity();
        if !valid_slug(slug) || !workload.may_read(slug) {
            return Err(BrokerError::ConfigNotFound);
        }
        let config =
            store::list_secret_configs(&self.pool, &workload.organization_id, &workload.project_id)
                .await?
                .into_iter()
                .find(|config| config.slug == slug)
                .filter(|config| Some(&config.environment) == workload.environment.as_ref())
                .ok_or(BrokerError::ConfigNotFound)?;
        let key = *self.sealing_key()?;
        StoreSecretSource::new(self.pool.clone(), key)
            .load_config_secrets(&workload.organization_id, &workload.project_id, &config.id)
            .await
    }

    /// # Errors
    ///
    /// `MaterializationDenied` for an ungranted key; invalid input or an
    /// unavailable seal key otherwise.
    pub fn workload_seal(
        &self,
        verified: &VerifiedWorkload,
        key: &str,
        context: &str,
        plaintext: &[u8],
    ) -> Result<String> {
        let workload = verified.identity();
        checked_transit(workload, key, context)?;
        if plaintext.len() > MAX_TRANSIT_BYTES {
            return Err(invalid("plaintext exceeds 64 KiB"));
        }
        let blob = seal_with_ad(
            self.sealing_key()?,
            &transit_ad(workload, key, context),
            plaintext,
        )?;
        encode_blob(&blob)
    }

    /// # Errors
    ///
    /// `MaterializationDenied` for an ungranted key; `Invalid` when the
    /// ciphertext does not open under this project, key and context.
    pub fn workload_open(
        &self,
        verified: &VerifiedWorkload,
        key: &str,
        context: &str,
        ciphertext: &str,
    ) -> Result<Vec<u8>> {
        let workload = verified.identity();
        checked_transit(workload, key, context)?;
        if ciphertext.len() > MAX_TRANSIT_BYTES * 2 {
            return Err(invalid("ciphertext is too large"));
        }
        let ad = transit_ad(workload, key, context);
        let mut blob = decode_blob(ciphertext)?;
        // The digest is derived, not carried: the ciphertext names no context.
        blob.aad_digest = crate::crypto::digest(&ad);
        let master = self.sealing_key()?;
        open_with_ad(master, &ad, &blob)
            .map_err(|_| invalid("ciphertext does not open under this key and context"))
    }
}
