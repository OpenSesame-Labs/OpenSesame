"""Prove each consumer that an override moves outside its declared range.

A record names one exact parent, child and pair of versions. It stands on one
of two grounds, and both are checked here rather than taken from the record:

* advisory: every version the parent's range admits is inside the advisory's
  affected range, and the installed version is outside it. No compatible fixed
  release exists, so the override is the fix.
* singleCopy: the lockfile holds exactly one copy of the child, which is what
  the override is for (one certificate parser, one ASN.1 registry).

A record that matches no installed incompatible edge fails the gate.
"""
import json
import re
import subprocess
from pathlib import Path


POLICY = "scripts/audit/cve-lite-reviewed-edges.json"
SEMVER = Path(__file__).with_name("cve-lite-semver.mjs")
TEXT = ("parent", "parentVersion", "child", "declared", "resolved")


def _advisory_ranges(record):
    advisory = record["advisory"]
    if set(advisory) - {"id", "affected", "through"}:
        raise ValueError("invalid reviewed edge advisory")
    if (not re.fullmatch(r"GHSA(-[23456789cfghjmpqrvwx]{4}){3}", advisory["id"])
            or not isinstance(advisory["affected"], str) or not advisory["affected"].strip()):
        raise ValueError("invalid reviewed edge advisory")
    return advisory["affected"], advisory.get("through")


def load_reviewed_edges(root):
    path = root / POLICY
    if not path.exists():
        return {}
    records = {}
    for record in json.loads(path.read_text())["edges"]:
        if any(not isinstance(record.get(field), str) or not record[field] for field in TEXT):
            raise ValueError("invalid reviewed edge")
        grounds = set(record) - set(TEXT)
        if grounds == {"advisory"}:
            _advisory_ranges(record)
        elif grounds != {"singleCopy"} or record["singleCopy"] is not True:
            raise ValueError("a reviewed edge needs exactly one ground")
        key = (record["parent"], record["child"])
        if key in records:
            raise ValueError("duplicate reviewed edge")
        records[key] = record
    return records


def _copies(lock, name):
    return [(location, entry) for location, entry in lock["packages"].items()
            if location == f"node_modules/{name}" or location.endswith(f"/node_modules/{name}")
            or entry.get("name") == name]


def _semver(executable, request):
    result = subprocess.run(["node", str(SEMVER), str(executable)], input=json.dumps(request),
                            text=True, capture_output=True, check=True, timeout=30)
    return json.loads(result.stdout)


def _advisory_holds(record, lock, executable):
    affected, through = _advisory_ranges(record)
    declared, versions = record["declared"], [record["resolved"]]
    if through is not None:
        declared = through["declared"]
        versions = [entry["version"] for _, entry in _copies(lock, through["package"])]
    if not versions:
        return False
    inside = _semver(executable, {"subsets": [{"range": declared, "within": affected}]})
    fixed = _semver(executable, {"checks": [{"spec": affected, "version": version} for version in versions]})
    return inside == [True] and fixed == [False] * len(versions)


def reviewed_edge(records, lock, executable, edge):
    """Return the record that proves this incompatible edge, or None."""
    parent, parent_version, child, declared, resolved = edge
    record = records.get((parent, child))
    if record is None or edge != tuple(record[field] for field in TEXT):
        return None
    if "advisory" in record:
        return record if _advisory_holds(record, lock, executable) else None
    copies = _copies(lock, child)
    return record if len(copies) == 1 and copies[0][1].get("version") == resolved else None
