#!/usr/bin/env python3
"""Verify async-nats is the reviewed release plus the nkeys requirement fix."""
from __future__ import annotations

import hashlib
import sys
import tarfile
import tomllib
from pathlib import Path, PurePosixPath

ARCHIVE = Path("patches/vendor/async-nats-0.52.0.crate")
DIRECTORY = Path("patches/vendor/async-nats-0.52.0")
UPSTREAM_SHA256 = "015f0a7a3b0b29701b78c76a4d4a122624c97c71fa30363381664eb729d619c7"
PREFIX = "async-nats-0.52.0/"
ORIGINAL = b'[dependencies.nkeys]\nversion = "0.4"\n'
PATCHED = b'[dependencies.nkeys]\nversion = "0.6"\n'
NKEYS_SHA256 = "0b9437cfa5ef0a7d584c4d9df980aae9297fed0f41e33fe32ed22a2942f8c50c"
WORKSPACES = (Path("Cargo.toml"), Path("tests/fuzz/cargo/Cargo.toml"))
FORMATTED_METADATA = ".cargo_vcs_info.json"


def verify_bindings(root: Path, directory: Path) -> None:
    for manifest in WORKSPACES:
        manifest_path = root / manifest
        data = tomllib.loads(manifest_path.read_text())
        patch = data.get("patch", {}).get("crates-io", {}).get("async-nats")
        if not isinstance(patch, dict) or set(patch) != {"path"}:
            raise ValueError(f"{manifest}: async-nats must use only the reviewed path patch")
        if (manifest_path.parent / patch["path"]).resolve() != directory.resolve():
            raise ValueError(f"{manifest}: async-nats patch points outside the verified source")
        lockfile = manifest_path.with_name("Cargo.lock")
        packages = tomllib.loads(lockfile.read_text()).get("package", [])
        async_nats = [package for package in packages if package.get("name") == "async-nats"]
        if (
            len(async_nats) != 1
            or async_nats[0].get("version") != "0.52.0"
            or "source" in async_nats[0]
            or "checksum" in async_nats[0]
        ):
            raise ValueError(f"{lockfile}: async-nats identity is not the reviewed path package")
        if "nkeys" not in async_nats[0].get("dependencies", []):
            raise ValueError(f"{lockfile}: async-nats is missing its nkeys dependency")
        nkeys = [package for package in packages if package.get("name") == "nkeys"]
        if (
            len(nkeys) != 1
            or nkeys[0].get("version") != "0.6.0"
            or nkeys[0].get("checksum") != NKEYS_SHA256
        ):
            raise ValueError(f"{lockfile}: nkeys is not the reviewed dalek-5-based release")
        if nkeys[0].get("source") != "registry+https://github.com/rust-lang/crates.io-index":
            raise ValueError(f"{lockfile}: nkeys must come from crates.io")


def verify(root: Path) -> None:
    archive_path, directory = root / ARCHIVE, root / DIRECTORY
    if archive_path.is_symlink() or directory.is_symlink():
        raise ValueError("async-nats source and archive must not be symlinks")
    if hashlib.sha256(archive_path.read_bytes()).hexdigest() != UPSTREAM_SHA256:
        raise ValueError("async-nats archive does not match the published crate digest")
    expected: dict[str, bytes] = {}
    with tarfile.open(archive_path, "r:gz") as archive:
        for entry in archive:
            name = entry.name
            if not name.startswith(PREFIX) or not entry.isfile():
                raise ValueError("unexpected async-nats archive entry")
            path = PurePosixPath(name[len(PREFIX):])
            if path.is_absolute() or not path.parts or ".." in path.parts:
                raise ValueError("invalid async-nats archive path")
            relative = path.as_posix()
            if relative == "Cargo.lock":
                continue  # Cargo ignores dependency lockfiles; this one is stale.
            if relative in expected:
                raise ValueError("duplicate async-nats archive entry")
            stream = archive.extractfile(entry)
            if stream is None:
                raise ValueError("unreadable async-nats archive entry")
            content = stream.read()
            if relative == FORMATTED_METADATA:
                # Biome requires text files to end in one newline. The crate's
                # JSON metadata omits it; normalize only this packaging file.
                content = content.rstrip(b"\n") + b"\n"
            if relative == "Cargo.toml":
                if content.count(ORIGINAL) != 1:
                    raise ValueError("unexpected async-nats upstream dependency constraint")
                content = content.replace(ORIGINAL, PATCHED)
            expected[relative] = content
    if "Cargo.toml" not in expected:
        raise ValueError("missing async-nats upstream manifest")
    actual = {}
    for item in directory.rglob("*"):
        if item.is_symlink():
            raise ValueError("async-nats source contains a symlink")
        if item.is_file():
            actual[item.relative_to(directory).as_posix()] = item.read_bytes()
        elif not item.is_dir():
            raise ValueError("async-nats source contains a special file")
    if actual.keys() != expected.keys():
        raise ValueError("async-nats source file inventory differs from the published crate")
    changed = sorted(name for name in expected if actual[name] != expected[name])
    if changed:
        raise ValueError("async-nats source differs beyond the manifest fix: " + ", ".join(changed))
    verify_bindings(root, directory)


if __name__ == "__main__":
    try:
        verify(Path(__file__).resolve().parents[2])
    except (OSError, ValueError, tarfile.TarError) as error:
        print(f"vendored async-nats verification: FAIL: {error}", file=sys.stderr)
        raise SystemExit(1) from error
    print("vendored async-nats verification: published 0.52.0 plus reviewed nkeys constraint")
