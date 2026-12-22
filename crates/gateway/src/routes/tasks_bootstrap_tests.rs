//! Bootstrap scoping for frozen task authority.

use super::*;

#[path = "tasks_opening_tests.rs"]
mod opening_tests;

use axum::http::HeaderMap;
use opening_tests::{body, freeze_read, recover, start_read_task};
use opensesame_domain::{InvocationReceipt, OrganizationRole};
use std::{collections::HashMap, sync::Arc};

#[tokio::test]
async fn non_bootstrap_organization_cannot_freeze_an_unusable_intent() {
    let state = crate::app_state::test_demo_state().await;
    let bootstrap = state.bootstrap.lock().unwrap().clone().unwrap();
    let organization_id = OrganizationId::new();
    let subject = bootstrap.principal.to_string();
    let headers = crate::app_state::test_session_headers(
        &state,
        &subject,
        organization_id,
        opensesame_domain::OrganizationRole::Member,
    );
    let started = start_task(
        State(state.clone()),
        headers.clone(),
        Json(StartTaskBody {
            principal_id: subject,
            organization_id: organization_id.to_string(),
            capabilities: vec![CapabilityDto {
                action: "repository.read".into(),
                resource: "repo:acme/catalog".into(),
            }],
            ttl_seconds: 60,
        }),
    )
    .await
    .unwrap();
    let started = axum::body::to_bytes(started.into_body(), usize::MAX)
        .await
        .unwrap();
    let started: serde_json::Value = serde_json::from_slice(&started).unwrap();

    let response = freeze_intent(
        State(state.clone()),
        headers,
        Json(FreezeIntentBody {
            task_run_id: started["task_run_id"].as_str().unwrap().into(),
            expected_state_version: started["state_version"].as_u64().unwrap(),
            operation: "repository.read".into(),
            resource: "repo:acme/catalog".into(),
            audience: "https://api.example.com".into(),
            arguments: serde_json::json!({}),
            idempotency_key: "foreign-org".into(),
        }),
    )
    .await
    .unwrap_err();

    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(state.frozen_intents.lock().unwrap().is_empty());
}

#[tokio::test]
async fn operator_cannot_freeze_for_a_principal_the_grant_does_not_cover() {
    let state = crate::app_state::test_demo_state().await;
    let bootstrap = state.bootstrap.lock().unwrap().clone().unwrap();
    let principal = PrincipalId::new();
    let mut headers = axum::http::HeaderMap::new();
    headers.insert(
        "x-opensesame-operator",
        state.operator_token.parse().unwrap(),
    );
    let started = start_task(
        State(state.clone()),
        headers.clone(),
        Json(StartTaskBody {
            principal_id: principal.to_string(),
            organization_id: bootstrap.org.to_string(),
            capabilities: vec![CapabilityDto {
                action: "repository.read".into(),
                resource: "repo:acme/catalog".into(),
            }],
            ttl_seconds: 60,
        }),
    )
    .await
    .unwrap();
    let started = axum::body::to_bytes(started.into_body(), usize::MAX)
        .await
        .unwrap();
    let started: serde_json::Value = serde_json::from_slice(&started).unwrap();

    let response = freeze_intent(
        State(state.clone()),
        headers,
        Json(FreezeIntentBody {
            task_run_id: started["task_run_id"].as_str().unwrap().into(),
            expected_state_version: started["state_version"].as_u64().unwrap(),
            operation: "repository.read".into(),
            resource: "repo:acme/catalog".into(),
            audience: "https://api.github.com".into(),
            arguments: serde_json::json!({}),
            idempotency_key: "wrong-beneficiary".into(),
        }),
    )
    .await
    .unwrap_err();

    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(state.frozen_intents.lock().unwrap().is_empty());
}

/// The exact recovery request and its altered variants, by vector name.
fn recovery_requests(exact: Value) -> HashMap<&'static str, Value> {
    let mut other_intent = exact.clone();
    other_intent["intent"]["nonce"] = json!("lean-other-nonce");
    let other: FrozenIntentV2 = serde_json::from_value(other_intent["intent"].clone()).unwrap();
    other_intent["intent_digest"] = json!(other.compute_digest().unwrap());
    let mut other_digest = exact.clone();
    other_digest["intent_digest"] = other_intent["intent_digest"].clone();
    let mut extra_field = exact.clone();
    extra_field["intent"]["unexpected"] = json!("ignored-field");
    HashMap::from([
        ("exact", exact),
        ("other-digest", other_digest),
        ("extra-field", extra_field),
        ("other-intent", other_intent),
    ])
}

fn bootstrap_grant(state: &AppState) -> opensesame_domain::Grant {
    let bootstrap = state.bootstrap.lock().unwrap();
    bootstrap.as_ref().unwrap().grant.clone()
}

fn set_bootstrap_grant(state: &AppState, grant: opensesame_domain::Grant) {
    let mut bootstrap = state.bootstrap.lock().unwrap();
    bootstrap.as_mut().unwrap().grant = grant;
}

async fn replace_receipt(state: &AppState, stored: &InvocationReceipt) {
    sqlx::query("DELETE FROM receipts WHERE id = ?")
        .bind(stored.id.to_string())
        .execute(state.db.pool())
        .await
        .unwrap();
    state.db.insert_receipt(stored).await.unwrap();
}

fn recovery_outcome(status: StatusCode, returned: &Value, opening: &str) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "unauthorized",
        StatusCode::NOT_FOUND if *returned == json!({"error": "not_found"}) => "not-found",
        StatusCode::OK if *returned == json!({"opening": opening}) => "opening",
        _ => "other",
    }
}

/// INV-O2 gateway: every Lean case of `tasks_opening::recover`, for five
/// callers, four recovery bodies and five authority states.
#[tokio::test]
#[ignore = "run by verify:invocation-formal with OPENSESAME_INVOCATION_EFFECT_VECTORS"]
async fn lean_recovery_vectors_match_the_gateway() {
    let mut state = crate::app_state::test_demo_state().await;
    let boot = state.bootstrap.lock().unwrap().clone().unwrap();
    let subject = boot.principal.to_string();
    let broker = Arc::get_mut(&mut state.broker).unwrap();
    broker
        .policy
        .assurance
        .insert(subject.clone(), "mfa".into());
    let session = |principal: &str, org| {
        crate::app_state::test_session_headers(&state, principal, org, OrganizationRole::Member)
    };
    let owner = session(&subject, boot.org);
    let task = start_read_task(&state, &owner, &subject, boot.org).await;
    let frozen = freeze_read(&state, &owner, &task, "lean-recovery").await;
    let digest = frozen["intent_digest"].as_str().unwrap().to_owned();
    let invoke = InvokeTaskBody {
        intent_digest: digest.clone(),
    };
    let invoked = invoke_task(State(state.clone()), owner.clone(), Json(invoke));
    let invoked = body(invoked.await.unwrap()).await;
    let opening = invoked["intent_opening"]["opening"]
        .as_str()
        .unwrap()
        .to_owned();
    let receipt: InvocationReceipt = serde_json::from_value(invoked).unwrap();
    let requests = recovery_requests(json!({"intent": frozen["intent"], "intent_digest": digest}));
    let mut operator = HeaderMap::new();
    operator.insert(
        "x-opensesame-operator",
        state.operator_token.parse().unwrap(),
    );
    let stranger = session(&PrincipalId::new().to_string(), boot.org);
    let elsewhere = session(&subject, opensesame_domain::OrganizationId::new());
    let callers = HashMap::from([
        ("anonymous", HeaderMap::new()),
        ("owner", owner),
        ("operator", operator),
        ("other-principal", stranger),
        ("other-organization", elsewhere),
    ]);
    let path = std::env::var("OPENSESAME_INVOCATION_EFFECT_VECTORS").expect("Lean vector file");
    let mut cases = 0;
    for line in std::fs::read_to_string(path).unwrap().lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let ["o2-recover", caller, request, authority, expected] = fields[..] else {
            continue;
        };
        let headers = callers
            .get(caller)
            .unwrap_or_else(|| panic!("invalid caller vector: {line}"));
        let candidate = requests
            .get(request)
            .unwrap_or_else(|| panic!("invalid request vector: {line}"));
        let original = bootstrap_grant(&state);
        let mut signer = None;
        match authority {
            "intact" => {}
            "grant-revoked" if original.revoked_at.is_some() => {}
            "grant-changed" => {
                let mut changed = original.clone();
                changed.version += 1;
                set_bootstrap_grant(&state, changed);
            }
            "receipt-tampered" => {
                let mut tampered = receipt.clone();
                tampered.operation = "tampered".into();
                replace_receipt(&state, &tampered).await;
            }
            "signer-retired" => {
                let retired = opensesame_audit::ReceiptSigner::from_seed(&[42; 32]);
                let broker = Arc::get_mut(&mut state.broker).unwrap();
                signer = Some(std::mem::replace(&mut broker.signer, retired));
            }
            "grant-revoked" => {
                let now = opensesame_time::Utc::now();
                state.db.revoke_grant(&boot.grant.id, now).await.unwrap();
            }
            _ => panic!("invalid authority vector: {line}"),
        }
        let response = recover(&state, headers, candidate).await;
        let status = response.status();
        let returned = body(response).await;
        let actual = recovery_outcome(status, &returned, &opening);
        assert_eq!(actual, expected, "vector: {line}");
        assert!(
            actual == "opening" || !returned.to_string().contains(&opening),
            "vector: {line}"
        );
        // Restore every reversible change; revocation is replayed last.
        set_bootstrap_grant(&state, original);
        if authority == "receipt-tampered" {
            replace_receipt(&state, &receipt).await;
        }
        if let Some(signer) = signer {
            Arc::get_mut(&mut state.broker).unwrap().signer = signer;
        }
        cases += 1;
    }
    assert_eq!(cases, 100, "vector: recovery case count");
    println!("invocation-formal: {cases} gateway recovery vectors matched");
}
