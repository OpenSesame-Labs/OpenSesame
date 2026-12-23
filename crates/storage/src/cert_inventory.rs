//! The issued-certificate inventory and the dashboard rollup computed over it.
//!
//! Split out of the single `impl Db` block in `lib.rs`, which had grown to
//! 215 methods across 5,292 lines. Rust spreads a type's inherent impl over
//! any number of modules in the same crate, so this is a pure move: no
//! signature, visibility or call site changes.

use super::{
    now_rfc3339, stored_managed_certificate, validate_metadata_document, CertificateFilter,
    DashboardRollup, Db, Row, StoredManagedCertificate, Utc,
};

impl Db {
    /// # Errors
    ///
    /// Returns an error when the lookup fails.
    pub async fn get_certificate(
        &self,
        organization_id: &str,
        certificate_id: &str,
    ) -> anyhow::Result<Option<StoredManagedCertificate>> {
        let row =
            sqlx::query("SELECT * FROM issued_certificates WHERE organization_id = ? AND id = ?")
                .bind(organization_id)
                .bind(certificate_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.as_ref().map(stored_managed_certificate))
    }

    /// Looks an inventory row up by its certificate fingerprint — the handle
    /// an EST re-enrollment presents ("the certificate being replaced").
    ///
    /// # Errors
    ///
    /// Returns an error when the lookup fails.
    pub async fn get_certificate_by_fingerprint(
        &self,
        organization_id: &str,
        fingerprint_sha256: &str,
    ) -> anyhow::Result<Option<StoredManagedCertificate>> {
        let row = sqlx::query(
            "SELECT * FROM issued_certificates WHERE organization_id = ? AND fingerprint_sha256 = ?",
        )
        .bind(organization_id)
        .bind(fingerprint_sha256)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.as_ref().map(stored_managed_certificate))
    }

    /// Inserts an inventory row directly — the EST enrollment path, which has
    /// no sealed delivery object (its response *is* the delivery) and no key
    /// in custody. Every other path goes through the issuance-request
    /// completion that files a sealed key beside the certificate.
    ///
    /// # Errors
    ///
    /// Returns an error when the insert fails.
    pub async fn insert_certificate_row(
        &self,
        certificate: &StoredManagedCertificate,
    ) -> anyhow::Result<()> {
        sqlx::query(
            "INSERT INTO issued_certificates (id, organization_id, authority_id, request_id, certificate_digest, serial_number, common_name, san_json, not_before, expires_at, status, application_id, profile_id, source, enrollment_method, metadata_json, key_algorithm, signature_algorithm, fingerprint_sha256, chain_pem, renewed_from_id, renewed_by_id, auto_renew_enabled, renew_before_seconds, revocation_reason, revoked_at, version, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&certificate.id)
        .bind(&certificate.organization_id)
        .bind(&certificate.authority_id)
        .bind(&certificate.request_id)
        .bind(&certificate.certificate_digest)
        .bind(&certificate.serial_number)
        .bind(&certificate.common_name)
        .bind(&certificate.san_json)
        .bind(&certificate.not_before)
        .bind(&certificate.expires_at)
        .bind(&certificate.status)
        .bind(&certificate.application_id)
        .bind(&certificate.profile_id)
        .bind(&certificate.source)
        .bind(&certificate.enrollment_method)
        .bind(&certificate.metadata_json)
        .bind(&certificate.key_algorithm)
        .bind(&certificate.signature_algorithm)
        .bind(&certificate.fingerprint_sha256)
        .bind(&certificate.chain_pem)
        .bind(&certificate.renewed_from_id)
        .bind(&certificate.renewed_by_id)
        .bind(i64::from(certificate.auto_renew_enabled))
        .bind(certificate.renew_before_seconds)
        .bind(certificate.revocation_reason)
        .bind(&certificate.revoked_at)
        .bind(certificate.version)
        .bind(&certificate.created_at)
        .bind(&certificate.updated_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Inventory search. Every predicate is a bound parameter; no caller value
    /// is ever interpolated into the SQL text.
    ///
    /// # Errors
    ///
    /// Returns an error when the query fails.
    pub async fn list_certificates(
        &self,
        organization_id: &str,
        filter: &CertificateFilter,
    ) -> anyhow::Result<Vec<StoredManagedCertificate>> {
        let query = filter.to_query();
        let mut statement = sqlx::query(&query.sql).bind(organization_id);
        for value in &query.text_binds {
            statement = statement.bind(value);
        }
        if let Some(limit) = query.limit {
            statement = statement.bind(limit);
        }
        let rows = statement.fetch_all(&self.pool).await?;
        Ok(rows.iter().map(stored_managed_certificate).collect())
    }

    /// # Errors
    ///
    /// Returns an error when the deletion fails.
    pub async fn delete_certificate(
        &self,
        organization_id: &str,
        certificate_id: &str,
    ) -> anyhow::Result<bool> {
        let result =
            sqlx::query("DELETE FROM issued_certificates WHERE organization_id = ? AND id = ?")
                .bind(organization_id)
                .bind(certificate_id)
                .execute(&self.pool)
                .await?;
        Ok(result.rows_affected() == 1)
    }

    /// Replace a certificate's non-secret metadata document.
    ///
    /// # Errors
    ///
    /// Returns an error when the document is not a JSON object or the update
    /// fails.
    pub async fn set_certificate_metadata(
        &self,
        organization_id: &str,
        certificate_id: &str,
        metadata_json: &str,
    ) -> anyhow::Result<bool> {
        validate_metadata_document(metadata_json)?;
        let result = sqlx::query(
            "UPDATE issued_certificates SET metadata_json = ?, version = version + 1, updated_at = ? \
             WHERE organization_id = ? AND id = ?",
        )
        .bind(metadata_json)
        .bind(now_rfc3339())
        .bind(organization_id)
        .bind(certificate_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() == 1)
    }

    /// # Errors
    ///
    /// Returns an error when the lookup fails.
    pub async fn get_certificate_metadata(
        &self,
        organization_id: &str,
        certificate_id: &str,
    ) -> anyhow::Result<Option<String>> {
        let row = sqlx::query(
            "SELECT metadata_json FROM issued_certificates WHERE organization_id = ? AND id = ?",
        )
        .bind(organization_id)
        .bind(certificate_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|row| row.get::<String, _>("metadata_json")))
    }

    /// Certificates expiring at or before `cutoff`, mirroring the 0013 helper.
    ///
    /// # Errors
    ///
    /// Returns an error when the query fails.
    pub async fn list_certificates_expiring_before(
        &self,
        organization_id: &str,
        cutoff: &str,
    ) -> anyhow::Result<Vec<StoredManagedCertificate>> {
        let rows = sqlx::query(
            "SELECT * FROM issued_certificates WHERE organization_id = ? AND status = 'active' AND julianday(expires_at) <= julianday(?) ORDER BY expires_at, id",
        )
        .bind(organization_id)
        .bind(cutoff)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.iter().map(stored_managed_certificate).collect())
    }

    /// Non-secret counts backing the Certificates dashboard.
    ///
    /// # Errors
    ///
    /// Returns an error when any rollup query fails.
    pub async fn dashboard_rollup(&self, organization_id: &str) -> anyhow::Result<DashboardRollup> {
        let mut rollup = DashboardRollup {
            total: sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM issued_certificates WHERE organization_id = ?",
            )
            .bind(organization_id)
            .fetch_one(&self.pool)
            .await?,
            ..DashboardRollup::default()
        };
        rollup.by_status = self
            .count_certificates_by(organization_id, "status")
            .await?;
        rollup.by_key_algorithm = self
            .count_certificates_by(organization_id, "key_algorithm")
            .await?;
        rollup.by_issuing_ca = self
            .count_certificates_by(organization_id, "authority_id")
            .await?;
        rollup.by_enrollment_method = self
            .count_certificates_by(organization_id, "enrollment_method")
            .await?;
        let now = Utc::now();
        rollup.expiring_within_7_days = self.count_expiring_within(organization_id, now, 7).await?;
        rollup.expiring_within_30_days =
            self.count_expiring_within(organization_id, now, 30).await?;
        rollup.expiring_within_90_days =
            self.count_expiring_within(organization_id, now, 90).await?;
        Ok(rollup)
    }

    /// Group certificate counts by one of a fixed, non-caller-supplied set of
    /// columns. `column` is matched against a literal allowlist so the grouping
    /// expression is never assembled from caller input.
    async fn count_certificates_by(
        &self,
        organization_id: &str,
        column: &str,
    ) -> anyhow::Result<std::collections::BTreeMap<String, i64>> {
        let sql = match column {
            "status" => {
                "SELECT status AS bucket, COUNT(*) AS total FROM issued_certificates WHERE organization_id = ? GROUP BY status"
            }
            "key_algorithm" => {
                "SELECT key_algorithm AS bucket, COUNT(*) AS total FROM issued_certificates WHERE organization_id = ? GROUP BY key_algorithm"
            }
            "authority_id" => {
                "SELECT authority_id AS bucket, COUNT(*) AS total FROM issued_certificates WHERE organization_id = ? GROUP BY authority_id"
            }
            "enrollment_method" => {
                "SELECT enrollment_method AS bucket, COUNT(*) AS total FROM issued_certificates WHERE organization_id = ? GROUP BY enrollment_method"
            }
            _ => anyhow::bail!("unsupported dashboard grouping"),
        };
        let rows = sqlx::query(sql)
            .bind(organization_id)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|row| {
                (
                    row.get::<Option<String>, _>("bucket")
                        .unwrap_or_else(|| "unknown".to_string()),
                    row.get::<i64, _>("total"),
                )
            })
            .collect())
    }

    async fn count_expiring_within(
        &self,
        organization_id: &str,
        now: opensesame_time::DateTime<Utc>,
        days: i64,
    ) -> anyhow::Result<i64> {
        let cutoff = (now + opensesame_time::Duration::days(days)).to_rfc3339();
        Ok(sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM issued_certificates WHERE organization_id = ? AND status = 'active' AND julianday(expires_at) <= julianday(?)",
        )
        .bind(organization_id)
        .bind(cutoff)
        .fetch_one(&self.pool)
        .await?)
    }
}

#[cfg(test)]
mod tests {
    use crate::{
        certificate_issuance_state_is_terminal, certificate_time_is_expired, db_u64,
        split_statements, validate_metadata_document, validate_san_json, validate_sealed_material,
        SealedCertificateMaterial,
    };
    use serde_json::json;

    // Limits are spelled out so a changed constant is noticed.
    #[test]
    fn names_on_a_certificate_stop_at_their_limits() {
        let accepted = |dns: Vec<String>, ips: Vec<String>| {
            validate_san_json(&json!({"dns_names": dns, "ip_addrs": ips}).to_string()).is_ok()
        };
        let many = |count| vec!["a".to_string(); count];
        assert!(accepted(many(100), many(16)));
        assert!(!accepted(many(101), many(0)));
        assert!(!accepted(many(0), many(17)));
        assert!(accepted(vec!["a".repeat(253)], vec![]));
        assert!(!accepted(vec!["a".repeat(254)], vec![]));
        assert!(!accepted(vec![], vec!["a".repeat(254)]));
        assert!(!accepted(vec![String::new()], vec![]));
        assert!(!accepted(vec![], vec![String::new()]));
    }

    #[test]
    fn certificate_metadata_stops_at_its_limits() {
        let accepted = |document: String| validate_metadata_document(&document).is_ok();
        let padded = |size: usize| format!("{{}}{}", " ".repeat(size - 2));
        assert!(accepted(padded(16_384)));
        assert!(!accepted(padded(16_385)));
        let keys = |count: usize| {
            let fields = (0..count).map(|index| (index.to_string(), json!(1)));
            serde_json::Value::Object(fields.collect()).to_string()
        };
        assert!(accepted(keys(64)));
        assert!(!accepted(keys(65)));
        for size in [1, 256] {
            assert!(accepted(
                json!({"a".repeat(size): "b".repeat(size)}).to_string()
            ));
        }
        assert!(!accepted(json!({"a".repeat(257): "b"}).to_string()));
        assert!(!accepted(json!({"a": "b".repeat(257)}).to_string()));
        assert!(!accepted(json!({"": "b"}).to_string()));
    }

    #[test]
    fn sealed_material_is_refused_when_any_part_is_missing() {
        let whole = SealedCertificateMaterial {
            key_id: "key".into(),
            ciphertext: vec![1],
            nonce: vec![2],
            aad_digest: "digest".into(),
        };
        assert!(validate_sealed_material(&whole).is_ok());
        for drop_part in [
            (|part| part.key_id.clear()) as fn(&mut SealedCertificateMaterial),
            |part| part.ciphertext.clear(),
            |part| part.nonce.clear(),
            |part| part.aad_digest.clear(),
        ] {
            let mut partial = whole.clone();
            drop_part(&mut partial);
            assert!(validate_sealed_material(&partial).is_err());
        }
    }

    #[test]
    fn a_delivery_expires_at_its_time_and_ends_in_four_states() {
        let expired = |at| certificate_time_is_expired(at, "2026-01-01T00:00:00Z").unwrap();
        assert!(expired("2025-12-31T23:59:59Z"));
        assert!(expired("2026-01-01T01:00:00+01:00"));
        assert!(!expired("2026-01-01T00:00:01Z"));
        for state in ["completed", "failed", "expired", "revoked"] {
            assert!(certificate_issuance_state_is_terminal(state));
        }
        assert!(!certificate_issuance_state_is_terminal("pending"));
    }

    #[test]
    fn a_migration_splits_into_statements_and_keeps_a_trigger_whole() {
        assert_eq!(
            split_statements("A; -- note; here\n;B;\nCREATE TRIGGER t BEGIN C; D; END; E"),
            ["A", "B", "CREATE TRIGGER t BEGIN C; D; END", "E"]
        );
        assert_eq!(db_u64(7, "count").unwrap(), 7);
        assert!(db_u64(-1, "count").is_err());
    }
}
