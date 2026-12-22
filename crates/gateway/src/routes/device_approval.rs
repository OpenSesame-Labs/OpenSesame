//! Validation and atomic publication of an operator-approved device grant.
use super::{
    approved_organization, hash_eq, json, require_demo_bootstrap, require_operator,
    user_code_digest, AppState, ApprovedDevice, DeviceApproveRequest, IntoResponse, Json, Response,
    StatusCode, Utc, APPROVE_FAILURE_WINDOW_SECS, MAX_APPROVE_FAILURES,
};
use opensesame_domain::{OrganizationId, OrganizationRole, PrincipalId};
use sqlx::Row;

pub(super) fn membership_revision(
    req: &DeviceApproveRequest,
) -> Result<Option<crate::session_claims::MembershipRevision>, ()> {
    let local = req.organization_id.is_none() && req.organization_role.is_none();
    match (&req.membership_incarnation, &req.authority_revision, local) {
        (None, None, true) => Ok(None),
        (Some(incarnation), Some(revision), false)
            if [incarnation, revision].iter().all(|value| {
                uuid::Uuid::parse_str(value)
                    .is_ok_and(|id| !id.is_nil() && id.to_string() == value.as_str())
            }) =>
        {
            Ok(Some(crate::session_claims::MembershipRevision {
                incarnation: incarnation.clone(),
                revision: revision.clone(),
            }))
        }
        _ => Err(()),
    }
}

pub(super) async fn approve_native(
    st: &AppState,
    headers: &axum::http::HeaderMap,
    req: &DeviceApproveRequest,
    revision: Option<crate::session_claims::MembershipRevision>,
) -> Response {
    if let Err(resp) = require_operator(st, headers) {
        return resp;
    }
    match attempt(st, req, revision).await {
        Ok(response) => response,
        Err(error) => {
            tracing::warn!(%error, "device approval store unavailable");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        }
    }
}

async fn attempt(
    st: &AppState,
    req: &DeviceApproveRequest,
    revision: Option<crate::session_claims::MembershipRevision>,
) -> anyhow::Result<Response> {
    // The shared write transaction bounds guesses across replicas and makes
    // approval, membership fencing, and native role publication indivisible.
    let mut tx = st.db.pool().begin_with("BEGIN IMMEDIATE").await?;
    let now = Utc::now().timestamp_millis();
    sqlx::query("DELETE FROM host_device_approval_failures WHERE attempted_at <= ?")
        .bind(now - APPROVE_FAILURE_WINDOW_SECS * 1000)
        .execute(&mut *tx)
        .await?;
    let failures: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM host_device_approval_failures")
        .fetch_one(&mut *tx)
        .await?;
    if failures >= i64::from(MAX_APPROVE_FAILURES) {
        tx.commit().await?;
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "error":"too_many_attempts", "retry_after_seconds":APPROVE_FAILURE_WINDOW_SECS,
            })),
        )
            .into_response());
    }
    sqlx::query("DELETE FROM host_device_codes WHERE expires_at <= ?")
        .bind(now)
        .execute(&mut *tx)
        .await?;
    if let Some(device) = matching_device(st, &mut tx, &req.user_code).await? {
        let target = match approval_target(st, req) {
            Ok(target) => target,
            Err(response) => return Ok(response),
        };
        if !publish_approval(&mut tx, &device, &target, revision.as_ref()).await? {
            return Ok((
                StatusCode::CONFLICT,
                Json(json!({"error":"membership_withdrawn"})),
            )
                .into_response());
        }
        tx.commit().await?;
        return Ok((
            StatusCode::OK,
            Json(json!({
                "status":"approved","client_id":device.client_id,"scope":device.scope,
            })),
        )
            .into_response());
    }
    // A failed guess spends budget but does not cancel any pending grant.
    sqlx::query("INSERT INTO host_device_approval_failures(attempted_at) VALUES (?)")
        .bind(now)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((
        StatusCode::NOT_FOUND,
        Json(json!({"error":"unknown_user_code"})),
    )
        .into_response())
}

type WriteTransaction = sqlx::Transaction<'static, sqlx::Sqlite>;

/// The pending grant that a user code names.
struct PendingDevice {
    digest: String,
    client_id: String,
    scope: String,
}

/// Who the operator approves the device for.
struct ApprovalTarget {
    organization: OrganizationId,
    role: OrganizationRole,
    principal: PrincipalId,
}

async fn matching_device(
    st: &AppState,
    tx: &mut WriteTransaction,
    user_code: &str,
) -> anyhow::Result<Option<PendingDevice>> {
    let rows =
        sqlx::query("SELECT device_digest,user_code_hash,client_id,scope FROM host_device_codes")
            .fetch_all(&mut **tx)
            .await?;
    for row in rows {
        let digest: String = row.try_get("device_digest")?;
        let stored: String = row.try_get("user_code_hash")?;
        if hash_eq(
            &user_code_digest(&st.claim_pepper, &digest, user_code),
            &stored,
        ) {
            return Ok(Some(PendingDevice {
                digest,
                client_id: row.try_get("client_id")?,
                scope: row.try_get("scope")?,
            }));
        }
    }
    Ok(None)
}

fn approval_target(st: &AppState, req: &DeviceApproveRequest) -> Result<ApprovalTarget, Response> {
    let operator_default = if req.organization_id.is_none() && req.organization_role.is_none() {
        Some(require_demo_bootstrap(st)?.org)
    } else {
        None
    };
    let (organization, role) = approved_organization(
        req.organization_id.as_deref(),
        req.organization_role,
        operator_default,
    )
    .map_err(|error| (StatusCode::BAD_REQUEST, Json(json!({"error":error}))).into_response())?;
    let principal = req
        .principal
        .as_deref()
        .and_then(crate::session_claims::parse_principal)
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({"error":"principal_required"})),
            )
                .into_response()
        })?;
    Ok(ApprovalTarget {
        organization,
        role,
        principal,
    })
}

/// Writes the role, the current revision and the approval in the caller's
/// transaction. Returns `false`, having written nothing, when the membership
/// revision was withdrawn.
async fn publish_approval(
    tx: &mut WriteTransaction,
    device: &PendingDevice,
    target: &ApprovalTarget,
    revision: Option<&crate::session_claims::MembershipRevision>,
) -> anyhow::Result<bool> {
    let organization = target.organization.to_string();
    let principal = target.principal.to_string();
    if revision.is_some()
        && !crate::native_authority::revision_live(tx, &organization, &principal, revision).await?
    {
        return Ok(false);
    }
    opensesame_connection_broker::config_access::provision_native_role_in_transaction(
        tx,
        &target.organization,
        &target.principal,
        target.role,
    )
    .await?;
    if let Some(value) = revision {
        sqlx::query("INSERT INTO host_membership_current
            (organization_id,principal_id,membership_incarnation,authority_revision) VALUES (?,?,?,?)
            ON CONFLICT(organization_id,principal_id) DO UPDATE SET
              membership_incarnation=excluded.membership_incarnation,authority_revision=excluded.authority_revision")
            .bind(&organization).bind(&principal)
            .bind(&value.incarnation).bind(&value.revision).execute(&mut **tx).await?;
    }
    let approval = ApprovedDevice {
        principal: principal.clone(),
        organization_id: target.organization,
        organization_role: target.role,
        membership_revision: revision.cloned(),
    };
    sqlx::query("UPDATE host_device_codes SET approved_json=?,organization_id=?,principal_id=?,membership_incarnation=?,authority_revision=? WHERE device_digest=?")
        .bind(serde_json::to_string(&approval)?).bind(&organization).bind(&principal)
        .bind(revision.map(|value| value.incarnation.as_str()))
        .bind(revision.map(|value| value.revision.as_str()))
        .bind(&device.digest).execute(&mut **tx).await?;
    Ok(true)
}
