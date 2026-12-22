//! A loopback OIDC issuer for workload tests (ADR 0230): discovery, a JWKS
//! with one RSA key, and a signer.
//!
//! Compiled for the crate's own tests and, behind the `oidc-issuer-stand-in`
//! feature, for the gateway's — never into a shipped binary.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use serde_json::{json, Value};
use x509_parser::{prelude::FromDer, public_key::PublicKey, x509::SubjectPublicKeyInfo};

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use crate::workload::WorkloadIdentity;

/// A running stand-in issuer.
pub struct FakeIssuer {
    pub issuer: String,
    signing: EncodingKey,
    fetches: Arc<AtomicUsize>,
}

impl FakeIssuer {
    /// Discovery and JWKS requests served so far.
    #[must_use]
    pub fn fetches(&self) -> usize {
        self.fetches.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn sign(&self, claims: &Value) -> String {
        self.sign_with("test-key", claims)
    }

    /// Sign claims under a chosen key id.
    ///
    /// # Panics
    ///
    /// Panics when the claims cannot be encoded.
    #[must_use]
    pub fn sign_with(&self, kid: &str, claims: &Value) -> String {
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some(kid.into());
        encode(&header, claims, &self.signing).unwrap()
    }

    /// Fresh claims that satisfy [`workload`].
    #[must_use]
    pub fn claims(&self, now: i64) -> Value {
        json!({"iss": self.issuer, "aud": "https://vercel.com/acme",
            "sub": "owner:acme:project:api:environment:production",
            "iat": now, "nbf": now, "exp": now + 600, "jti": uuid::Uuid::new_v4().to_string()})
    }
}

/// `discovery_issuer` overrides the issuer the discovery document claims.
pub async fn fake_issuer_with(discovery_issuer: Option<&str>) -> FakeIssuer {
    fake_issuer_at(false, discovery_issuer).await
}

/// # Panics
///
/// When the loopback listener or the RSA fixture cannot be made.
///
/// `trailing_slash` makes the issuer identifier end in `/`, as some
/// providers' do; `discovery_issuer` overrides the issuer the discovery
/// document claims.
pub async fn fake_issuer_at(trailing_slash: bool, discovery_issuer: Option<&str>) -> FakeIssuer {
    let pair =
        opensesame_pki_core::keys::generate(opensesame_pki_core::KeyAlgorithm::Rsa2048).unwrap();
    let der = pair.public_key_der();
    let (_, spki) = SubjectPublicKeyInfo::from_der(&der).unwrap();
    let PublicKey::RSA(public) = spki.parsed().unwrap() else {
        panic!("RSA fixture");
    };
    let modulus = public.modulus.strip_prefix(&[0]).unwrap_or(public.modulus);
    let jwks = json!({"keys": [{"kty": "RSA", "alg": "RS256", "use": "sig", "kid": "test-key",
        "n": URL_SAFE_NO_PAD.encode(modulus), "e": URL_SAFE_NO_PAD.encode(public.exponent)}]});
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let issuer = if trailing_slash {
        format!("{origin}/")
    } else {
        origin.clone()
    };
    let claimed = discovery_issuer.map_or_else(|| issuer.clone(), str::to_string);
    let discovery = json!({"issuer": claimed, "jwks_uri": format!("{origin}/.well-known/jwks")});
    let fetches = Arc::new(AtomicUsize::new(0));
    let (on_discovery, on_jwks) = (Arc::clone(&fetches), Arc::clone(&fetches));
    let app = axum::Router::new()
        .route(
            "/.well-known/openid-configuration",
            axum::routing::get(move || async move {
                on_discovery.fetch_add(1, Ordering::SeqCst);
                axum::Json(discovery)
            }),
        )
        .route(
            "/.well-known/jwks",
            axum::routing::get(move || async move {
                on_jwks.fetch_add(1, Ordering::SeqCst);
                axum::Json(jwks)
            }),
        );
    tokio::spawn(async move { axum::serve(listener, app).await });
    FakeIssuer {
        issuer,
        signing: EncodingKey::from_rsa_pem(pair.private_key_pkcs8_pem().as_bytes()).unwrap(),
        fetches,
    }
}

pub async fn fake_issuer() -> FakeIssuer {
    fake_issuer_with(None).await
}

#[must_use]
pub fn workload(issuer: &str) -> WorkloadIdentity {
    WorkloadIdentity {
        id: "wl_test".into(),
        organization_id: "org".into(),
        project_id: "capabilities".into(),
        name: "api".into(),
        issuer: issuer.into(),
        audience: "https://vercel.com/acme".into(),
        subject: "owner:acme:project:api:environment:*".into(),
        environment: Some("production".into()),
        config_slugs: vec!["*".into()],
        transit_keys: vec!["STATE".into()],
        created_by: None,
        created_at: String::new(),
    }
}
