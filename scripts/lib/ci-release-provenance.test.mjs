// Promotion retains the verified original builder bundle as a release asset.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILD_PREDICATE, canonicalJson } from "../release/provenance.mjs";
import {
  hash,
  productAssets,
  releaseInventory,
  stageRelease,
} from "../release/stage-release.mjs";
import { readWorkflow } from "./ci-checkout.test-support.mjs";

const workflow = (name) => readWorkflow(name).workflow;

function releaseFixture(work) {
  const directory = join(work, "candidate");
  const evidence = join(work, "evidence");
  const output = join(work, "release");
  mkdirSync(directory);
  mkdirSync(evidence);
  const manifest = {
    version: "0.2.0",
    source_sha: "a".repeat(40),
    candidate_id: `${"a".repeat(40)}-100-1`,
    producer: {
      workflow_sha: "b".repeat(40),
      run_id: "100",
      run_attempt: "1",
    },
    source_ci: { run_id: "99", run_attempt: "1" },
    payloads: [],
  };
  for (const name of productAssets(manifest.version).filter(
    (name) => name !== "candidate.json",
  )) {
    const bytes = Buffer.from(`original:${name}`);
    writeFileSync(join(directory, name), bytes);
    manifest.payloads.push({
      path: name,
      sha256: hash(bytes),
      size: bytes.length,
    });
  }
  const bytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(join(directory, "candidate.json"), bytes);
  for (const name of ["dev", "prerelease", "mutation", "security"])
    writeFileSync(join(evidence, `${name}-receipt.json`), "{}");
  writeFileSync(join(evidence, "promotion.json"), "{}");
  return { directory, evidence, output, manifest, bytes };
}

describe("release provenance assets", () => {
  it("attests the original candidate separately from promotion and retires the tag builder", () => {
    const build = workflow("candidate-build").jobs.manifest;
    const attest = build.steps.find((step) =>
      step.uses?.startsWith("actions/attest@"),
    );
    expect(attest.with["predicate-type"]).toBe(BUILD_PREDICATE);
    expect(attest.with["subject-checksums"]).toBe("build-subjects.sha256");
    const upload = build.steps.find((step) => step.id === "upload");
    expect(upload.with.path).toBe("payload/");
    expect(upload.with["if-no-files-found"]).toBe("error");
    expect(upload.with["retention-days"]).toBeGreaterThanOrEqual(30);
    const promotion = workflow("release-publish").jobs.stage.steps.find(
      (step) => step.uses?.startsWith("actions/attest@"),
    );
    expect(promotion.with["subject-path"]).toBe("release-files/SHA256SUMS");
    expect(promotion.with["predicate-type"]).toBe(
      "https://opensesame.dev/attestations/release-promotion/v1",
    );
    const kit = workflow("release-kit").jobs;
    expect(kit.attest).toBeUndefined();
    expect(kit.publish).toBeUndefined();
  });

  it("stages the verified builder signature unchanged and hashes its release representation", async () => {
    const work = mkdtempSync(join(tmpdir(), "release-bundles-"));
    try {
      const { directory, evidence, output, manifest, bytes } =
        releaseFixture(work);
      // Encoded signed payload and signature strings must never be decoded or regenerated.
      const bundle = {
        dsseEnvelope: {
          payload: "c2lnbmVkLWJ1aWxk",
          signatures: [{ sig: "b3JpZ2luYWw=" }],
        },
        verificationMaterial: { certificate: { rawBytes: "Y2VydA==" } },
      };
      let calls = 0;
      await stageRelease({
        directory,
        evidence,
        output,
        repository: "owner/repo",
        token: "test",
        execute(command, args) {
          calls++;
          expect(command).toBe("gh");
          expect(args[args.indexOf("--signer-workflow") + 1]).toBe(
            "owner/repo/.github/workflows/candidate-build.yml",
          );
          return JSON.stringify([
            {
              attestation: { bundle },
              verificationResult: {
                statement: {
                  predicateType: BUILD_PREDICATE,
                  subject: [{ digest: { sha256: hash(bytes) } }],
                  predicate: { ...manifest, manifest_sha256: hash(bytes) },
                },
              },
            },
          ]);
        },
      });
      expect(calls).toBe(1);
      const retained = readFileSync(
        join(output, "build-provenance.sigstore.json"),
      );
      expect(retained.toString()).toBe(`${canonicalJson(bundle)}\n`);
      expect(JSON.parse(retained)).toEqual(bundle);
      expect(readFileSync(join(output, "SHA256SUMS"), "utf8")).toContain(
        `${hash(retained)}  build-provenance.sigstore.json\n`,
      );
      expect(
        releaseInventory(output, manifest).find(
          (asset) => asset.name === "build-provenance.sigstore.json",
        ).sha256,
      ).toBe(hash(retained));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe("publication authority", () => {
  it.each(["publish-npm", "publish-containers"])(
    "%s is a manual failure with no registry publication authority",
    (name) => {
      const definition = workflow(name);
      expect(Object.keys(definition.on)).toEqual(["workflow_dispatch"]);
      expect(definition.permissions).toEqual({});
      expect(definition.env).toBeUndefined();
      expect(Object.keys(definition.jobs)).toEqual(["retired"]);
      const job = definition.jobs.retired;
      expect(job.if).toBeUndefined();
      expect(job.environment).toBeUndefined();
      expect(job.permissions).toEqual({});
      expect(job.env).toBeUndefined();
      expect(job.uses).toBeUndefined();
      expect(job.steps).toHaveLength(1);
      expect(Object.keys(job.steps[0]).sort()).toEqual(["name", "run"]);
      expect(job.steps[0].run).toContain("::error::");
      expect(job.steps[0].run).toMatch(/^\s*exit 1\s*$/m);
      expect(JSON.stringify(definition)).not.toMatch(
        /secrets\.|publish-packages\.mjs|\b(?:npm|npm)\s+publish|\bdocker\s+(?:login|push|build)|docker\/(?:login|build-push)-action/,
      );
    },
  );

  it("limits the protected release credential to draft creation", () => {
    const definition = workflow("release-publish");
    const stage = definition.jobs.stage;
    expect(stage.environment.name).toBe("release");
    expect(definition.env.GH_TOKEN).toBe("${{ github.token }}");
    expect(stage.env?.GH_TOKEN).toBeUndefined();
    const protectedSteps = stage.steps.filter((step) =>
      JSON.stringify(step).includes("secrets.RELEASE_PUBLISH_TOKEN"),
    );
    expect(protectedSteps.map((step) => step.name)).toEqual([
      "Require the protected publication credential",
      "Create or resume the owned draft with exactly the allowed assets",
    ]);
    for (const step of protectedSteps) {
      expect(step.env).toEqual({
        GH_TOKEN: "${{ secrets.RELEASE_PUBLISH_TOKEN }}",
      });
    }
    const qualification = stage.steps.find(
      (step) =>
        step.name ===
        "Revalidate original build and every prerequisite receipt",
    );
    expect(qualification).toBeDefined();
    expect(qualification.env?.GH_TOKEN).toBeUndefined();
  });

  it("retains the upstream registry controls as prerequisites for a future integration", () => {
    const guide = readFileSync(
      new URL("../release/README.md", import.meta.url),
      "utf8",
    );
    expect(guide).toContain("publish-packages.mjs");
    expect(guide).toContain("shell-free");
    expect(guide).toContain("GHCR_PUBLISH_TOKEN");
    expect(guide).toContain("container-release");
    expect(guide).toMatch(/automatic Actions token write access/);
    expect(guide).toMatch(/immutable artifact inventory, qualification/);
    expect(guide).toContain("does not activate the retired workflow");
  });
});
