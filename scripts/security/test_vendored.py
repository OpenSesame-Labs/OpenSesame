"""Exercise both vendor verifiers against isolated copies of their inputs."""
import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def vendor_suite(name, patch, source_error, lock_entry, old_version, lock_error):
    path = HERE / f"verify-vendored-{name}.py"
    spec = importlib.util.spec_from_file_location(f"verify_vendored_{name}", path)
    vendor = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vendor)

    class VendorTest(unittest.TestCase):
        def setUp(self):
            temp = tempfile.TemporaryDirectory(prefix=f"opensesame-{name}-vendor-")
            self.addCleanup(temp.cleanup)
            self.root = Path(temp.name)
            self.source = self.root / vendor.DIRECTORY
            shutil.copytree(ROOT / vendor.DIRECTORY, self.source)
            shutil.copy2(ROOT / vendor.ARCHIVE, self.root / vendor.ARCHIVE)
            for manifest in vendor.WORKSPACES:
                for file in (manifest, manifest.with_name("Cargo.lock")):
                    (self.root / file).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(ROOT / file, self.root / file)

        def reject(self, message):
            with self.assertRaisesRegex(ValueError, message):
                vendor.verify(self.root)

        def replace(self, file, original, changed):
            text = file.read_text()
            self.assertEqual(text.count(original), 1)
            file.write_text(text.replace(original, changed))

        def test_expected_source_passes(self):
            vendor.verify(self.root)

        def test_rejects_changed_formatted_metadata(self):
            metadata = self.source / vendor.FORMATTED_METADATA
            metadata.write_bytes(metadata.read_bytes().rstrip(b"\n"))
            self.reject(source_error)

        def test_rejects_extra_source(self):
            (self.source / "extra.rs").write_text("extra")
            self.reject("inventory differs")

        def test_rejects_changed_archive(self):
            archive = self.root / vendor.ARCHIVE
            archive.write_bytes(archive.read_bytes() + b"x")
            self.reject("archive does not match")

        def test_rejects_changed_lock_identity(self):
            crate, version = lock_entry
            prefix = f'name = "{crate}"\nversion = '
            self.replace(self.root / "tests/fuzz/cargo/Cargo.lock",
                         prefix + f'"{version}"', prefix + f'"{old_version}"')
            self.reject(lock_error)

        def test_rejects_changed_patch_path(self):
            package, directory = patch
            self.replace(self.root / "Cargo.toml",
                         f'{package} = {{ path = "patches/vendor/{directory}" }}',
                         f'{package} = {{ path = "elsewhere" }}')
            self.reject("outside the verified source")

        def change_source(self):
            (self.source / "src/lib.rs").write_text("changed")
            self.reject(source_error)

        if name == "keepass":
            test_rejects_changed_unpatched_source = change_source

            def test_rejects_changed_patch(self):
                for relative in vendor.PATCHED_FILES:
                    with self.subTest(relative=relative):
                        target = self.source / relative
                        original = target.read_bytes()
                        try:
                            target.write_bytes(original + b"\n")
                            self.reject("does not match")
                        finally:
                            target.write_bytes(original)
        else:
            test_rejects_changed_source = change_source

            def test_rejects_changed_manifest_only_fixes(self):
                self.replace(self.source / "Cargo.toml", "chrono = []", 'chrono = ["dep:chrono"]')
                self.reject(source_error)

    VendorTest.__name__ = VendorTest.__qualname__ = f"Vendored{name.title()}Test"
    return VendorTest


VendoredKeepassTest = vendor_suite(
    "keepass", ("keepass", "keepass-0.17.0"), "outside the reviewed facade patch",
    ("keepass", "0.17.0"), "0.16.0", "identity is not",
)
VendoredSqlxTest = vendor_suite(
    "sqlx", ("sqlx-sqlite", "sqlx-sqlite-0.9.1"), "source differs",
    ("libsqlite3-sys", "0.40.0"), "0.39.1", "SQLite is not the reviewed fixed version",
)

if __name__ == "__main__":
    unittest.main()
