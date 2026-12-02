#!/usr/bin/env python3
"""Verify crypto_box is the reviewed release plus the curve25519-dalek fix."""
from __future__ import annotations

import hashlib
import sys
import tarfile
import tomllib
from pathlib import Path, PurePosixPath

ARCHIVE = Path("patches/vendor/crypto_box-0.9.1.crate")
DIRECTORY = Path("patches/vendor/crypto_box-0.9.1")
UPSTREAM_SHA256 = "16182b4f39a82ec8a6851155cc4c0cda3065bb1db33651726a29e1951de0f009"
PREFIX = "crypto_box-0.9.1/"
ORIGINAL = b'[dependencies.curve25519-dalek]\nversion = "4"\n'
PATCHED = b'[dependencies.curve25519-dalek]\nversion = "5.1"\n'
WORKSPACES = (Path("Cargo.toml"), Path("tests/fuzz/cargo/Cargo.toml"))
FORMATTED_METADATA = ".cargo_vcs_info.json"
# RUSTSEC-2026-0620: every locked curve25519-dalek must be at least this.
DALKE_FIXED = (5, 1, 0)


def stable_version(value: str) -> tuple[int, int, int]:
    core, separator, _ = value.partition("-")
    if separator:
        raise ValueError(f"pre-release curve25519-dalek {value} is not the reviewed resolution")
    parts = core.split(".")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        raise ValueError(f"unparseable curve25519-dalek version {value}")
    return (int(parts[0]), int(parts[1]), int(parts[2]))


def verify_bindings(root: Path, directory: Path) -> None:
    for manifest in WORKSPACES:
        manifest_path = root / manifest
        data = tomllib.loads(manifest_path.read_text())
        patch = data.get("patch", {}).get("crates-io", {}).get("crypto_box")
        if not isinstance(patch, dict) or set(patch) != {"path"}:
            raise ValueError(f"{manifest}: crypto_box must use only the reviewed path patch")
        if (manifest_path.parent / patch["path"]).resolve() != directory.resolve():
            raise ValueError(f"{manifest}: crypto_box patch points outside the verified source")
        lockfile = manifest_path.with_name("Cargo.lock")
        packages = tomllib.loads(lockfile.read_text()).get("package", [])
        crypto_box = [package for package in packages if package.get("name") == "crypto_box"]
        if (
            len(crypto_box) != 1
            or crypto_box[0].get("version") != "0.9.1"
            or "source" in crypto_box[0]
            or "checksum" in crypto_box[0]
        ):
            raise ValueError(f"{lockfile}: crypto_box identity is not the reviewed path package")
        if "curve25519-dalek" not in crypto_box[0].get("dependencies", []):
            raise ValueError(f"{lockfile}: crypto_box is missing its curve25519-dalek dependency")
        dalek = [package for package in packages if package.get("name") == "curve25519-dalek"]
        if not dalek:
            raise ValueError(f"{lockfile}: curve25519-dalek is missing")
        for package in dalek:
            if stable_version(package.get("version", "")) < DALKE_FIXED:
                raise ValueError(
                    f"{lockfile}: curve25519-dalek {package.get('version')} is inside RUSTSEC-2026-0620"
                )


def verify(root: Path) -> None:
    archive_path, directory = root / ARCHIVE, root / DIRECTORY
    if archive_path.is_symlink() or directory.is_symlink():
        raise ValueError("crypto_box source and archive must not be symlinks")
    if hashlib.sha256(archive_path.read_bytes()).hexdigest() != UPSTREAM_SHA256:
        raise ValueError("crypto_box archive does not match the published crate digest")
    expected: dict[str, bytes] = {}
    with tarfile.open(archive_path, "r:gz") as archive:
        for entry in archive:
            name = entry.name
            if not name.startswith(PREFIX) or not entry.isfile():
                raise ValueError("unexpected crypto_box archive entry")
            path = PurePosixPath(name[len(PREFIX):])
            if path.is_absolute() or not path.parts or ".." in path.parts:
                raise ValueError("invalid crypto_box archive path")
            relative = path.as_posix()
            if relative == "Cargo.lock":
                continue  # Cargo ignores dependency lockfiles; this one is stale.
            if relative in expected:
                raise ValueError("duplicate crypto_box archive entry")
            stream = archive.extractfile(entry)
            if stream is None:
                raise ValueError("unreadable crypto_box archive entry")
            content = stream.read()
            if relative == FORMATTED_METADATA:
                # Biome requires text files to end in one newline. The crate's
                # JSON metadata omits it; normalize only this packaging file.
                content = content.rstrip(b"\n") + b"\n"
            if relative == "Cargo.toml":
                if content.count(ORIGINAL) != 1:
                    raise ValueError("unexpected crypto_box upstream dependency constraint")
                content = content.replace(ORIGINAL, PATCHED)
            expected[relative] = content
    if "Cargo.toml" not in expected:
        raise ValueError("missing crypto_box upstream manifest")
    actual = {}
    for item in directory.rglob("*"):
        if item.is_symlink():
            raise ValueError("crypto_box source contains a symlink")
        if item.is_file():
            actual[item.relative_to(directory).as_posix()] = item.read_bytes()
        elif not item.is_dir():
            raise ValueError("crypto_box source contains a special file")
    if actual.keys() != expected.keys():
        raise ValueError("crypto_box source file inventory differs from the published crate")
    changed = sorted(name for name in expected if actual[name] != expected[name])
    if changed:
        raise ValueError("crypto_box source differs beyond the manifest fix: " + ", ".join(changed))
    verify_bindings(root, directory)


if __name__ == "__main__":
    try:
        verify(Path(__file__).resolve().parents[2])
    except (OSError, ValueError, tarfile.TarError) as error:
        print(f"vendored crypto_box verification: FAIL: {error}", file=sys.stderr)
        raise SystemExit(1) from error
    print("vendored crypto_box verification: published 0.9.1 plus reviewed curve25519-dalek constraint")
