//! Key-exchange offers for the aws-lc-rs provider.
//!
//! `provider()` is the only place that constructs a rustls `CryptoProvider`.
//! Callers pass that provider into `builder_with_provider` and never install
//! a process-wide default. The FIPS aws-lc build is not enabled.
//!
//! Group ids and algorithm names below match design §3 for the rows this
//! crate has to name. They are not a second registry.

use std::sync::Arc;

use opensesame_domain::transport::TransportError;
use rustls::crypto::aws_lc_rs::kx_group::X25519;
#[cfg(feature = "pqc-tls")]
use rustls::crypto::aws_lc_rs::kx_group::X25519MLKEM768;
use rustls::crypto::{CryptoProvider, SupportedKxGroup};

#[cfg(not(feature = "pqc-tls"))]
use crate::error::malformed;

/// Design §3 id. Hybrid KEM: X25519 + ML-KEM-768. TLS group
/// [`GROUP_X25519MLKEM768`].
pub const ALG_X25519MLKEM768: &str = "x25519mlkem768";

/// Design §3 id. Classical half of [`ALG_X25519MLKEM768`].
pub const ALG_X25519: &str = "x25519";

/// RFC 10024 `X25519MLKEM768` (4588). IANA Recommended.
pub const GROUP_X25519MLKEM768: u16 = 0x11EC;

/// RFC 7748 X25519, named group `0x001D`.
pub const GROUP_X25519: u16 = 0x001D;

/// Pre-standard `X25519Kyber768Draft00`. Must not be offered.
pub const GROUP_X25519KYBER768DRAFT00: u16 = 0x6399;

/// Pre-standard P-256 Kyber draft group. Must not be offered.
pub const GROUP_SECP256R1KYBER768DRAFT00: u16 = 0x639A;

/// RFC 10024 `SecP384r1MLKEM1024`. External in §3. Not offered.
pub const GROUP_SECP384R1MLKEM1024: u16 = 0x11ED;

/// True for the obsolete draft Kyber code points this crate rejects.
#[must_use]
pub const fn is_draft_kyber_group(id: u16) -> bool {
    matches!(
        id,
        GROUP_X25519KYBER768DRAFT00 | GROUP_SECP256R1KYBER768DRAFT00
    )
}

/// §3 id for a group this crate offers, if it has one.
#[must_use]
pub const fn group_alg_id(id: u16) -> Option<&'static str> {
    match id {
        GROUP_X25519MLKEM768 => Some(ALG_X25519MLKEM768),
        GROUP_X25519 => Some(ALG_X25519),
        _ => None,
    }
}

/// Which groups a config built by this crate offers, highest preference first.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyExchangeOffer {
    /// `x25519mlkem768`, then `x25519` when the `pqc-tls` feature is on.
    /// Without that feature this is X25519 only: the hybrid is not offered.
    HybridPreferred,
    /// `x25519mlkem768` only. The handshake fails unless the peer offers it.
    /// Requires the `pqc-tls` feature.
    HybridRequired,
    /// X25519 only. Not the PQ authority profile.
    ClassicalOnly,
}

/// Aws-lc-rs provider with the default offer for this build.
pub(crate) fn standard_provider() -> Arc<CryptoProvider> {
    build_provider(preferred_groups())
}

/// Aws-lc-rs provider whose groups are `offer`.
///
/// # Errors
///
/// `MalformedConfiguration` when `offer` is [`KeyExchangeOffer::HybridRequired`]
/// and the `pqc-tls` feature is off.
pub(crate) fn provider_for(offer: KeyExchangeOffer) -> Result<Arc<CryptoProvider>, TransportError> {
    Ok(build_provider(groups_for(offer)?))
}

fn preferred_groups() -> Vec<&'static dyn SupportedKxGroup> {
    #[cfg(feature = "pqc-tls")]
    {
        vec![X25519MLKEM768, X25519]
    }
    #[cfg(not(feature = "pqc-tls"))]
    {
        vec![X25519]
    }
}

fn groups_for(
    offer: KeyExchangeOffer,
) -> Result<Vec<&'static dyn SupportedKxGroup>, TransportError> {
    match offer {
        KeyExchangeOffer::ClassicalOnly => Ok(vec![X25519]),
        KeyExchangeOffer::HybridPreferred => Ok(preferred_groups()),
        KeyExchangeOffer::HybridRequired => hybrid_required_groups(),
    }
}

fn hybrid_required_groups() -> Result<Vec<&'static dyn SupportedKxGroup>, TransportError> {
    #[cfg(feature = "pqc-tls")]
    {
        Ok(vec![X25519MLKEM768])
    }
    #[cfg(not(feature = "pqc-tls"))]
    {
        Err(malformed(
            "hybrid_required offers only X25519MLKEM768 and needs the pqc-tls feature",
        ))
    }
}

fn build_provider(groups: Vec<&'static dyn SupportedKxGroup>) -> Arc<CryptoProvider> {
    // Drop anything that is not a sanctioned group. The lists above are
    // already closed; this is the backstop that keeps a draft Kyber code
    // point out of a hello if a future provider default grows one.
    let kx_groups = groups
        .into_iter()
        .filter(|group| !is_draft_kyber_group(u16::from(group.name())))
        .filter(|group| u16::from(group.name()) != GROUP_SECP384R1MLKEM1024)
        .collect();
    let mut provider = rustls::crypto::aws_lc_rs::default_provider();
    provider.kx_groups = kx_groups;
    Arc::new(provider)
}
