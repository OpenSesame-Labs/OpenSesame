//! Listing, garbage collection and replication read the same manifest set the
//! rotation does. A dot-named attachment (`Dev/.w2`) is legal; a walker that
//! hid it would let GC reclaim its chunks and keep it out of every replica.

use super::*;
use crate::store::{init_store, init_store_key};
use tempfile::TempDir;

fn store() -> (TempDir, StoreRoot, ItemDataKey) {
    let dir = TempDir::new().expect("tempdir");
    let root = init_store(dir.path(), &[]).expect("init");
    let key = init_store_key(dir.path(), b"correct horse").expect("key");
    (dir, root, key)
}

fn add(root: &StoreRoot, key: &ItemDataKey, name: &str, bytes: &[u8]) {
    let mut source = std::io::Cursor::new(bytes.to_vec());
    root.attach_add(
        name,
        &mut source,
        u64::try_from(bytes.len()).expect("fixture length fits u64"),
        AttachMeta {
            filename: "w2.pdf".into(),
            mime: None,
        },
        key,
        false,
    )
    .expect("attach_add");
}

fn get(root: &StoreRoot, key: &ItemDataKey, name: &str) -> Vec<u8> {
    let mut sink: Vec<u8> = Vec::new();
    root.attach_get(name, &mut sink, key).expect("attach_get");
    sink
}

/// Age every chunk in the pool past the GC grace window.
fn backdate_every_chunk(root: &StoreRoot) {
    let aged = SystemTime::now() - std::time::Duration::from_secs(GC_GRACE_SECONDS + 60);
    for (_, rel) in root.object_files().unwrap() {
        std::fs::File::options()
            .write(true)
            .open(root.path.join(rel))
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(aged))
            .unwrap();
    }
}

#[test]
fn gc_keeps_every_chunk_of_a_dot_named_attachment() {
    let (_dir, root, key) = store();
    add(&root, &key, "Dev/.w2", b"dot-named document");
    add(&root, &key, ".hidden/scan", b"dot-named directory");
    let chunks = root.object_files().unwrap().len();
    assert!(chunks >= 2, "each attachment wrote a chunk");
    backdate_every_chunk(&root);

    let outcome = root.attach_gc(&key).unwrap();
    assert_eq!(outcome.removed, 0, "referenced chunks are never orphans");
    assert_eq!(outcome.kept, chunks);
    assert_eq!(get(&root, &key, "Dev/.w2"), b"dot-named document".to_vec());
    assert_eq!(
        get(&root, &key, ".hidden/scan"),
        b"dot-named directory".to_vec()
    );
}

#[test]
fn listing_names_what_rotation_rotates() {
    let (_dir, root, key) = store();
    add(&root, &key, "Dev/.w2", b"one");
    add(&root, &key, "Taxes/w2", b"two");
    let listed: Vec<_> = root
        .attach_ls(None, &key)
        .unwrap()
        .into_iter()
        .map(|summary| summary.name)
        .collect();
    let rotated: Vec<_> = crate::rotation_walk::inventory(&root.path)
        .unwrap()
        .attachments
        .into_iter()
        .collect();
    assert_eq!(listed, ["Dev/.w2", "Taxes/w2"]);
    assert_eq!(listed, rotated);
}

#[test]
fn replication_carries_a_dot_named_attachment() {
    let (_dir, root, key) = store();
    add(&root, &key, "Dev/.w2", b"dot-named document");
    let units = root.attach_replication_units().unwrap();
    let manifest = attach_relative("Dev/.w2").unwrap();
    assert!(
        units
            .iter()
            .any(|(rel, abs)| Path::new(rel) == manifest && abs.is_file()),
        "the manifest must be replicated: {units:?}"
    );
    for (_, chunk) in root.object_files().unwrap() {
        assert!(
            units.iter().any(|(rel, _)| Path::new(rel) == chunk),
            "chunk {} must be replicated",
            chunk.display()
        );
    }
}

#[cfg(unix)]
#[test]
fn gc_deletes_nothing_when_the_inventory_cannot_be_taken() {
    let (dir, root, key) = store();
    add(&root, &key, "Dev/.w2", b"dot-named document");
    let orphan = object_relative(&"cd".repeat(32)).unwrap();
    confined_write(&root.path, &orphan, b"orphaned ciphertext").unwrap();
    backdate_every_chunk(&root);
    let before = root.object_files().unwrap().len();

    // A symlink could hide a manifest the walk cannot vouch for.
    let outside = TempDir::new().unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.path().join("Linked")).unwrap();

    assert!(root.attach_gc(&key).is_err());
    assert_eq!(root.object_files().unwrap().len(), before);
    assert!(root.path.join(&orphan).exists(), "not even the orphan goes");
}

#[test]
fn a_trailing_slash_name_is_refused_before_it_writes_a_stemless_file() {
    let (dir, root, key) = store();
    let mut source = std::io::Cursor::new(b"scan".to_vec());
    let refused = root.attach_add(
        "Scans/",
        &mut source,
        4,
        AttachMeta {
            filename: "scan.pdf".into(),
            mime: None,
        },
        &key,
        false,
    );
    assert!(refused.is_err());
    assert!(!dir.path().join("Scans/.osattach").exists());
}

#[test]
fn a_content_type_comes_from_the_extension_alone() {
    for (filename, expected) in [
        ("w2.pdf", "application/pdf"),
        ("a.png", "image/png"),
        ("a.jpg", "image/jpeg"),
        ("a.JPEG", "image/jpeg"),
        ("a.gif", "image/gif"),
        ("a.webp", "image/webp"),
        ("a.heic", "image/heic"),
        ("a.tif", "image/tiff"),
        ("a.tiff", "image/tiff"),
        ("a.txt", "text/plain"),
        ("a.csv", "text/csv"),
        ("a.json", "application/json"),
        ("a.zip", "application/zip"),
        ("a.exe", "application/octet-stream"),
        ("pdf", "application/octet-stream"),
    ] {
        assert_eq!(mime_for(filename), expected, "{filename}");
    }
}

#[test]
fn a_recorded_filename_is_cleaned_before_it_names_a_local_file() {
    for (recorded, expected) in [
        ("../../etc/passwd", Some("passwd")),
        ("C:\\temp\\w2.pdf", Some("w2.pdf")),
        (".bashrc", Some("bashrc")),
        ("w\u{7}2\0.pdf", Some("w2.pdf")),
        ("", None),
        ("...", None),
        ("scans/", None),
        // The dots only become the whole name once the control character goes.
        ("\u{7}.", None),
        ("\u{7}..", None),
    ] {
        assert_eq!(
            sanitize_filename(recorded).as_deref(),
            expected,
            "{recorded:?}"
        );
    }
}

#[test]
fn a_digest_or_id_of_the_wrong_length_or_alphabet_is_refused() {
    assert!(object_relative(&"ab".repeat(32)).is_ok());
    for digest in ["ab".repeat(31), "ab".repeat(33), "zz".repeat(32)] {
        assert!(object_relative(&digest).is_err(), "{digest}");
    }
    let mut id = [0u8; 16];
    hex_to_bytes("000102030405060708090a0b0c0d0eff", &mut id).unwrap();
    assert_eq!(id, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 255]);
    // `from_str_radix` takes a sign, so the alphabet check has to refuse it.
    for bad in ["ab".repeat(15), "ab".repeat(17), "+f".repeat(16)] {
        assert!(hex_to_bytes(&bad, &mut id).is_err(), "{bad}");
    }
}

#[test]
fn only_chunk_files_count_as_objects() {
    let (dir, root, _key) = store();
    assert_eq!(root.object_files().unwrap(), Vec::new());
    let digest = "ab".repeat(32);
    let shard = dir.path().join(OBJECTS_DIR).join("ab");
    std::fs::create_dir_all(shard.join(format!("{}.{CHUNK_EXT}", "cd".repeat(32)))).unwrap();
    for name in [
        format!("{digest}.{CHUNK_EXT}"),
        format!("{}.{CHUNK_EXT}", "ab".repeat(31)),
        format!("{}.{CHUNK_EXT}", "zz".repeat(32)),
        format!("{digest}.tmp"),
    ] {
        std::fs::write(shard.join(name), b"x").unwrap();
    }
    std::fs::write(dir.path().join(OBJECTS_DIR).join("stray"), b"x").unwrap();
    let expected = (digest.clone(), object_relative(&digest).unwrap());
    assert_eq!(root.object_files().unwrap(), [expected]);
}

#[test]
fn an_unreadable_object_pool_is_an_error_and_not_an_empty_one() {
    let (dir, root, _key) = store();
    let pool = dir.path().join(OBJECTS_DIR);
    std::fs::create_dir_all(pool.parent().unwrap()).unwrap();
    std::fs::write(&pool, b"a file where the pool belongs").unwrap();
    assert!(root.object_files().is_err());
}

/// Fails its first read with `kind`, then serves `rest`.
struct Hiccup {
    kind: Option<std::io::ErrorKind>,
    rest: std::io::Cursor<Vec<u8>>,
}

impl Read for Hiccup {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self.kind.take() {
            Some(kind) => Err(kind.into()),
            None => self.rest.read(buf),
        }
    }
}

#[test]
fn only_an_interrupted_read_is_tried_again() {
    let read = |kind| {
        let mut buf = [0u8; 4];
        let mut source = Hiccup {
            kind: Some(kind),
            rest: std::io::Cursor::new(b"scan".to_vec()),
        };
        read_exact_chunk(&mut source, &mut buf).map(|()| buf)
    };
    assert_eq!(read(std::io::ErrorKind::Interrupted).unwrap(), *b"scan");
    assert!(matches!(
        read(std::io::ErrorKind::PermissionDenied),
        Err(StoreError::Io(_))
    ));
}

#[test]
fn the_size_and_name_limits_admit_their_own_value() {
    let (_dir, root, key) = store();
    let attach = |filename: String, declared: u64| {
        let mut source = std::io::Cursor::new(b"scan".to_vec());
        let meta = AttachMeta {
            filename,
            mime: None,
        };
        root.attach_add("One/scan", &mut source, declared, meta, &key, true)
            .map_err(|error| error.to_string())
    };
    let over = attach("a".into(), MAX_ATTACHMENT_BYTES + 1).unwrap_err();
    assert!(over.contains("byte limit"), "{over}");
    // At the limit the size is accepted, and the short source is what fails.
    let short = attach("a".into(), MAX_ATTACHMENT_BYTES).unwrap_err();
    assert!(short.contains("source ended"), "{short}");
    attach("a".repeat(MAX_FILENAME_BYTES), 4).unwrap();
    let long = attach("a".repeat(MAX_FILENAME_BYTES + 1), 4).unwrap_err();
    assert!(long.contains("filename too long"), "{long}");
}

#[test]
fn a_manifest_records_when_it_was_made() {
    let (_dir, root, key) = store();
    let before = now_unix_ms();
    assert!(before > 1_700_000_000_000, "{before}");
    add(&root, &key, "One/scan", b"scan");
    let (manifest, name) = root.open_manifest("One/scan", &key).unwrap();
    assert_eq!(name, "One/scan");
    assert!((before..=now_unix_ms()).contains(&manifest.created_at_unix_ms));
    assert_eq!(saturating_millis(1_234), 1_234);
    assert_eq!(saturating_millis(u128::MAX), u64::MAX);
    assert!(chunk_count_for(1, 0).is_err());
    assert_eq!(chunk_count_for(9, 4).unwrap(), 3);
}

#[test]
fn gc_commits_only_when_it_removed_something() {
    let (dir, root, key) = store();
    let git = |args: &[&str]| {
        let output = std::process::Command::new(crate::git_exec::git_program_for_tests())
            .args(args)
            .current_dir(dir.path())
            .output()
            .unwrap();
        assert!(output.status.success(), "{args:?}");
        String::from_utf8(output.stdout).unwrap()
    };
    git(&["init"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);
    add(&root, &key, "One/scan", b"scan");
    let commits = || git(&["rev-list", "--count", "HEAD"]).trim().to_owned();
    let before = commits();

    // A chunk another attach may still be writing is neither taken nor committed.
    let orphan = object_relative(&"cd".repeat(32)).unwrap();
    confined_write(&root.path, &orphan, b"orphaned ciphertext").unwrap();
    let kept = root.attach_gc(&key).unwrap();
    assert_eq!((kept.removed, kept.kept, kept.skipped_recent), (0, 1, 1));
    assert_eq!(commits(), before);

    auto_commit(&root.path, "Orphan").unwrap();
    let with_orphan = commits();
    assert_ne!(with_orphan, before);
    backdate_every_chunk(&root);
    let swept = root.attach_gc(&key).unwrap();
    assert_eq!((swept.removed, swept.kept, swept.skipped_recent), (1, 1, 0));
    assert!(!root.path.join(&orphan).exists());
    assert_ne!(commits(), with_orphan);
}
