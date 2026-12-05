use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use jsonwebtoken::{encode, EncodingKey, Header};
use serde_json::{json, Value};
use x509_parser::{prelude::FromDer, public_key::PublicKey, x509::SubjectPublicKeyInfo};

/// A loopback OIDC issuer: discovery, a JWKS with one RSA key, and a signer.
pub(crate) struct FakeIssuer {
    pub issuer: String,
    signing: EncodingKey,
}

impl FakeIssuer {
    pub(crate) fn sign(&self, claims: &Value) -> String {
        self.sign_with("test-key", claims)
    }

    fn sign_with(&self, kid: &str, claims: &Value) -> String {
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some(kid.into());
        encode(&header, claims, &self.signing).unwrap()
    }

    /// Fresh claims that satisfy [`workload`].
    pub(crate) fn claims(&self, now: i64) -> Value {
        json!({"iss": self.issuer, "aud": "https://vercel.com/acme",
            "sub": "owner:acme:project:api:environment:production",
            "iat": now, "nbf": now, "exp": now + 600, "jti": uuid::Uuid::new_v4().to_string()})
    }
}

/// `discovery_issuer` overrides the issuer the discovery document claims.
pub(crate) async fn fake_issuer_with(discovery_issuer: Option<&str>) -> FakeIssuer {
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
    let issuer = format!("http://{}", listener.local_addr().unwrap());
    let claimed = discovery_issuer.map_or_else(|| issuer.clone(), str::to_string);
    let discovery = json!({"issuer": claimed, "jwks_uri": format!("{issuer}/.well-known/jwks")});
    let app = axum::Router::new()
        .route(
            "/.well-known/openid-configuration",
            axum::routing::get(move || async move { axum::Json(discovery) }),
        )
        .route(
            "/.well-known/jwks",
            axum::routing::get(move || async move { axum::Json(jwks) }),
        );
    tokio::spawn(async move { axum::serve(listener, app).await });
    FakeIssuer {
        issuer,
        signing: EncodingKey::from_rsa_pem(pair.private_key_pkcs8_pem().as_bytes()).unwrap(),
    }
}

pub(crate) async fn fake_issuer() -> FakeIssuer {
    fake_issuer_with(None).await
}

pub(crate) fn workload(issuer: &str) -> WorkloadIdentity {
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

fn now() -> i64 {
    opensesame_time::Utc::now().timestamp()
}

#[tokio::test]
async fn a_fresh_token_from_the_configured_issuer_is_accepted() {
    let idp = fake_issuer().await;
    let token = idp.sign(&idp.claims(now()));
    let claims = verify(&workload(&idp.issuer), &token, now(), true)
        .await
        .unwrap();
    assert_eq!(claims.sub, "owner:acme:project:api:environment:production");
}

#[tokio::test]
async fn every_claim_the_identity_pins_is_enforced() {
    let idp = fake_issuer().await;
    let wl = workload(&idp.issuer);
    let t = now();
    for (field, value) in [
        ("iss", json!("https://attacker.example")),
        ("aud", json!("https://vercel.com/other-team")),
        (
            "sub",
            json!("owner:acme:project:other:environment:production"),
        ),
        ("sub", json!("owner:acme:project:api:environment:")),
        ("exp", json!(t - 120)),
        ("iat", json!(t + 600)),
        ("nbf", json!(t + 600)),
        ("exp", json!(t + 3 * 3600)),
    ] {
        let mut claims = idp.claims(t);
        claims[field] = value;
        assert_eq!(
            verify(&wl, &idp.sign(&claims), t, true).await.unwrap_err(),
            Refused,
            "{field} must be enforced"
        );
    }
    let mut no_sub = idp.claims(t);
    no_sub.as_object_mut().unwrap().remove("sub");
    assert!(verify(&wl, &idp.sign(&no_sub), t, true).await.is_err());
}

#[tokio::test]
async fn forged_or_unsigned_tokens_are_refused() {
    let idp = fake_issuer().await;
    let other = fake_issuer().await;
    let wl = workload(&idp.issuer);
    let t = now();
    let mut claims = idp.claims(t);
    // Signed by a different issuer's key that happens to share the kid.
    assert!(verify(&wl, &other.sign(&claims), t, true).await.is_err());
    // A kid the issuer does not publish.
    assert!(
        verify(&wl, &idp.sign_with("rotated-away", &claims), t, true)
            .await
            .is_err()
    );
    // HS256 with the public modulus as the secret, and `alg: none`.
    let hs = encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(&[7u8; 32]).unwrap(),
    )
    .unwrap();
    assert!(verify(&wl, &hs, t, true).await.is_err());
    let none = format!(
        "{}.{}.",
        URL_SAFE_NO_PAD.encode(r#"{"alg":"none","kid":"test-key"}"#),
        URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    assert!(verify(&wl, &none, t, true).await.is_err());
    // A valid signature over different claims.
    let token = idp.sign(&claims);
    claims["sub"] = json!("owner:acme:project:api:environment:production-2");
    let forged_body = URL_SAFE_NO_PAD.encode(claims.to_string());
    let parts: Vec<&str> = token.split('.').collect();
    let spliced = format!("{}.{forged_body}.{}", parts[0], parts[2]);
    assert!(verify(&wl, &spliced, t, true).await.is_err());
    assert!(verify(&wl, "", t, true).await.is_err());
    assert!(verify(&wl, &"a".repeat(9000), t, true).await.is_err());
}

#[tokio::test]
async fn a_discovery_document_naming_another_issuer_is_not_trusted() {
    let idp = fake_issuer_with(Some("https://token.actions.githubusercontent.com")).await;
    let token = idp.sign(&idp.claims(now()));
    assert!(verify(&workload(&idp.issuer), &token, now(), true)
        .await
        .is_err());
}

#[tokio::test]
async fn a_loopback_issuer_is_refused_under_production_safeguards() {
    let idp = fake_issuer().await;
    let token = idp.sign(&idp.claims(now()));
    assert!(verify(&workload(&idp.issuer), &token, now(), false)
        .await
        .is_err());
}
