//! The frozen-intent opening discloses only to the task's invocation caller.

use super::*;

/// One settled frozen invocation and the opening its owner received.
struct Disclosed {
    state: AppState,
    headers: HeaderMap,
    stranger: HeaderMap,
    subject: String,
    organization: OrganizationId,
    task_id: String,
    recovery: Value,
    digest: String,
    receipt: InvocationReceipt,
    opening: String,
}

async fn disclosed() -> Disclosed {
    let mut state = crate::app_state::test_demo_state().await;
    let boot = state.bootstrap.lock().unwrap().clone().unwrap();
    let subject = boot.principal.to_string();
    Arc::get_mut(&mut state.broker)
        .unwrap()
        .policy
        .assurance
        .insert(subject.clone(), "mfa".into());
    let session = |principal: &str| {
        crate::app_state::test_session_headers(
            &state,
            principal,
            boot.org,
            OrganizationRole::Member,
        )
    };
    let headers = session(&subject);
    let stranger = session(&PrincipalId::new().to_string());
    let task = start_read_task(&state, &headers, &subject, boot.org).await;
    let frozen = freeze_read(&state, &headers, &task, "task-opening").await;
    let digest = frozen["intent_digest"].as_str().unwrap();
    let saved_intent: FrozenIntentV2 = serde_json::from_value(frozen["intent"].clone()).unwrap();
    assert_eq!(saved_intent.compute_digest().unwrap(), digest);
    let denied = invoke_task(
        State(state.clone()),
        stranger.clone(),
        Json(InvokeTaskBody {
            intent_digest: digest.into(),
        }),
    )
    .await
    .unwrap_err();
    assert_eq!(denied.status(), StatusCode::NOT_FOUND);
    assert!(body(denied).await.get("intent_opening").is_none());

    let response = invoke_task(
        State(state.clone()),
        headers.clone(),
        Json(InvokeTaskBody {
            intent_digest: digest.into(),
        }),
    )
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "no-store");
    let response = body(response).await;
    let receipt: InvocationReceipt = serde_json::from_value(response.clone()).unwrap();
    state.receipt_verifier.verify(&receipt).unwrap();
    let opening = response["intent_opening"]["opening"].as_str().unwrap();
    assert_eq!(
        receipt.id.to_string(),
        frozen["receipt_id"].as_str().unwrap()
    );
    let intent: FrozenIntentV2 =
        serde_json::from_value(response["intent_opening"]["intent"].clone()).unwrap();
    assert_eq!(intent.compute_digest().unwrap(), digest);
    assert!(receipt.verifies_intent_opening(opening, digest));
    assert!(!serde_json::to_string(&receipt).unwrap().contains(opening));
    Disclosed {
        task_id: task["task_run_id"].as_str().unwrap().into(),
        recovery: json!({"intent": frozen["intent"], "intent_digest": digest}),
        digest: digest.into(),
        opening: opening.into(),
        organization: boot.org,
        state,
        headers,
        stranger,
        subject,
        receipt,
    }
}

/// The owner, a new session of the owner and the operator recover the opening;
/// the receipt route never carries it.
async fn assert_authorized_callers_recover(disclosed: &Disclosed) {
    let Disclosed {
        state,
        headers,
        subject,
        recovery,
        opening,
        receipt,
        ..
    } = disclosed;
    let recovered = recover(state, headers, recovery).await;
    assert_eq!(recovered.status(), StatusCode::OK);
    assert_eq!(recovered.headers()["cache-control"], "no-store");
    assert_eq!(body(recovered).await, json!({"opening": opening}));
    let new_session = crate::app_state::test_session_headers(
        state,
        subject,
        disclosed.organization,
        OrganizationRole::Member,
    );
    let mut operator = HeaderMap::new();
    operator.insert(
        "x-opensesame-operator",
        state.operator_token.parse().unwrap(),
    );
    for authorized in [&new_session, &operator] {
        let recovered = recover(state, authorized, recovery).await;
        assert_eq!(recovered.status(), StatusCode::OK);
        assert_eq!(body(recovered).await, json!({"opening": opening}));
    }

    let fetched = crate::routes::receipts::get(
        State(state.clone()),
        headers.clone(),
        axum::extract::Path(receipt.id.to_string()),
    )
    .await;
    assert_eq!(fetched.status(), StatusCode::OK);
    let fetched = body(fetched).await;
    assert!(!fetched.to_string().contains(opening.as_str()));
    let fetched: InvocationReceipt = serde_json::from_value(fetched).unwrap();
    state.receipt_verifier.verify(&fetched).unwrap();
    assert!(fetched.verifies_intent_opening(opening, &disclosed.digest));
}

/// Every refusal has one body, which it returns.
async fn assert_other_callers_are_refused(disclosed: &Disclosed) -> Value {
    let Disclosed {
        state,
        headers,
        stranger,
        recovery,
        opening,
        ..
    } = disclosed;
    let mut changed = recovery.clone();
    changed["intent"]["nonce"] = json!("changed");
    let changed_intent: FrozenIntentV2 = serde_json::from_value(changed["intent"].clone()).unwrap();
    changed["intent_digest"] = json!(changed_intent.compute_digest().unwrap());
    let refused = recover(state, headers, &changed).await;
    assert_eq!(refused.status(), StatusCode::NOT_FOUND);
    let refusal_body = body(refused).await;
    let mut extra_field = recovery.clone();
    extra_field["intent"]["unexpected"] = json!("ignored-field");
    let refused = recover(state, headers, &extra_field).await;
    assert_eq!(refused.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(refused).await, refusal_body);
    let foreign = recover(state, stranger, recovery).await;
    assert_eq!(foreign.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(foreign).await, refusal_body);
    for candidate in [recovery, &changed] {
        let unauthenticated = recover(state, &HeaderMap::new(), candidate).await;
        assert_eq!(unauthenticated.status(), StatusCode::UNAUTHORIZED);
        assert!(!body(unauthenticated)
            .await
            .to_string()
            .contains(opening.as_str()));
    }
    refusal_body
}

/// A changed grant or a tampered receipt refuses recovery until it is restored.
async fn assert_changed_evidence_is_refused(disclosed: &Disclosed, refusal_body: &Value) {
    let Disclosed {
        state,
        headers,
        recovery,
        receipt,
        ..
    } = disclosed;
    let original_grant = state
        .bootstrap
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .grant
        .clone();
    state
        .bootstrap
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .grant
        .version += 1;
    let changed_authority = recover(state, headers, recovery).await;
    assert_eq!(changed_authority.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(changed_authority).await, *refusal_body);
    state.bootstrap.lock().unwrap().as_mut().unwrap().grant = original_grant;

    sqlx::query("DELETE FROM receipts WHERE id = ?")
        .bind(receipt.id.to_string())
        .execute(state.db.pool())
        .await
        .unwrap();
    let mut tampered = receipt.clone();
    tampered.operation = "tampered".into();
    state.db.insert_receipt(&tampered).await.unwrap();
    let refused = recover(state, headers, recovery).await;
    assert_eq!(refused.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(refused).await, *refusal_body);
    sqlx::query("DELETE FROM receipts WHERE id = ?")
        .bind(receipt.id.to_string())
        .execute(state.db.pool())
        .await
        .unwrap();
    state.db.insert_receipt(receipt).await.unwrap();
}

/// No event and no stored row carries the opening.
async fn assert_storage_hides(state: &AppState, opening: &str) {
    let events: Vec<String> = sqlx::query_scalar(
        "SELECT payload_json FROM outbox_events UNION ALL SELECT COALESCE(detail, '') FROM connection_events",
    )
    .fetch_all(state.db.pool())
    .await
    .unwrap();
    for event in events {
        assert!(!event.contains(opening));
    }
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT body_json FROM receipts UNION ALL SELECT body_json FROM intents UNION ALL SELECT body_json FROM invocations",
    )
    .fetch_all(state.db.pool())
    .await
    .unwrap();
    for row in rows {
        assert!(!row.contains(opening));
    }
}

#[tokio::test]
async fn frozen_invocation_discloses_opening_only_to_its_owner() {
    let mut disclosed = disclosed().await;

    // The original invocation response can be lost: the freeze response
    // already contains the receipt handle and all bytes needed to re-prove
    // the original frozen intent. Recovery returns only the opening.
    let logs = Arc::new(Mutex::new(Vec::new()));
    let log_buffer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_ansi(false)
        .without_time()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || Capture(log_buffer.clone()))
        .finish();
    let _guard = tracing::subscriber::set_default(subscriber);
    assert_authorized_callers_recover(&disclosed).await;
    let refusal_body = assert_other_callers_are_refused(&disclosed).await;
    assert_changed_evidence_is_refused(&disclosed, &refusal_body).await;
    assert_storage_hides(&disclosed.state, &disclosed.opening).await;
    let trace = String::from_utf8(logs.lock().unwrap().clone()).unwrap();
    assert_ne!(trace.len(), 0);
    assert!(!trace.contains(&disclosed.opening));
    assert!(!trace.contains(&disclosed.digest));

    Arc::get_mut(&mut disclosed.state.broker).unwrap().signer =
        opensesame_audit::ReceiptSigner::from_seed(&[42; 32]);
    let Disclosed {
        state,
        headers,
        task_id,
        recovery,
        digest,
        receipt,
        opening,
        ..
    } = &disclosed;
    let retired = recover(state, headers, recovery).await;
    assert_eq!(retired.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(retired).await, refusal_body);
    state.receipt_verifier.verify(receipt).unwrap();
    assert!(receipt.verifies_intent_opening(opening, digest));

    let list = list_tasks(State(state.clone()), headers.clone())
        .await
        .unwrap();
    assert!(!body(list).await.to_string().contains(opening.as_str()));
    let detail = get_task(
        State(state.clone()),
        headers.clone(),
        axum::extract::Path(task_id.clone()),
    )
    .await
    .unwrap();
    assert!(!body(detail).await.to_string().contains(opening.as_str()));

    let grant = state.bootstrap.lock().unwrap().as_ref().unwrap().grant.id;
    state
        .db
        .revoke_grant(&grant, opensesame_time::Utc::now())
        .await
        .unwrap();
    let revoked = recover(state, headers, recovery).await;
    assert_eq!(revoked.status(), StatusCode::NOT_FOUND);
    assert_eq!(body(revoked).await, refusal_body);
}
