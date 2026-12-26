import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/audit"))
from cve_lite_edges import consumer_edges
from cve_lite_reviewed import POLICY, load_reviewed_edges


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value))


RECORD = {"parent": "consumer", "parentVersion": "1.0.0", "child": "archive",
          "declared": "^7.5.6", "resolved": "8.1.9",
          "advisory": {"id": "GHSA-mhqm-9wj8-w7r4", "affected": "<8.0.0"}}


class ReviewedEdgeTests(unittest.TestCase):
    def setUp(self):
        semver = ROOT / "node_modules/semver"
        if not (semver / "package.json").is_file():
            self.skipTest("install the lockfile dependencies")
        self.tmp = tempfile.TemporaryDirectory(prefix="cve-lite-reviewed-")
        self.root = Path(self.tmp.name)
        tool = self.root / "tool"
        write_json(tool / "package.json", {"name": "cve-lite-cli", "version": "1.49.0"})
        self.executable = tool / "dist/index.js"
        self.executable.parent.mkdir(parents=True)
        self.executable.write_text("")
        (tool / "node_modules").mkdir()
        (tool / "node_modules/semver").symlink_to(semver, target_is_directory=True)
        self.manifest = {"overrides": {"archive": "8.1.9"}}
        self.parent = {"name": "consumer", "version": "1.0.0", "dependencies": {"archive": "^7.5.6"}}
        self.lock = {"packages": {"": self.manifest, "node_modules/consumer": self.parent,
                                  "node_modules/archive": {"version": "8.1.9"}}}
        write_json(self.root / "node_modules/archive/package.json", {"name": "archive", "version": "8.1.9"})

    def tearDown(self):
        if hasattr(self, "tmp"):
            self.tmp.cleanup()

    def errors(self, *records):
        write_json(self.root / "node_modules/consumer/package.json", self.parent)
        write_json(self.root / POLICY, {"edges": list(records)})
        return consumer_edges(self.root, self.manifest, self.lock, self.executable)

    def changed(self, **fields):
        return {**copy.deepcopy(RECORD), **fields}

    def test_an_advisory_edge_needs_every_declared_version_affected_and_the_installed_one_fixed(self):
        self.assertEqual(self.errors(RECORD), [])
        for affected in ("<7.6.0", ">=7.6.0 <8.0.0", "<9.0.0", "not a range"):
            advisory = {**RECORD["advisory"], "affected": affected}
            self.assertTrue(any("requires archive ^7.5.6, resolved 8.1.9" in error or "could not verify" in error
                                for error in self.errors(self.changed(advisory=advisory))), affected)

    def test_a_record_matches_only_its_exact_parent_child_and_versions(self):
        for field, value in (("parentVersion", "1.0.1"), ("declared", "^7.5.5"),
                             ("resolved", "8.1.8"), ("child", "other"), ("parent", "other")):
            errors = self.errors(self.changed(**{field: value}))
            self.assertTrue(any("requires archive" in error for error in errors), field)
            self.assertTrue(any("unused reviewed edge" in error for error in errors), field)

    def test_a_record_that_is_no_longer_needed_fails(self):
        self.parent["dependencies"]["archive"] = "^8.0.0"
        self.assertEqual(self.errors(), [])
        self.assertEqual(self.errors(RECORD), ["unused reviewed edge: consumer archive"])

    def test_a_transitive_advisory_checks_every_installed_copy(self):
        advisory = {**RECORD["advisory"], "through": {"package": "inner", "declared": "^3.2.2"}}
        record = self.changed(advisory={**advisory, "affected": ">=1.3.0 <4.1.0"})
        self.assertTrue(self.errors(record))
        self.lock["packages"]["node_modules/inner"] = {"version": "4.1.2"}
        self.assertEqual(self.errors(record), [])
        self.lock["packages"]["node_modules/consumer/node_modules/inner"] = {"version": "3.2.2"}
        self.assertTrue(self.errors(record))

    def test_a_single_copy_edge_fails_when_a_second_copy_is_locked(self):
        record = {key: value for key, value in RECORD.items() if key != "advisory"}
        record["singleCopy"] = True
        self.assertEqual(self.errors(record), [])
        self.lock["packages"]["node_modules/another/node_modules/archive"] = {"version": "7.5.6"}
        self.assertTrue(self.errors(record))

    def test_a_malformed_policy_is_refused(self):
        without = {key: value for key, value in RECORD.items() if key != "advisory"}
        for record in (without, {**RECORD, "singleCopy": True}, {**without, "singleCopy": False},
                       {**RECORD, "reason": "trust me"}, {**RECORD, "declared": ""},
                       self.changed(advisory={"id": "CVE-2026-1", "affected": "<8.0.0"}),
                       self.changed(advisory={"id": "GHSA-mhqm-9wj8-w7r4", "affected": " "})):
            self.assertTrue(any("could not verify" in error for error in self.errors(record)), record)
        self.assertTrue(self.errors(RECORD, RECORD))
        (self.root / POLICY).unlink()
        self.assertEqual(load_reviewed_edges(self.root), {})

    def test_an_aliased_override_is_bound_to_its_real_package_and_the_declared_range(self):
        self.manifest["overrides"] = {"consumer": {"compiler": "npm:@scope/compiler6@6.0.2"}}
        self.parent["dependencies"] = {"compiler": "^5.9.0 || ^6.0.0"}
        installed = {"name": "@scope/compiler6", "version": "6.0.2"}
        write_json(self.root / "node_modules/compiler/package.json", installed)
        self.lock["packages"]["node_modules/compiler"] = dict(installed)
        self.assertEqual(self.errors(), [])
        self.lock["packages"]["node_modules/compiler"]["name"] = "@other/compiler"
        self.assertTrue(any("identity mismatch" in error for error in self.errors()))
        self.lock["packages"]["node_modules/compiler"]["name"] = "@scope/compiler6"
        self.parent["dependencies"] = {"compiler": "^5.9.0"}
        self.assertTrue(any("requires compiler ^5.9.0" in error for error in self.errors()))
        self.manifest["overrides"]["consumer"]["compiler"] = "npm:@scope/compiler6@6.0.3"
        self.assertTrue(any("identity mismatch" in error for error in self.errors()))


if __name__ == "__main__":
    unittest.main()
