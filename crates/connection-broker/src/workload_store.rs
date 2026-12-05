//! Durable rows for workload identities (ADR 0229). Metadata only: a row names
//! an issuer, an audience, a subject rule and what the workload may reach. It
//! holds no credential, so nothing here is sealed.

use opensesame_time::Utc;
use sqlx::{Row, SqlitePool};

use crate::error::{BrokerError, Result};
use crate::workload::WorkloadIdentity;

const COLUMNS: &str = "id, organization_id, project_id, name, issuer, audience, subject, \
     environment, config_slugs, transit_keys, created_by, created_at";

async fn ensure_schema(pool: &SqlitePool) -> Result<()> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS workload_identities (
            id TEXT PRIMARY KEY,
            organization_id TEXT NOT NULL,
            project_id TEXT NOT NULL,
            name TEXT NOT NULL,
            issuer TEXT NOT NULL,
            audience TEXT NOT NULL,
            subject TEXT NOT NULL,
            environment TEXT NULL,
            config_slugs TEXT NOT NULL,
            transit_keys TEXT NOT NULL,
            created_by TEXT NULL,
            created_at TEXT NOT NULL,
            UNIQUE (organization_id, project_id, name)
         )",
    )
    .execute(pool)
    .await?;
    Ok(())
}

fn from_row(row: &sqlx::sqlite::SqliteRow) -> Result<WorkloadIdentity> {
    let list = |column: &str| -> Result<Vec<String>> {
        let raw: String = row.get(column);
        serde_json::from_str(&raw).map_err(BrokerError::from)
    };
    Ok(WorkloadIdentity {
        id: row.get("id"),
        organization_id: row.get("organization_id"),
        project_id: row.get("project_id"),
        name: row.get("name"),
        issuer: row.get("issuer"),
        audience: row.get("audience"),
        subject: row.get("subject"),
        environment: row.get("environment"),
        config_slugs: list("config_slugs")?,
        transit_keys: list("transit_keys")?,
        created_by: row.get("created_by"),
        created_at: row.get("created_at"),
    })
}

pub(crate) async fn insert(pool: &SqlitePool, workload: &WorkloadIdentity) -> Result<()> {
    ensure_schema(pool).await?;
    let outcome = sqlx::query(
        "INSERT INTO workload_identities (id, organization_id, project_id, name, issuer, \
         audience, subject, environment, config_slugs, transit_keys, created_by, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&workload.id)
    .bind(&workload.organization_id)
    .bind(&workload.project_id)
    .bind(&workload.name)
    .bind(&workload.issuer)
    .bind(&workload.audience)
    .bind(&workload.subject)
    .bind(&workload.environment)
    .bind(serde_json::to_string(&workload.config_slugs)?)
    .bind(serde_json::to_string(&workload.transit_keys)?)
    .bind(&workload.created_by)
    .bind(&workload.created_at)
    .execute(pool)
    .await;
    match outcome {
        Ok(_) => Ok(()),
        Err(error) if error.to_string().contains("UNIQUE constraint failed") => Err(
            BrokerError::Invalid("a workload with this name already exists".into()),
        ),
        Err(error) => Err(error.into()),
    }
}

pub(crate) async fn list(
    pool: &SqlitePool,
    organization_id: &str,
    project_id: &str,
) -> Result<Vec<WorkloadIdentity>> {
    ensure_schema(pool).await?;
    // COLUMNS is constant; all data values are bound below.
    // ast-grep-ignore: sql-format-injection
    let rows = sqlx::query(&format!(
        "SELECT {COLUMNS} FROM workload_identities \
         WHERE organization_id = ? AND project_id = ? ORDER BY name",
    ))
    .bind(organization_id)
    .bind(project_id)
    .fetch_all(pool)
    .await?;
    rows.iter().map(from_row).collect()
}

/// Lookup by id alone. The exchange caller is not yet anyone: the row it
/// names supplies the tenant, and the token must then prove itself to it.
pub(crate) async fn get(pool: &SqlitePool, id: &str) -> Result<Option<WorkloadIdentity>> {
    ensure_schema(pool).await?;
    // COLUMNS is constant; all data values are bound below.
    // ast-grep-ignore: sql-format-injection
    let row = sqlx::query(&format!(
        "SELECT {COLUMNS} FROM workload_identities WHERE id = ?"
    ))
    .bind(id)
    .fetch_optional(pool)
    .await?;
    row.as_ref().map(from_row).transpose()
}

pub(crate) async fn delete(pool: &SqlitePool, organization_id: &str, id: &str) -> Result<bool> {
    ensure_schema(pool).await?;
    let done = sqlx::query("DELETE FROM workload_identities WHERE id = ? AND organization_id = ?")
        .bind(id)
        .bind(organization_id)
        .execute(pool)
        .await?;
    Ok(done.rows_affected() > 0)
}

pub(crate) fn now() -> String {
    Utc::now().to_rfc3339()
}
