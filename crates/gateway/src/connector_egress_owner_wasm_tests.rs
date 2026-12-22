//! Owner wasm egress preserves the upstream status and headers.

use super::{enabled::bridge_for_test, owner_tests::owner_egress};
use axum::{
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use opensesame_connector_host::wasm::{EgressRequest, HostEgress};
use serde_json::{json, Value};
use std::sync::Arc;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn owner_wasm_egress_preserves_upstream_status_and_headers() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            Router::new().route(
                "/created",
                get(|| async {
                    let mut response = (
                        StatusCode::CREATED,
                        [(header::CONTENT_TYPE, "application/json")],
                        Json(json!({"created": true})),
                    )
                        .into_response();
                    // Credential-shaped headers on a success response: the
                    // broker sink drops them and the guest boundary drops
                    // them again, whatever either layer misses.
                    let headers = response.headers_mut();
                    headers.insert(header::SET_COOKIE, "sid=upstream-secret".parse().unwrap());
                    headers.insert(
                        header::WWW_AUTHENTICATE,
                        "Bearer realm=api".parse().unwrap(),
                    );
                    headers.insert("proxy-authenticate", "Basic realm=proxy".parse().unwrap());
                    response
                }),
            ),
        )
        .await;
    });
    let url = format!("http://{address}/created");
    let owner = owner_egress(
        address,
        "/created",
        "owner-wasm-created",
        "repository.create",
    )
    .await;
    let bridge = bridge_for_test(Arc::clone(&owner.broker), "mock");
    let response = bridge
        .authorized_request(
            &owner.binding,
            "mock",
            EgressRequest {
                method: "GET".into(),
                url: url.clone(),
                headers: vec![],
                body: vec![],
            },
        )
        .unwrap();
    assert_eq!(response.status, 201);
    assert!(
        response
            .headers
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("content-type")),
        "guest sees upstream response headers"
    );
    for stripped in ["set-cookie", "www-authenticate", "proxy-authenticate"] {
        assert!(
            !response
                .headers
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case(stripped)),
            "{stripped} reached the guest"
        );
    }
    assert_eq!(
        serde_json::from_slice::<Value>(&response.body).unwrap(),
        json!({"created": true})
    );
    server.abort();
}
