//! ADR 0230: workload identities — grant validation, config read scope and
//! transit sealing. Token verification is tested in `workload_oidc_tests.rs`.

use super::*;
use crate::secret_config::CreateSecretConfig;
use crate::workload::VerifiedWorkload;
use crate::workload::{CreateWorkload, WorkloadIdentity};
use std::collections::BTreeMap;

const ORG: &str = "org_workload";
const OTHER_ORG: &str = "org_elsewhere";

fn grant(name: &str) -> CreateWorkload {
    CreateWorkload {
        name: name.into(),
        issuer: "https://oidc.vercel.com/acme".into(),
        audience: "https://vercel.com/acme".into(),
        subject: "owner:acme:project:api:environment:production".into(),
        environment: Some("production".into()),
        config_slugs: vec!["tenant-a".into()],
        transit_keys: vec!["STATE".into()],
    }
}

async fn config(broker: &ConnectionBroker, org: &str, slug: &str, env: &str, value: &str) {
    let view = broker
        .create_secret_config(
            org,
            CreateSecretConfig {
                project_id: "capabilities".into(),
                slug: slug.into(),
                display_name: None,
                environment: env.into(),
                parent_config_id: None,
            },
            Some("op"),
        )
        .await
        .expect("config");
    let values = BTreeMap::from([("API_KEY".to_string(), value.to_string())]);
    broker
        .put_config_secrets(org, &view.id, &values, Some("op"))
        .await
        .expect("values");
}

async fn workload(broker: &ConnectionBroker, create: CreateWorkload) -> WorkloadIdentity {
    broker
        .create_workload(ORG, "capabilities", create, Some("op"))
        .await
        .expect("workload")
}

async fn verified(broker: &ConnectionBroker, create: CreateWorkload) -> VerifiedWorkload {
    VerifiedWorkload::assume(workload(broker, create).await)
}

#[tokio::test]
async fn create_refuses_grants_that_would_widen_or_confuse_the_rule() {
    let (_db, broker) = broker().await;
    let mut cases: Vec<(&str, CreateWorkload)> = Vec::new();
    let mut c = grant("plain-http");
    c.issuer = "http://issuer.example".into();
    cases.push(("http issuer", c));
    let mut c = grant("query");
    c.issuer = "https://issuer.example/?x=1".into();
    cases.push(("issuer query", c));
    let mut c = grant("star");
    c.subject = "*".into();
    cases.push(("bare star", c));
    let mut c = grant("mid-star");
    c.subject = "repo:*:ref:refs/heads/main".into();
    cases.push(("inner star", c));
    // On an issuer everyone shares, none of these names whose workload it is.
    for subject in [
        "r*",
        "repo*",
        "repo:*",
        "repo:/*",
        "repo:acme*",
        "repo:acme/*:*",
    ] {
        let mut c = grant("broad");
        c.subject = subject.into();
        cases.push((subject, c));
    }
    let mut c = grant("no-env");
    c.environment = None;
    cases.push(("configs without environment", c));
    let mut c = grant("bad-env");
    c.environment = Some("prod".into());
    cases.push(("unknown environment", c));
    let mut c = grant("bad-key");
    c.transit_keys = vec!["has-dash".into()];
    cases.push(("transit key name", c));
    let mut c = grant("nothing");
    c.environment = None;
    c.config_slugs.clear();
    c.transit_keys.clear();
    cases.push(("empty grant", c));
    for (label, create) in cases {
        assert!(
            broker
                .create_workload(ORG, "capabilities", create, None)
                .await
                .is_err(),
            "{label} must be refused"
        );
    }
    workload(&broker, grant("ok")).await;
    assert!(
        broker
            .create_workload(ORG, "capabilities", grant("ok"), None)
            .await
            .is_err(),
        "duplicate name"
    );
}

#[tokio::test]
async fn subject_rule_is_exact_or_a_strict_prefix() {
    let (_db, broker) = broker().await;
    let mut c = grant("prefix");
    c.subject = "repo:acme/app:ref:refs/heads/*".into();
    let prefixed = workload(&broker, c).await;
    assert!(prefixed.subject_matches("repo:acme/app:ref:refs/heads/main"));
    assert!(!prefixed.subject_matches("repo:acme/app:ref:refs/heads/"));
    assert!(!prefixed.subject_matches("repo:acme/app:ref:refs/tags/v1"));
    let mut c = grant("owner-wide");
    c.subject = "repo:acme/*".into();
    let owner_wide = workload(&broker, c).await;
    assert!(owner_wide.subject_matches("repo:acme/app:ref:refs/heads/main"));
    assert!(!owner_wide.subject_matches("repo:acme-evil/app:ref:refs/heads/main"));
    // A row that could not have been created matches nothing.
    for subject in ["*", "repo:*", "repo:acme*"] {
        let mut row = owner_wide.clone();
        row.subject = subject.into();
        assert!(!row.subject_matches("repo:acme/app:ref:refs/heads/main"));
        assert!(!row.subject_matches(subject));
    }
    let exact = workload(&broker, grant("exact")).await;
    assert!(exact.subject_matches("owner:acme:project:api:environment:production"));
    assert!(!exact.subject_matches("owner:acme:project:api:environment:production2"));
}

#[tokio::test]
async fn config_read_is_limited_to_granted_slug_environment_and_tenant() {
    let (_db, broker) = broker().await;
    config(&broker, ORG, "tenant-a", "production", "a-prod").await;
    config(&broker, ORG, "tenant-b", "production", "b-prod").await;
    config(&broker, OTHER_ORG, "tenant-a", "production", "other-org").await;
    let wl = verified(&broker, grant("reader")).await;
    let values = broker
        .workload_config_values(&wl, "tenant-a")
        .await
        .expect("granted");
    assert_eq!(values.get("API_KEY").map(String::as_str), Some("a-prod"));
    for slug in ["tenant-b", "missing", "Bad Slug"] {
        assert!(matches!(
            broker.workload_config_values(&wl, slug).await,
            Err(BrokerError::ConfigNotFound)
        ));
    }

    let mut dev = grant("dev-reader");
    dev.environment = Some("development".into());
    dev.config_slugs = vec!["*".into()];
    let dev = verified(&broker, dev).await;
    assert!(
        broker
            .workload_config_values(&dev, "tenant-a")
            .await
            .is_err(),
        "a development grant never reads a production config"
    );

    let mut all = grant("all-reader");
    all.config_slugs = vec!["*".into()];
    let all = verified(&broker, all).await;
    let b = broker
        .workload_config_values(&all, "tenant-b")
        .await
        .expect("wildcard");
    assert_eq!(b.get("API_KEY").map(String::as_str), Some("b-prod"));
}

#[tokio::test]
async fn transit_round_trips_only_under_the_same_project_key_and_context() {
    let (_db, broker) = broker().await;
    let mut c = grant("sealer");
    c.transit_keys = vec!["STATE".into(), "OTHER".into()];
    let wl = verified(&broker, c).await;
    let sealed = broker
        .workload_seal(&wl, "STATE", "stack=x stage=prod", b"data key")
        .expect("seal");
    assert!(sealed.starts_with("oswt1:"));
    assert_eq!(
        broker
            .workload_open(&wl, "STATE", "stack=x stage=prod", &sealed)
            .expect("open"),
        b"data key"
    );
    assert!(broker
        .workload_open(&wl, "STATE", "stack=y stage=prod", &sealed)
        .is_err());
    assert!(broker
        .workload_open(&wl, "OTHER", "stack=x stage=prod", &sealed)
        .is_err());
    assert!(matches!(
        broker.workload_seal(&wl, "UNGRANTED", "", b"x"),
        Err(BrokerError::MaterializationDenied)
    ));
    let mut row = wl.identity().clone();
    row.project_id = "another".into();
    let moved = VerifiedWorkload::assume(row);
    assert!(broker
        .workload_open(&moved, "STATE", "stack=x stage=prod", &sealed)
        .is_err());
    let mut tampered = sealed.clone();
    tampered.push('A');
    assert!(broker
        .workload_open(&wl, "STATE", "stack=x stage=prod", &tampered)
        .is_err());
    assert!(broker
        .workload_open(&wl, "STATE", "", "not-a-ciphertext")
        .is_err());
}

#[tokio::test]
async fn workloads_are_listed_found_and_deleted_within_their_tenant() {
    let (_db, broker) = broker().await;
    let wl = workload(&broker, grant("listed")).await;
    assert_eq!(
        broker.list_workloads(ORG, "capabilities").await.unwrap(),
        vec![wl.clone()]
    );
    assert_eq!(
        broker
            .list_workloads(OTHER_ORG, "capabilities")
            .await
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        broker.find_workload(&wl.id).await.unwrap(),
        Some(wl.clone())
    );
    assert_eq!(
        broker.find_workload("cfg_not_a_workload").await.unwrap(),
        None
    );
    assert!(crate::workload::is_workload_id(&wl.id));
    for text in [
        "wl_",
        "wl_eyJhbGciOiJSUzI1NiJ9.e30.c2ln",
        "eyJhbGciOiJSUzI1NiJ9",
    ] {
        assert!(
            !crate::workload::is_workload_id(text),
            "{text} is not an id"
        );
    }
    assert!(matches!(
        broker.delete_workload(OTHER_ORG, &wl.id).await,
        Err(BrokerError::WorkloadNotFound)
    ));
    broker.delete_workload(ORG, &wl.id).await.expect("delete");
    assert_eq!(broker.find_workload(&wl.id).await.unwrap(), None);
}
