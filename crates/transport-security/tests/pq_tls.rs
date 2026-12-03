//! PR 3 proof gate: a real handshake on the aws-lc-rs provider.
//!
//! The Wasm exclusion is `dependency_fence.rs`. This file does not relax it.
//! Pre-standard Kyber groups stay out of every config this crate builds.

mod common;

use std::sync::Arc;

use common::{connect, generations, localhost, private_root, profile_fn, router, serve, Hits};
use opensesame_domain::transport::{TlsVersion, TransportPolicy};
use opensesame_transport_security::testkit::DisposableCa;
use opensesame_transport_security::{
    client_config_with_offer, group_alg_id, is_draft_kyber_group, server_config, ClientProfile,
    KeyExchangeOffer, ServerNamePolicy, ServerProfile, ALG_X25519MLKEM768,
    GROUP_SECP256R1KYBER768DRAFT00, GROUP_SECP384R1MLKEM1024, GROUP_X25519,
    GROUP_X25519KYBER768DRAFT00, GROUP_X25519MLKEM768,
};
fn group_ids(provider: &rustls::crypto::CryptoProvider) -> Vec<u16> {
    provider
        .kx_groups
        .iter()
        .map(|group| u16::from(group.name()))
        .collect()
}

fn assert_no_rejected_groups(ids: &[u16]) {
    for id in ids {
        assert!(
            !is_draft_kyber_group(*id),
            "draft Kyber group {id:#06x} is offered"
        );
        assert_ne!(*id, GROUP_X25519KYBER768DRAFT00);
        assert_ne!(*id, GROUP_SECP256R1KYBER768DRAFT00);
        assert_ne!(*id, GROUP_SECP384R1MLKEM1024);
    }
}

fn client_profile(server_ca: &DisposableCa) -> ClientProfile {
    ClientProfile {
        server_trust: private_root("servers", server_ca),
        server_name: ServerNamePolicy::Dns("localhost".into()),
        identity: None,
        min_version: TlsVersion::Tls13,
    }
}

fn tls12_only_client(server_ca: &DisposableCa) -> Arc<rustls::ClientConfig> {
    let roots = private_root("servers", server_ca).roots();
    Arc::new(
        rustls::ClientConfig::builder_with_provider(opensesame_transport_security::provider())
            .with_protocol_versions(&[&rustls::version::TLS12])
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
}

#[test]
fn provider_prefers_x25519mlkem768_and_omits_draft_kyber() {
    let ids = group_ids(&opensesame_transport_security::provider());
    assert_eq!(
        ids,
        vec![GROUP_X25519MLKEM768, GROUP_X25519],
        "default offer"
    );
    assert_eq!(group_alg_id(ids[0]), Some(ALG_X25519MLKEM768));
    assert_no_rejected_groups(&ids);
    assert!(
        !ids.contains(&0x6399) && !ids.contains(&0x639A),
        "pre-standard Kyber code points are absent: {ids:?}"
    );
}

#[tokio::test]
async fn handshake_negotiates_x25519mlkem768_when_hybrid_is_offered() {
    let server_ca = DisposableCa::new("servers");
    let client_ca = DisposableCa::new("clients");
    let gens = generations(server_ca.issue_server("localhost").identity(), &client_ca);
    let served = serve(
        gens.clone(),
        |generation| {
            let identity = generation
                .identity
                .clone()
                .ok_or(opensesame_domain::transport::TransportError::IdentityMissing)?;
            Ok(ServerProfile::pq_authority(
                TransportPolicy::ServerTls,
                identity,
                common::LISTENER,
            ))
        },
        router(gens, Hits::default()),
    )
    .await;

    let config = Arc::new(
        client_config_with_offer(
            &client_profile(&server_ca),
            KeyExchangeOffer::HybridPreferred,
        )
        .unwrap(),
    );
    assert_eq!(
        group_ids(config.crypto_provider()),
        vec![GROUP_X25519MLKEM768, GROUP_X25519]
    );
    assert_no_rejected_groups(&group_ids(config.crypto_provider()));

    let mut stream = connect(config, served.addr, localhost()).await.unwrap();
    let (version, id, name) = {
        let connection = stream.get_ref().1;
        let group = connection
            .negotiated_key_exchange_group()
            .expect("tls 1.3 handshake selects a group");
        (
            connection.protocol_version(),
            u16::from(group.name()),
            group.name(),
        )
    };
    assert_eq!(version, Some(rustls::ProtocolVersion::TLSv1_3));
    assert_eq!(id, GROUP_X25519MLKEM768);
    assert_eq!(id, 0x11EC);
    assert_eq!(name, rustls::NamedGroup::X25519MLKEM768);
    assert_eq!(group_alg_id(id), Some(ALG_X25519MLKEM768));
    let (status, _) = common::request_on(&mut stream, "/health").await.unwrap();
    assert_eq!(status, 200);
}

#[tokio::test]
async fn hybrid_required_client_fails_against_classical_only_server() {
    let server_ca = DisposableCa::new("servers");
    let client_ca = DisposableCa::new("clients");
    let server_identity = server_ca.issue_server("localhost").identity();
    let gens = generations(server_identity, &client_ca);

    let classical = |generation: &opensesame_transport_security::Generation| {
        let mut profile = profile_fn(TransportPolicy::ServerTls)(generation)?;
        profile.key_exchange = KeyExchangeOffer::ClassicalOnly;
        let config = server_config(&profile)?;
        assert_eq!(group_ids(config.crypto_provider()), vec![GROUP_X25519]);
        assert_no_rejected_groups(&group_ids(config.crypto_provider()));
        Ok(profile)
    };
    let served = serve(gens.clone(), classical, router(gens, Hits::default())).await;

    let config = Arc::new(
        client_config_with_offer(
            &client_profile(&server_ca),
            KeyExchangeOffer::HybridRequired,
        )
        .unwrap(),
    );
    assert_eq!(
        group_ids(config.crypto_provider()),
        vec![GROUP_X25519MLKEM768]
    );
    let err = connect(config, served.addr, localhost()).await.unwrap_err();
    assert!(err.starts_with("tls:"), "{err}");
}

#[tokio::test]
async fn tls12_offer_fails_on_pq_authority_profile() {
    let server_ca = DisposableCa::new("servers");
    let client_ca = DisposableCa::new("clients");
    let leaf = server_ca.issue_server("localhost");
    let mut locked = ServerProfile::pq_authority(
        TransportPolicy::ServerTls,
        Arc::new(leaf.identity()),
        common::LISTENER,
    );
    locked.min_version = TlsVersion::Tls12;
    let refused = server_config(&locked).unwrap_err();
    assert!(
        refused.to_string().contains("TLS 1.2") || format!("{refused:?}").contains("TLS 1.2"),
        "{refused:?}"
    );

    let gens = generations(leaf.identity(), &client_ca);
    let served = serve(
        gens.clone(),
        |generation| {
            let identity = generation
                .identity
                .clone()
                .ok_or(opensesame_domain::transport::TransportError::IdentityMissing)?;
            let profile =
                ServerProfile::pq_authority(TransportPolicy::ServerTls, identity, common::LISTENER);
            let config = server_config(&profile)?;
            let ids = group_ids(config.crypto_provider());
            assert_eq!(ids.first().copied(), Some(GROUP_X25519MLKEM768));
            assert_no_rejected_groups(&ids);
            Ok(profile)
        },
        router(gens, Hits::default()),
    )
    .await;

    let err = connect(tls12_only_client(&server_ca), served.addr, localhost())
        .await
        .unwrap_err();
    assert!(err.starts_with("tls:"), "{err}");
}
