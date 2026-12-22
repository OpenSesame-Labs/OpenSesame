//! ADR 0230 over HTTP: owners manage workloads; a workload reads and seals
//! with nothing but its platform token.

use super::*;
use crate::app_state::{test_demo_state, test_session_headers};
use crate::test_principals::{P04, P05};
use axum::{body::Body, http::Request, Router};
use opensesame_connection_broker::workload::issuer_stand_in::fake_issuer;
use opensesame_connection_broker::{BrokerConfig, ConnectionBroker};
use opensesame_domain::OrganizationRole;
use serde_json::Value;
use std::sync::Arc;
use tower::ServiceExt;

const SECRET: &str = "tenant-a-provider-key";

async fn state() -> AppState {
    let mut st = test_demo_state().await;
    st.connection_broker = Arc::new(
        ConnectionBroker::new(
            st.db.pool().clone(),
            BrokerConfig::in_memory(Some([42u8; 32]), "http://127.0.0.1:8787"),
        )
        .unwrap(),
    );
    for (subject, role) in [
        (P04, OrganizationRole::Admin),
        (P05, OrganizationRole::Member),
    ] {
        opensesame_connection_broker::config_access::set_role_ceiling(
            st.db.pool(),
            &st.connection_organization,
            &crate::session_claims::parse_principal(subject).unwrap(),
            Some(role),
            0,
            0,
        )
        .await
        .unwrap();
    }
    st
}

async fn send(
    app: &Router,
    authorization: Option<&axum::http::HeaderMap>,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value, Option<String>) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(headers) = authorization {
        builder = builder.header(
            "authorization",
            headers.get("authorization").unwrap().as_bytes(),
        );
    }
    let body = match body {
        Some(value) => {
            builder = builder.header("content-type", "application/json");
            Body::from(value.to_string())
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(builder.body(body).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let cache = response
        .headers()
        .get("cache-control")
        .map(|value| value.to_str().unwrap().to_string());
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, value, cache)
}

async fn seed_config(app: &Router, admin: &axum::http::HeaderMap) {
    let (status, config, _) = send(
        app,
        Some(admin),
        "POST",
        "/api/v1/projects/capabilities/configs",
        Some(json!({"slug": "tenant-a", "environment": "production"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let config_id = config["id"].as_str().unwrap();
    let (status, _, _) = send(
        app,
        Some(admin),
        "PUT",
        &format!("/api/v1/configs/{config_id}/secrets"),
        Some(json!({"secrets": {"PROVIDER_KEY": SECRET}})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

/// Only an administrator can grant a workload; returns the new workload's id.
async fn grant_workload(
    app: &Router,
    admin: &axum::http::HeaderMap,
    member: &axum::http::HeaderMap,
    issuer: &str,
) -> String {
    let grant = json!({"name": "api", "issuer": issuer, "audience": "https://vercel.com/acme",
        "subject": "owner:acme:project:api:environment:production",
        "environment": "production", "config_slugs": ["*"], "transit_keys": ["STATE"]});
    let (status, _, _) = send(
        app,
        Some(member),
        "POST",
        "/api/v1/projects/capabilities/workloads",
        Some(grant.clone()),
    )
    .await;
    assert!(
        status == StatusCode::NOT_FOUND || status == StatusCode::FORBIDDEN,
        "a member cannot grant: {status}"
    );
    let (status, _, _) = send(
        app,
        None,
        "POST",
        "/api/v1/projects/capabilities/workloads",
        Some(grant.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, workload, _) = send(
        app,
        Some(admin),
        "POST",
        "/api/v1/projects/capabilities/workloads",
        Some(grant),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{workload}");
    workload["id"].as_str().unwrap().to_string()
}

async fn assert_transit_is_bound_to_its_context(app: &Router, id: &str, token: &str) {
    let (status, sealed, _) = send(
        app,
        None,
        "POST",
        &format!("/api/v1/workloads/{id}/transit/STATE/seal"),
        Some(json!({"token": token, "plaintext": "ZGF0YS1rZXk=", "context": "stack=a stage=prod"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let ciphertext = sealed["ciphertext"].as_str().unwrap();
    let (status, opened, _) = send(
        app,
        None,
        "POST",
        &format!("/api/v1/workloads/{id}/transit/STATE/open"),
        Some(json!({"token": token, "ciphertext": ciphertext, "context": "stack=a stage=prod"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(opened["plaintext"], "ZGF0YS1rZXk=");
    let (status, _, _) = send(
        app,
        None,
        "POST",
        &format!("/api/v1/workloads/{id}/transit/STATE/open"),
        Some(json!({"token": token, "ciphertext": ciphertext, "context": "stack=b stage=prod"})),
    )
    .await;
    assert!(status.is_client_error());
}

async fn assert_only_the_project_lists_and_deletes(
    app: &Router,
    admin: &axum::http::HeaderMap,
    member: &axum::http::HeaderMap,
    id: &str,
) {
    let (status, _, _) = send(
        app,
        Some(member),
        "GET",
        "/api/v1/projects/capabilities/workloads",
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "no project access, no listing"
    );
    let (status, listed, _) = send(
        app,
        Some(admin),
        "GET",
        "/api/v1/projects/capabilities/workloads",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed["workloads"][0]["id"], id);
    assert!(!listed.to_string().contains(SECRET));
    let (status, _, _) = send(
        app,
        Some(admin),
        "DELETE",
        &format!("/api/v1/projects/other/workloads/{id}"),
        None,
    )
    .await;
    assert!(
        status.is_client_error(),
        "a workload is deleted through its own project"
    );
    let (status, _, _) = send(
        app,
        Some(admin),
        "DELETE",
        &format!("/api/v1/projects/capabilities/workloads/{id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn a_vercel_style_workload_reads_its_config_and_seals_with_its_token_alone() {
    let st = state().await;
    let org = st.connection_organization;
    let admin = test_session_headers(&st, P04, org, OrganizationRole::Admin);
    let member = test_session_headers(&st, P05, org, OrganizationRole::Member);
    let app = crate::routes::router(st.clone());
    let idp = fake_issuer().await;
    let now = opensesame_time::Utc::now().timestamp();

    seed_config(&app, &admin).await;
    let id = grant_workload(&app, &admin, &member, &idp.issuer).await;

    let token = idp.sign(&idp.claims(now));
    let read = format!("/api/v1/workloads/{id}/configs/tenant-a/values");
    let (status, values, cache) =
        send(&app, None, "POST", &read, Some(json!({"token": token}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(values["values"]["PROVIDER_KEY"], SECRET);
    assert_eq!(cache.as_deref(), Some("no-store"));

    let mut wrong = idp.claims(now);
    wrong["sub"] = json!("owner:acme:project:api:environment:preview");
    for (uri, token) in [
        (read.clone(), idp.sign(&wrong)),
        (read.clone(), "not-a-token".to_string()),
        (
            "/api/v1/workloads/wl_missing/configs/tenant-a/values".to_string(),
            token.clone(),
        ),
    ] {
        let (status, body, _) = send(&app, None, "POST", &uri, Some(json!({"token": token}))).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body, json!({"error": "workload_unauthorized"}));
    }
    let (status, _, _) = send(
        &app,
        None,
        "POST",
        &format!("/api/v1/workloads/{id}/configs/tenant-b/values"),
        Some(json!({"token": token})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    assert_transit_is_bound_to_its_context(&app, &id, &token).await;
    assert_only_the_project_lists_and_deletes(&app, &admin, &member, &id).await;
    let (status, _, _) = send(&app, None, "POST", &read, Some(json!({"token": token}))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
