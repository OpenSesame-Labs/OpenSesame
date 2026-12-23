#!/usr/bin/env python3
"""Verify both root-installed audit executables before running either one."""
import hashlib
import json
import os
import stat
import sys
from pathlib import Path


PINS = {
    "cve-lite-cli": {
        "version": "1.48.0", "bin": "cve-lite", "entry": "dist/index.js",
        "integrity": "sha512-vcV6ySgOJC0QHXUcEtH4eHIseRAVzjF1zFyNL3eBHS/BBMD5edb06wEpw5Q/3lwnK8FR1/EwlhaK/4E5CcgtQA==",
        "tree": "9e9fa067916b0a729ac877da633bee0eb6d1503ce388382047a623a19ad8fc5a",
    },
    "vitest": {
        "version": "5.1.2", "bin": "vitest", "entry": "vitest.mjs",
        "integrity": "sha512-VIa2wXV208WraXUbzH+dQUrGcFpPuaiRA8HlhXS8R6/sy9cynw6OMqGj8fmAlH1hot7huTCtWUE14+FdXU3eLw==",
        "tree": "e08c080ed6ab0936f8f7f875bd998953a6d23de5b9acc1c4279b999aa2a401dd",
    },
}


def package_tree_digest(directory):
    files = []
    for current, dirs, names in os.walk(directory, followlinks=False):
        current_path = Path(current)
        for name in list(dirs):
            child = current_path / name
            if child.is_symlink():
                raise ValueError("tool package contains a linked directory")
            if name == "node_modules":
                dirs.remove(name)
        for name in names:
            file = current_path / name
            if not stat.S_ISREG(file.lstat().st_mode):
                raise ValueError("tool package contains a non-regular file")
            files.append(file)
    digest = hashlib.sha256()
    for file in sorted(files, key=lambda path: path.relative_to(directory).as_posix()):
        digest.update(file.relative_to(directory).as_posix().encode())
        digest.update(b"\0")
        digest.update(hashlib.sha256(file.read_bytes()).digest())
        digest.update(b"\0")
    return digest.hexdigest()


def verify_tools(root):
    root = Path(root).resolve(strict=True)
    manifest = json.loads((root / "package.json").read_text())
    lock = json.loads((root / "package-lock.json").read_text())
    for name, pin in PINS.items():
        spec = manifest.get("devDependencies", {}).get(name)
        entry = lock["packages"][f"node_modules/{name}"]
        expected_url = f"https://registry.npmjs.org/{name}/-/{name}-{pin['version']}.tgz"
        if (spec != pin["version"] or lock["packages"][""].get("devDependencies", {}).get(name) != spec
                or entry.get("version") != spec or entry.get("resolved") != expected_url
                or entry.get("integrity") != pin["integrity"]):
            raise ValueError(f"{name} does not match the reviewed lockfile pin")
        directory = root / "node_modules" / name
        if directory.is_symlink() or not directory.resolve(strict=True).is_relative_to(root):
            raise ValueError(f"{name} is not a root-installed package")
        metadata = json.loads((directory / "package.json").read_text())
        if metadata.get("name") != name or metadata.get("version") != spec:
            raise ValueError(f"{name} installed identity differs")
        if package_tree_digest(directory) != pin["tree"]:
            raise ValueError(f"{name} installed package contents differ")
        binary = root / "node_modules/.bin" / pin["bin"]
        expected = (directory / pin["entry"]).resolve(strict=True)
        if binary.resolve(strict=True) != expected or not os.access(binary, os.X_OK):
            raise ValueError(f"{name} executable does not point to its reviewed package")


if __name__ == "__main__":
    try:
        verify_tools(sys.argv[1])
    except (OSError, ValueError, TypeError, KeyError, IndexError) as error:
        print(f"cve-lite gate: FAIL (tool verification: {error})", file=sys.stderr)
        raise SystemExit(1)
