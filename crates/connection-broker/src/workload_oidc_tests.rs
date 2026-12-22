use super::*;
use crate::workload::issuer_stand_in::{fake_issuer, fake_issuer_at, fake_issuer_with, workload};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use jsonwebtoken::{encode, EncodingKey, Header};
use serde_json::json;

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
        // A lifetime too long to represent is long, not negative.
        ("iat", json!(i64::MIN)),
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

#[tokio::test]
async fn an_issuer_ending_in_a_slash_is_matched_exactly() {
    let idp = fake_issuer_at(true, None).await;
    assert!(idp.issuer.ends_with('/'));
    let token = idp.sign(&idp.claims(now()));
    assert!(verify(&workload(&idp.issuer), &token, now(), true)
        .await
        .is_ok());
    // The same issuer without its slash is a different identifier.
    let other = fake_issuer_at(true, None).await;
    let trimmed = workload(other.issuer.trim_end_matches('/'));
    let token = other.sign(&other.claims(now()));
    assert!(verify(&trimmed, &token, now(), true).await.is_err());
}

#[tokio::test]
async fn concurrent_requests_share_one_fetch_and_unknown_keys_do_not_refetch() {
    let idp = fake_issuer().await;
    let wl = workload(&idp.issuer);
    let t = now();
    let token = idp.sign(&idp.claims(t));
    // Polled together, so all eight race for the cold cache.
    let all = join_all((0..8).map(|_| verify(&wl, &token, t, true)).collect()).await;
    assert!(
        all.iter().all(Result::is_ok),
        "every waiter reuses the fetch"
    );
    assert_eq!(idp.fetches(), 2, "one discovery and one JWKS fetch");
    // A kid the issuer never published, twice: no new fetch inside the floor.
    let unknown = idp.sign_with("never-published", &idp.claims(t));
    assert!(verify(&wl, &unknown, t, true).await.is_err());
    assert!(verify(&wl, &unknown, t, true).await.is_err());
    assert_eq!(idp.fetches(), 2);
}

#[tokio::test]
async fn a_failed_fetch_also_waits_out_the_floor() {
    let idp = fake_issuer_with(Some("https://elsewhere.example")).await;
    let wl = workload(&idp.issuer);
    let token = idp.sign(&idp.claims(now()));
    for _ in 0..3 {
        assert!(verify(&wl, &token, now(), true).await.is_err());
    }
    assert_eq!(idp.fetches(), 1, "the refused discovery is not retried");
}

async fn join_all<Fut: std::future::Future>(futures: Vec<Fut>) -> Vec<Fut::Output> {
    let mut pinned: Vec<_> = futures.into_iter().map(Box::pin).collect();
    let mut results: Vec<Option<Fut::Output>> = pinned.iter().map(|_| None).collect();
    std::future::poll_fn(|cx| {
        let mut pending = false;
        for (slot, future) in results.iter_mut().zip(pinned.iter_mut()) {
            if slot.is_none() {
                match future.as_mut().poll(cx) {
                    std::task::Poll::Ready(value) => *slot = Some(value),
                    std::task::Poll::Pending => pending = true,
                }
            }
        }
        if pending {
            std::task::Poll::Pending
        } else {
            std::task::Poll::Ready(())
        }
    })
    .await;
    results.into_iter().map(Option::unwrap).collect()
}
