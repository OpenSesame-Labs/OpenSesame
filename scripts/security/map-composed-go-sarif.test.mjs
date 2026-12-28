import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { mapReport, oracleMap, overlayMap } from "./map-composed-go-sarif.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const root = "tools/pwa-tailscale-native-http";
const staged = ".codeql-native/source";
const source = `${staged}/cmd/tsconnect/wasm/nodepeer.go`;
const target = `${root}/nodepeer.go`;

function reportWith(results = [], artifacts = []) {
  return { version: "2.1.0", runs: [{ artifacts, results }] };
}

function sourceRef(uri, index) {
  const ref = { uri, uriBaseId: "%SRCROOT%" };
  if (index !== undefined) ref.index = index;
  return ref;
}

const artifact = (uri, index) => ({ location: sourceRef(uri, index) });

function location(artifactLocation, line) {
  const physicalLocation = { artifactLocation };
  if (line !== undefined) physicalLocation.region = { startLine: line };
  return { physicalLocation };
}

const tlsPath = `${staged}/net/tlsdial/tlsdial.go`;
const entries = [
  ["nativeHttp", "nativehttp.go", "cmd/tsconnect/nativehttp"],
  ["nativeBridge", "nativehttp_js.go", "cmd/tsconnect/nativehttp"],
  ["nativeNode", "nodepeer.go", "cmd/tsconnect/wasm"],
  ["nativeNode", "native-ssh-keys.go", "cmd/tsconnect/wasm"],
  ["nativeNode", "native-ssh-keys_test.go", "cmd/tsconnect/wasm"],
  ["nativeNode", "nodessh_js.go", "cmd/tsconnect/wasm"],
  ["nativeNode", "native-extra-dns.go", "ipn/ipnlocal"],
  ["nativeNode", "derp-custom-roots_test.go", "derp/derphttp"],
  ["publicTrust", "public-roots.go", "cmd/tsconnect/nativehttp"],
  ["peerGET", "peer-get.go", "cmd/tsconnect/nativehttp"],
  ["peerGET", "nodepeerget_js.go", "cmd/tsconnect/wasm"],
];

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "native-go-map-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (path, bytes) => {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), bytes);
  };
  const plan = {};
  for (const [group, name] of entries) {
    const bytes = `package fixture\n// ${name}\n`;
    plan[group] ??= { files: [] };
    plan[group].files.push({ path: name, sha256: hash(bytes) });
    write(`${root}/${name}`, bytes);
  }
  write(`${root}/source.json`, JSON.stringify(plan));
  const oracle = "packages/app-core/scripts/sops-oracle/treedump.go";
  write(oracle, "package main\n// reviewed oracle\n");
  const git = (...args) =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q");
  git("add", root, oracle);
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "fixture",
  );
  const sha = git("rev-parse", "HEAD");
  const copy = (from, to) => write(to, readFileSync(join(directory, from)));
  for (const [, name, folder] of entries)
    copy(`${root}/${name}`, `${staged}/${folder}/${name}`);
  copy(oracle, ".codeql-sops/sops-src/treedump/main.go");
  const overlay = () => overlayMap(directory, sha);
  return { directory, sha, write, overlay };
}

test("maps exact committed overlay bytes while retaining all upstream findings and locations", (t) => {
  const f = fixture(t);
  const mappings = f.overlay();
  assert.equal(mappings.size, entries.length);
  for (const [, name, folder] of entries) {
    assert.equal(
      mappings.get(`${staged}/${folder}/${name}`),
      `${root}/${name}`,
    );
  }
  const upstream = `${staged}/ipn/ipnlocal/c2n.go`;
  const primary = () => location(sourceRef(source, 0), 8);
  const example = {
    ruleId: "go/example",
    partialFingerprints: { primaryLocationLineHash: "abc:1" },
    locations: [primary()],
    codeFlows: [{ threadFlows: [{ locations: [{ location: primary() }] }] }],
  };
  const other = {
    ruleId: "go/upstream",
    locations: [location(sourceRef(upstream, 1), 8)],
  };
  const report = reportWith(
    [example, other],
    [artifact(source, 0), artifact(upstream, 1)],
  );
  report.runs[0].tool = { driver: { name: "CodeQL" } };
  report.runs[0].invocations = [
    {
      executionSuccessful: true,
      toolExecutionNotifications: [{ level: "none", locations: [primary()] }],
    },
  ];
  assert.deepEqual(mapReport(report, mappings), {
    findings: 2,
    unmappedPrimaryFindings: 1,
    unmappedResultLocations: 1,
    invalidInvocations: 0,
    errorNotifications: 0,
    reviewedFalsePositives: 0,
    verifiedFiles: entries.length,
    mappedLocations: 4,
  });
  const [run] = report.runs;
  const [mapped, retained] = run.results;
  assert.equal(run.artifacts[0].location.uri, target);
  const [thread] = mapped.codeFlows[0].threadFlows;
  const [notice] = run.invocations[0].toolExecutionNotifications;
  for (const entry of [
    mapped.locations[0],
    thread.locations[0].location,
    notice.locations[0],
  ]) {
    assert.equal(entry.physicalLocation.artifactLocation.uri, target);
  }
  assert.equal(mapped.partialFingerprints.primaryLocationLineHash, "abc:1");
  assert.equal(
    retained.locations[0].physicalLocation.artifactLocation.uri,
    upstream,
  );
});

test("retains every TLS finding even with a candidate-supplied matching source digest", (t) => {
  const f = fixture(t);
  const bytes = "candidate supplied source\n";
  f.write(tlsPath, bytes);
  const results = [10, 20].map((line) => ({
    ruleId: "go/disabled-certificate-check",
    locations: [location({ uri: tlsPath }, line)],
  }));
  results[1].partialFingerprints = {
    primaryLocationLineHash: "another-finding",
  };
  const report = reportWith(structuredClone(results));
  const review = { workspace: f.directory, afterSha256: hash(bytes) };
  const summary = mapReport(report, new Map(), review);
  assert.equal(summary.reviewedFalsePositives, 0);
  assert.equal(summary.findings, 2);
  assert.equal(summary.unmappedPrimaryFindings, 2);
  assert.deepEqual(report.runs[0].results, results);
});

test("dispositions only the complete reviewed upstream TLS result", () => {
  const path = new URL(
    "../release/fixtures/codeql-reviewed-native.json",
    import.meta.url,
  );
  const result = JSON.parse(readFileSync(path, "utf8"));
  const report = reportWith([result], [artifact(tlsPath, 0)]);
  const summary = mapReport(report, new Map());
  assert.equal(summary.reviewedFalsePositives, 1);
  assert.equal(summary.findings, 0);
  assert.equal(summary.unmappedPrimaryFindings, 0);
  assert.deepEqual(report.runs[0].results, []);
  result.message.text = "A different finding";
  report.runs[0].results = [result];
  assert.equal(mapReport(report, new Map()).unmappedPrimaryFindings, 1);
});

test("counts missing and failed invocations and both kinds of error notifications", () => {
  const report = reportWith();
  assert.equal(mapReport(report, new Map()).invalidInvocations, 1);
  report.runs[0].invocations = [
    {
      executionSuccessful: false,
      toolExecutionNotifications: [{ level: "error" }],
      toolConfigurationNotifications: [{ level: "error" }],
    },
  ];
  const summary = mapReport(report, new Map());
  assert.equal(summary.invalidInvocations, 1);
  assert.equal(summary.errorNotifications, 2);
  report.runs[0].invocations[0].toolConfigurationNotifications = {};
  assert.throws(() => mapReport(report, new Map()), /notifications/);
});

test("rejects malformed artifact references inside nested result arrays", () => {
  const make = (artifactLocation) =>
    reportWith([{ nested: [{ artifactLocation }] }]);
  for (const invalid of [null, [], "source.go", 7, { uri: 7 }]) {
    assert.throws(() => mapReport(make(invalid), new Map()), /location|URI/);
  }
  const report = make(sourceRef(source));
  const summary = mapReport(report, new Map([[source, target]]));
  assert.equal(summary.mappedLocations, 1);
  assert.equal(
    report.runs[0].results[0].nested[0].artifactLocation.uri,
    target,
  );
});

test("rejects a staged URI with an unexpected base", () => {
  const artifactLocation = { uri: source, uriBaseId: "other" };
  const report = reportWith([{ locations: [location(artifactLocation)] }]);
  assert.throws(
    () => mapReport(report, new Map([[source, target]])),
    /URI base/,
  );
});

test("validates SARIF indexes, preserves unrelated URIs, and counts unmapped result traces", () => {
  const upstream = `${staged}/upstream.go`;
  const mappings = new Map([[source, target]]);
  const make = (reference = { index: 0 }) => {
    const result = {
      locations: [location(reference)],
      relatedLocations: [location(sourceRef(upstream, 1))],
      properties: { unrelated: { uri: source } },
    };
    return reportWith([result], [artifact(source), artifact(upstream)]);
  };
  const valid = make();
  const summary = mapReport(valid, mappings);
  assert.equal(summary.unmappedPrimaryFindings, 0);
  assert.equal(summary.unmappedResultLocations, 1);
  assert.equal(valid.runs[0].artifacts[0].location.uri, target);
  assert.deepEqual(
    valid.runs[0].results[0].locations[0].physicalLocation.artifactLocation,
    { index: 0 },
  );
  assert.equal(valid.runs[0].results[0].properties.unrelated.uri, source);
  for (const bad of [
    { uri: upstream, index: 0 },
    { index: 3 },
    { uri: source, uriBaseId: "other", index: 0 },
  ]) {
    assert.throws(() => mapReport(make(bad), mappings), /index|disagrees/);
  }
});

test("maps the copied oracle only when its committed and staged bytes agree", (t) => {
  const f = fixture(t);
  const oracle = ".codeql-sops/sops-src/treedump/main.go";
  assert.equal(
    oracleMap(f.directory, f.sha).get(oracle),
    "packages/app-core/scripts/sops-oracle/treedump.go",
  );
  f.write(oracle, "different oracle\n");
  assert.throws(() => oracleMap(f.directory, f.sha), /differs/);
});

test("rejects staged, tracked, manifest and source identity changes", (t) => {
  const f = fixture(t);
  for (const [path, replacement] of [
    [source, "different"],
    [
      `${staged}/cmd/tsconnect/wasm/native-ssh-keys.go`,
      "replaced key verifier",
    ],
    [`${staged}/derp/derphttp/derp-custom-roots_test.go`, "changed DERP test"],
    [target, "changed"],
  ]) {
    const original = readFileSync(join(f.directory, path));
    f.write(path, `${replacement}\n`);
    assert.throws(f.overlay, /differs/, path);
    f.write(path, original);
  }
  f.write(`${root}/source.json`, "{}\n");
  assert.throws(f.overlay, /Source plan differs/);
  assert.throws(
    () => overlayMap(f.directory, "a".repeat(40)),
    /Checkout differs/,
  );
});

test("rejects symlinked staged files and duplicate mapped artifacts", (t) => {
  const f = fixture(t);
  const mappings = f.overlay();
  const report = reportWith([], [artifact(source), artifact(target)]);
  assert.throws(() => mapReport(report, mappings), /Duplicate mapped/);
  rmSync(join(f.directory, source));
  symlinkSync(join(f.directory, target), join(f.directory, source));
  assert.throws(f.overlay, /regular owned file/);
});
