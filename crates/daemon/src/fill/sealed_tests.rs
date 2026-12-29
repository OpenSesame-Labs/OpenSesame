//! The production source against a real sealed store: the same
//! `opensesame-sealed-store` calls `opensesame pass` makes, one Argon2 unlock
//! per request, nothing cached.
use super::source::{EntrySource, SealedSource, SourceError};
use super::*;
use opensesame_sealed_store::{init_store, init_store_key, Entry, StoreRoot};

const PASSPHRASE: &str = "fill fixture passphrase";

fn fixture(root: &std::path::Path, witness_root: &std::path::Path) {
    init_store(root, &[]).unwrap();
    let key = init_store_key(root, PASSPHRASE.as_bytes()).unwrap();
    let store = StoreRoot::open_with_test_witness_root(root, witness_root).unwrap();
    store
        .insert(
            "Web/example.com",
            &Entry {
                secret: "sealed-secret".into(),
                trailer: "login: alice\nurl: https://example.com/login\n".into(),
                otp: None,
            },
            &key,
        )
        .unwrap();
    store
        .insert(
            "Web/lookalike",
            &Entry {
                secret: "lookalike-secret".into(),
                trailer: "url: https://example.com.evil.test/\n".into(),
                otp: None,
            },
            &key,
        )
        .unwrap();
}

#[test]
fn the_sealed_store_answers_one_field_for_its_exact_origin() {
    let dir = tempfile::tempdir().unwrap();
    let store = dir.path().join("store");
    let witness = dir.path().join("witness");
    fixture(&store, &witness);
    let state = FillState::new(
        Box::new(SealedSource::at(store, witness, PASSPHRASE)),
        None,
        Arc::new(gate::Fixed(true)),
    );
    let origin = WebOrigin::parse_request("https://example.com").unwrap();
    let (names, truncated) = state.matches(&origin, None).unwrap();
    assert_eq!(
        (names, truncated),
        (vec!["Web/example.com".to_string()], false)
    );
    let filled = state
        .resolve("Web/example.com", &origin, Field::Password)
        .unwrap();
    assert_eq!(filled.value.as_str(), "sealed-secret");
    assert!(!filled.pepper);
    assert_eq!(
        state
            .resolve("Web/lookalike", &origin, Field::Password)
            .err(),
        Some(SourceError::Missing)
    );
}

#[test]
fn a_keyed_store_without_its_passphrase_is_locked() {
    let dir = tempfile::tempdir().unwrap();
    let store = dir.path().join("store");
    init_store(&store, &[]).unwrap();
    init_store_key(&store, PASSPHRASE.as_bytes()).unwrap();
    let wrong = SealedSource::at(store, dir.path().join("witness"), "not the passphrase");
    assert_eq!(wrong.open().err(), Some(SourceError::Locked));
}

#[test]
fn an_unkeyed_store_never_opens_a_zero_key_native_entry() {
    let dir = tempfile::tempdir().unwrap();
    let store = dir.path().join("store");
    init_store(&store, &[]).unwrap();
    let blob = opensesame_sealed_store::seal_osseal(
        b"injected-secret\nurl: https://example.com/\n",
        &opensesame_sealed_store::ItemDataKey([0; 32]),
        "Web/example.com",
        1,
    )
    .unwrap();
    std::fs::create_dir(store.join("Web")).unwrap();
    std::fs::write(store.join("Web/example.com.osseal"), blob).unwrap();
    let source = SealedSource::at(store.clone(), dir.path().join("witness"), "");
    let reader = source.open().unwrap();
    assert_eq!(
        reader.read("Web/example.com").err(),
        Some(SourceError::Locked)
    );
    assert!(!store.join(".opensesame-revisions.json").exists());
}

/// An account the vault wrote: sites and methods in the trailer's JSON, and no
/// password in the file when an algorithm computes it (ADR 0174).
fn account_entry(path: &str, secret: &str, method: &serde_json::Value) -> (String, Entry) {
    let meta = serde_json::json!({
        "kind": "account", "v": 2, "username": "alice",
        "uris": ["https://bank.example"],
        "values": { "methods": [method] },
    });
    (
        path.to_owned(),
        Entry {
            secret: secret.to_owned(),
            trailer: format!("{meta}\n"),
            otp: None,
        },
    )
}

#[test]
fn fill_produces_an_algorithmic_password_the_file_does_not_hold_and_stops_at_a_pepper_slot() {
    let vectors: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../spec/conformance/produce-vectors.json"
    ))
    .unwrap();
    let case = &vectors["derived"][0];
    let expected = case["password"].as_str().unwrap();
    let derived = serde_json::json!({
        "id": "m", "type": "password", "pepper": false, "secret": case["root"],
        "generator": { "id": "derived", "rules": case["rules"], "counter": case["counter"] },
        "changedAt": "2026-01-01T00:00:00.000Z"
    });
    let slotted = serde_json::json!({
        "id": "m", "type": "password", "pepper": true, "pepperAt": "-3", "secret": case["root"],
        "generator": { "id": "derived", "rules": case["rules"], "counter": case["counter"] },
        "changedAt": "2026-01-01T00:00:00.000Z"
    });
    let legacy = serde_json::json!({
        "id": "m", "type": "password", "pepper": true, "secret": "",
        "generator": { "id": "manual" }, "sealed": { "v": 1 }, "changedAt": "x"
    });
    let dir = tempfile::tempdir().unwrap();
    let store_path = dir.path().join("store");
    let witness = dir.path().join("witness");
    init_store(&store_path, &[]).unwrap();
    let key = init_store_key(&store_path, PASSPHRASE.as_bytes()).unwrap();
    let store = StoreRoot::open_with_test_witness_root(&store_path, &witness).unwrap();
    for (path, method) in [
        ("A/derived", &derived),
        ("A/slotted", &slotted),
        ("A/legacy", &legacy),
    ] {
        let (name, entry) = account_entry(path, "", method);
        assert!(
            !entry.trailer.contains(expected),
            "a file holds no generated password"
        );
        store.insert(&name, &entry, &key).unwrap();
    }
    let state = FillState::new(
        Box::new(SealedSource::at(store_path, witness, PASSPHRASE)),
        None,
        Arc::new(gate::Fixed(true)),
    );
    let origin = WebOrigin::parse_request("https://bank.example").unwrap();
    let whole = state
        .resolve("A/derived", &origin, Field::Password)
        .unwrap();
    assert_eq!((whole.value.as_str(), whole.pepper), (expected, false));
    let part = state
        .resolve("A/slotted", &origin, Field::Password)
        .unwrap();
    assert!(part.pepper);
    assert_eq!(part.value.as_str(), &expected[..expected.len() - 3]);
    assert_eq!(
        state.resolve("A/legacy", &origin, Field::Password).err(),
        Some(SourceError::Legacy)
    );
    let user = state
        .resolve("A/derived", &origin, Field::Username)
        .unwrap();
    assert_eq!(user.value.as_str(), "alice");
}

/// Run after building Pages and browser-extension-autofill. Requires full
/// Chromium and exclusive use of the extension's loopback daemon port.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires built Pages, unpacked extension and Playwright Chromium"]
async fn pages_extension_roundtrip() {
    use opensesame_sealed_store::{parse_manifest, seal_manifest};
    use std::process::{Command, Stdio};

    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let driver = |phase: &str| {
        let mut cmd = Command::new("node");
        cmd.current_dir(&root).args([
            "--import",
            "tsx",
            "apps/browser-extension-autofill/e2e/pages-roundtrip.mjs",
            phase,
        ]);
        cmd
    };
    // Keep the synthetic guest manifest in a pipe, out of logs and files.
    let output = driver("pages").stderr(Stdio::inherit()).output().unwrap();
    assert!(output.status.success());
    // Compare with what Pages showed, independently of native password
    // production. Pass only digests of the two generated test passwords.
    let (digests, manifest) = std::str::from_utf8(&output.stdout)
        .unwrap()
        .split_once('\n')
        .unwrap();
    let entries = parse_manifest(manifest).unwrap();
    assert_eq!(entries.len(), 7);
    let dir = tempfile::tempdir().unwrap();
    let store_path = dir.path().join("store");
    let witness = dir.path().join("witness");
    init_store(&store_path, &[]).unwrap();
    let key = init_store_key(&store_path, PASSPHRASE.as_bytes()).unwrap();
    let store = StoreRoot::open_with_test_witness_root(&store_path, &witness).unwrap();
    seal_manifest(&store, &key, &entries, false).unwrap();

    let state = FillState::new(
        Box::new(SealedSource::at(store_path, witness, PASSPHRASE)),
        None,
        Arc::new(gate::Fixed(true)),
    );
    let st = crate::tests::test_state("http://127.0.0.1:1");
    let app = routes(Arc::new(state), &st).with_state(st);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:18790")
        .await
        .unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await });
    let result = driver("extension")
        .env("E2E_GENERATED_DIGESTS", digests)
        .env("E2E_OPERATOR", crate::test_operator_token())
        .status()
        .unwrap();
    server.abort();
    assert!(result.success());
}
