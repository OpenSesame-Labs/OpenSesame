//! Workload identities (ADR 0229).
//!
//! Management (`/projects/{project_id}/workloads`, `/workloads/{id}`) is the
//! same authorization boundary as project configs: listing needs project
//! metadata, creating and deleting need manage. The exchange routes
//! (`/workloads/{id}/…`) carry no session at all — the body's `token` is the
//! workload's own platform OIDC token, verified against the row `{id}` names.
//! Every exchange failure before the grant check answers the same 401, so a
//! caller cannot probe which workloads exist or which check refused it.

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use opensesame_connection_broker::{
    config_access::ResourcePermission, CreateWorkload, WorkloadIdentity,
};
use serde::Deserialize;
use serde_json::json;

use super::connections::broker_error;
use super::secret_configs::access;
use crate::app_state::AppState;
use crate::middleware::auth::{resolve_caller, Caller};

/// Body ceiling for every workload route. Transit plaintext is at most 64 KiB
/// (base64 grows it by a third), plus the token.
pub const MAX_BODY: usize = 128 * 1024;

fn actor_of(who: &Caller) -> &str {
    match who {
        Caller::Operator => "operator",
        Caller::Session { subject, .. } => subject,
    }
}

/// `GET /api/v1/projects/{project_id}/workloads`
pub async fn list(
    State(st): State<AppState>,
    headers: axum::http::HeaderMap,
    Path(project_id): Path<String>,
) -> Response {
    let who = match resolve_caller(&st, &headers) {
        Ok(who) => who,
        Err(response) => return response,
    };
    let organization = match access::organization(&st, &who, &headers) {
        Ok(organization) => organization,
        Err(response) => return response,
    };
    if let Err(response) = access::project(
        &st,
        &who,
        &organization,
        &project_id,
        ResourcePermission::Metadata,
    )
    .await
    {
        return response;
    }
    match st
        .connection_broker
        .list_workloads(&organization.to_string(), &project_id)
        .await
    {
        Ok(workloads) => Json(json!({ "workloads": workloads })).into_response(),
        Err(error) => broker_error(&error),
    }
}

/// `POST /api/v1/projects/{project_id}/workloads`
pub async fn create(
    State(st): State<AppState>,
    headers: axum::http::HeaderMap,
    Path(project_id): Path<String>,
    Json(body): Json<CreateWorkload>,
) -> Response {
    let who = match resolve_caller(&st, &headers) {
        Ok(who) => who,
        Err(response) => return response,
    };
    let organization = match access::organization(&st, &who, &headers) {
        Ok(organization) => organization,
        Err(response) => return response,
    };
    if let Err(response) = access::project(
        &st,
        &who,
        &organization,
        &project_id,
        ResourcePermission::Manage,
    )
    .await
    {
        return response;
    }
    match st
        .connection_broker
        .create_workload(
            &organization.to_string(),
            &project_id,
            body,
            Some(actor_of(&who)),
        )
        .await
    {
        Ok(workload) => {
            tracing::info!(workload = %workload.id, project = %project_id, "workload identity created");
            (StatusCode::CREATED, Json(workload)).into_response()
        }
        Err(error) => broker_error(&error),
    }
}

/// `DELETE /api/v1/projects/{project_id}/workloads/{id}`
pub async fn remove(
    State(st): State<AppState>,
    headers: axum::http::HeaderMap,
    Path((project_id, id)): Path<(String, String)>,
) -> Response {
    let who = match resolve_caller(&st, &headers) {
        Ok(who) => who,
        Err(response) => return response,
    };
    let organization = match access::organization(&st, &who, &headers) {
        Ok(organization) => organization,
        Err(response) => return response,
    };
    if let Err(response) = access::project(
        &st,
        &who,
        &organization,
        &project_id,
        ResourcePermission::Manage,
    )
    .await
    {
        return response;
    }
    let tenant = organization.to_string();
    match st
        .connection_broker
        .list_workloads(&tenant, &project_id)
        .await
    {
        Ok(rows) if rows.iter().any(|row| row.id == id) => {}
        Ok(_) => return access::hidden(),
        Err(error) => return broker_error(&error),
    }
    match st.connection_broker.delete_workload(&tenant, &id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => broker_error(&error),
    }
}

/// The workload route table, merged into the Host router.
pub fn routes() -> axum::Router<AppState> {
    use axum::extract::DefaultBodyLimit;
    use axum::routing::{delete, get, post};
    axum::Router::new()
        .route(
            "/api/v1/projects/{project_id}/workloads",
            get(list)
                .post(create)
                .layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/v1/projects/{project_id}/workloads/{id}",
            delete(remove),
        )
        .route(
            "/api/v1/workloads/{id}/configs/{slug}/values",
            post(read_values).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/api/v1/workloads/{id}/transit/{key}/seal",
            post(seal).layer(DefaultBodyLimit::max(MAX_BODY)),
        )
        .route(
            "/api/v1/workloads/{id}/transit/{key}/open",
            post(open).layer(DefaultBodyLimit::max(MAX_BODY)),
        )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReadBody {
    token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SealBody {
    token: String,
    /// Base64 (standard alphabet) bytes to seal.
    plaintext: String,
    #[serde(default)]
    context: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OpenBody {
    token: String,
    ciphertext: String,
    #[serde(default)]
    context: String,
}

fn unauthorized() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "error": "workload_unauthorized" })),
    )
        .into_response()
}

fn no_store(response: impl IntoResponse) -> Response {
    let mut response = response.into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}

/// The row named by `id`, once `token` has proved itself to it.
async fn authenticate(st: &AppState, id: &str, token: &str) -> Result<WorkloadIdentity, Response> {
    let workload = match st.connection_broker.find_workload(id).await {
        Ok(Some(workload)) => workload,
        Ok(None) => return Err(unauthorized()),
        Err(error) => return Err(broker_error(&error)),
    };
    let now = opensesame_time::Utc::now().timestamp();
    match crate::workload_oidc::verify(
        &workload,
        token,
        now,
        !st.deployment.production_safeguards(),
    )
    .await
    {
        Ok(_) => Ok(workload),
        Err(_) => {
            tracing::warn!(workload = %workload.id, "workload token refused");
            Err(unauthorized())
        }
    }
}

/// `POST /api/v1/workloads/{id}/configs/{slug}/values`
pub async fn read_values(
    State(st): State<AppState>,
    Path((id, slug)): Path<(String, String)>,
    Json(body): Json<ReadBody>,
) -> Response {
    let workload = match authenticate(&st, &id, &body.token).await {
        Ok(workload) => workload,
        Err(response) => return response,
    };
    match st
        .connection_broker
        .workload_config_values(&workload, &slug)
        .await
    {
        Ok(values) => {
            // Names and count only: logs carry no secrets (ADR 0157).
            tracing::info!(workload = %workload.id, config = %slug, keys = values.len(), "workload read config values");
            no_store(Json(json!({ "values": values })))
        }
        Err(error) => broker_error(&error),
    }
}

/// `POST /api/v1/workloads/{id}/transit/{key}/seal`
pub async fn seal(
    State(st): State<AppState>,
    Path((id, key)): Path<(String, String)>,
    Json(body): Json<SealBody>,
) -> Response {
    let workload = match authenticate(&st, &id, &body.token).await {
        Ok(workload) => workload,
        Err(response) => return response,
    };
    let Ok(plaintext) = STANDARD.decode(body.plaintext.as_bytes()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_request", "hint": "plaintext must be base64" })),
        )
            .into_response();
    };
    match st
        .connection_broker
        .workload_seal(&workload, &key, &body.context, &plaintext)
    {
        Ok(ciphertext) => no_store(Json(json!({ "ciphertext": ciphertext }))),
        Err(error) => broker_error(&error),
    }
}

/// `POST /api/v1/workloads/{id}/transit/{key}/open`
pub async fn open(
    State(st): State<AppState>,
    Path((id, key)): Path<(String, String)>,
    Json(body): Json<OpenBody>,
) -> Response {
    let workload = match authenticate(&st, &id, &body.token).await {
        Ok(workload) => workload,
        Err(response) => return response,
    };
    match st
        .connection_broker
        .workload_open(&workload, &key, &body.context, &body.ciphertext)
    {
        Ok(plaintext) => no_store(Json(json!({ "plaintext": STANDARD.encode(plaintext) }))),
        Err(error) => broker_error(&error),
    }
}

#[cfg(test)]
#[path = "workloads_tests.rs"]
mod tests;
