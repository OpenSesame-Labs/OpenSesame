//! The one place `OpenSesame` builds a `reqwest` client.
//!
//! reqwest 0.13 trusts whatever certificate authorities the operating system
//! lists. That would let a root installed on the host (a corporate proxy, a
//! debugging tool) read credentials on their way to a provider. Clients made
//! here trust the Mozilla roots compiled into the binary and nothing else, on
//! every platform. A hop that needs a private authority declares it in a
//! transport profile (`opensesame-transport-security`), which replaces this
//! TLS configuration.
//!
//! `clippy.toml` refuses reqwest's own constructors everywhere else.

use std::sync::{Arc, LazyLock};

use rustls::{ClientConfig, RootCertStore};

static ROOTS: LazyLock<Arc<RootCertStore>> = LazyLock::new(|| {
    Arc::new(RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    })
});

/// The one crypto provider this crate's TLS uses, named at every config.
#[expect(
    deprecated,
    reason = "the workspace links one rustls provider, ring; rustls discourages it for lacking post-quantum key exchange"
)]
fn tls_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// A fresh configuration for each client, so two clients never share TLS
/// session tickets.
fn tls_config() -> ClientConfig {
    let mut config = ClientConfig::builder_with_provider(tls_provider())
        .with_safe_default_protocol_versions()
        .expect("the provider supports the default TLS versions")
        .with_root_certificates(Arc::clone(&ROOTS))
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    config
}

/// A client with reqwest's default settings and the bundled roots.
///
/// # Panics
///
/// If the client cannot be initialised, as `reqwest::Client::new` does.
#[must_use]
pub fn client() -> reqwest::Client {
    builder().build().expect("the default HTTP client builds")
}

/// A builder whose TLS trusts the bundled roots. Timeouts, redirects, proxies
/// and DNS are the caller's to set.
#[expect(
    clippy::disallowed_methods,
    reason = "this is the constructor the rule points to"
)]
pub fn builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder().tls_backend_preconfigured(tls_config())
}

/// [`builder`] for a blocking client.
#[cfg(feature = "blocking")]
#[expect(
    clippy::disallowed_methods,
    reason = "this is the constructor the rule points to"
)]
pub fn blocking_builder() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder().tls_backend_preconfigured(tls_config())
}
