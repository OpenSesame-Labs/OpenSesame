import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
spec = importlib.util.spec_from_file_location("verify_vendored_crypto_box", HERE / "verify-vendored-crypto-box.py")
verification = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verification)


class VendoredCryptoBoxTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="opensesame-crypto-box-vendor-")
        self.root = Path(self.temp.name)
        shutil.copytree(ROOT / verification.DIRECTORY, self.root / verification.DIRECTORY)
        shutil.copy2(ROOT / verification.ARCHIVE, self.root / verification.ARCHIVE)
        for manifest in verification.WORKSPACES:
            for name in (manifest, manifest.with_name("Cargo.lock")):
                destination = self.root / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / name, destination)

    def tearDown(self):
        self.temp.cleanup()

    def test_expected_source_passes(self):
        verification.verify(self.root)

    def test_rejects_changed_source(self):
        (self.root / verification.DIRECTORY / "src/lib.rs").write_text("changed")
        with self.assertRaisesRegex(ValueError, "source differs"):
            verification.verify(self.root)

    def test_rejects_changed_formatted_metadata(self):
        metadata = self.root / verification.DIRECTORY / verification.FORMATTED_METADATA
        metadata.write_bytes(metadata.read_bytes().rstrip(b"\n"))
        with self.assertRaisesRegex(ValueError, "source differs"):
            verification.verify(self.root)

    def test_rejects_reverted_manifest_fix(self):
        manifest = self.root / verification.DIRECTORY / "Cargo.toml"
        content = manifest.read_text()
        self.assertEqual(content.count('version = "5.1"'), 1)
        manifest.write_text(content.replace('version = "5.1"', 'version = "4"'))
        with self.assertRaisesRegex(ValueError, "source differs"):
            verification.verify(self.root)

    def test_rejects_extra_source(self):
        (self.root / verification.DIRECTORY / "extra.rs").write_text("extra")
        with self.assertRaisesRegex(ValueError, "inventory differs"):
            verification.verify(self.root)

    def test_rejects_changed_archive(self):
        archive = self.root / verification.ARCHIVE
        archive.write_bytes(archive.read_bytes() + b"x")
        with self.assertRaisesRegex(ValueError, "archive does not match"):
            verification.verify(self.root)

    def test_rejects_vulnerable_dalek_resolution(self):
        lock = self.root / "tests/fuzz/cargo/Cargo.lock"
        content = lock.read_text()
        marker = 'name = "curve25519-dalek"\nversion = "5.1.0"'
        self.assertEqual(content.count(marker), 1)
        lock.write_text(content.replace(marker, 'name = "curve25519-dalek"\nversion = "4.1.3"'))
        with self.assertRaisesRegex(ValueError, "RUSTSEC-2026-0620"):
            verification.verify(self.root)

    def test_rejects_changed_patch_path(self):
        manifest = self.root / "Cargo.toml"
        content = manifest.read_text()
        marker = 'crypto_box = { path = "patches/vendor/crypto_box-0.9.1" }'
        self.assertEqual(content.count(marker), 1)
        manifest.write_text(content.replace(marker, 'crypto_box = { path = "elsewhere" }'))
        with self.assertRaisesRegex(ValueError, "outside the verified source"):
            verification.verify(self.root)


if __name__ == "__main__":
    unittest.main()
