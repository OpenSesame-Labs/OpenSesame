import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inventory } from "./lib/candidate-model.mjs";
import { POLICY, hash } from "./lib/candidate-policy.mjs";

export const source = "a".repeat(40);
export const control = "b".repeat(40);
export const checksum = "1".repeat(64);

export function candidateIdentity(payloadDigest = checksum) {
  return {
    source_sha: source,
    candidate_id: `${source}-100-1`,
    run_id: "100",
    run_attempt: "1",
    artifact_id: "200",
    artifact_digest: checksum,
    payload_digest: payloadDigest,
  };
}

export function manifest({
  run = "100",
  producerPath = ".github/workflows/dev-nightly.yml",
  ciAttempt = "2",
} = {}) {
  return {
    format: "opensesame-candidate",
    schema_version: 1,
    source_sha: source,
    candidate_id: `${source}-${run}-1`,
    version: "1.2.3",
    producer: {
      run_id: run,
      run_attempt: "1",
      workflow_ref: `${POLICY.repository}/${producerPath}@refs/heads/main`,
      workflow_sha: control,
      recipe_path: ".github/workflows/candidate-build.yml",
    },
    source_ci: { run_id: "10", run_attempt: ciAttempt },
    payloads: [...inventory("1.2.3")].map(([path, [role, target]]) => ({
      path,
      role,
      target,
      sha256: hash(path),
      size: Buffer.byteLength(path),
    })),
  };
}

export async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "candidate-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
