#!/usr/bin/env node
/**
 * Smoke-check local images when docker is installed.
 * Named images require Docker.
 *
 *   node scripts/ci/oci-image-smoke.mjs cli:local web-pwa:local
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Image name without registry, tag, or digest. */
export function imageLeaf(reference) {
  const withoutDigest = reference.split("@")[0] ?? reference;
  const base = withoutDigest.split("/").pop() ?? withoutDigest;
  return base.split(":")[0] ?? base;
}

/** How to probe one image. */
export function probePlan(reference) {
  const leaf = imageLeaf(reference);
  if (leaf === "web-pwa") {
    return { kind: "http", port: 5180, path: "/", loopback: false };
  }
  if (leaf === "control-plane") {
    return {
      kind: "http",
      port: 8788,
      path: "/v1/health/live",
      loopback: true,
    };
  }
  return { kind: "version" };
}

export function dockerReady() {
  const ran = spawnSync("docker", ["version"], { encoding: "utf8" });
  return ran.status === 0;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  return 1;
}

function probeVersion(reference) {
  const ran = spawnSync("docker", ["run", "--rm", reference, "--version"], {
    encoding: "utf8",
  });
  if (ran.status !== 0) {
    return fail(
      `oci-image-smoke: ${reference} --version failed\n${ran.stderr || ran.stdout}`,
    );
  }
  process.stdout.write(ran.stdout);
  return 0;
}

function hostPort(mapping) {
  const line = mapping
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  const port = line?.split(":").pop() ?? "";
  return /^\d+$/u.test(port) ? port : undefined;
}

function answersOk(port, path) {
  const ran = spawnSync(
    process.execPath,
    [
      "-e",
      `fetch(${JSON.stringify(`http://127.0.0.1:${port}${path}`)}).then((response)=>process.exit(response.status===200?0:1)).catch(()=>process.exit(1))`,
    ],
    { encoding: "utf8" },
  );
  return ran.status === 0;
}

/** Asked from inside a container that has no external interfaces. */
function answersInside(id, plan) {
  const url = `http://127.0.0.1:${plan.port}${plan.path}`;
  const check = `for (let i = 0; i < 60; i++) {
        const response = await fetch(process.argv[1], {signal: AbortSignal.timeout(1000)}).catch(() => undefined);
        if (response?.status === 200) process.exit(0);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      process.exit(1);`;
  const result = spawnSync(
    "docker",
    ["exec", id, "node", "--input-type=module", "-e", check, url],
    { encoding: "utf8", timeout: 35000 },
  );
  return result.status === 0;
}

/** Asked from this machine, through the port Docker published. */
function answersOnHost(id, plan) {
  const mapped = spawnSync("docker", ["port", id, `${plan.port}/tcp`], {
    encoding: "utf8",
  });
  const port = hostPort(mapped.stdout);
  if (port === undefined) return false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    spawnSync("sleep", ["0.5"]);
    if (answersOk(port, plan.path)) return true;
  }
  return false;
}

function probeHttp(reference, plan) {
  // Development defaults stay confined to a container with no external interfaces.
  const networking = plan.loopback
    ? [
        "--network=none",
        "-e",
        "OPENSESAME_CONTROL_PLANE_HOST=127.0.0.1",
        "-e",
        "OPENSESAME_ALLOW_NONLOCAL=0",
        "-e",
        "OPENSESAME_ALLOW_DEV_DEFAULTS=1",
      ]
    : ["-p", `127.0.0.1::${plan.port}`];
  const started = spawnSync("docker", ["run", "-d", ...networking, reference], {
    encoding: "utf8",
  });
  if (started.status !== 0) {
    return fail(
      started.stderr || `oci-image-smoke: ${reference} did not start`,
    );
  }
  const id = started.stdout.trim();
  try {
    const answers = plan.loopback ? answersInside : answersOnHost;
    if (answers(id, plan)) {
      process.stdout.write(`oci-image-smoke: ${reference} HTTP 200\n`);
      return 0;
    }
    return fail(`oci-image-smoke: ${reference} did not answer 200`);
  } finally {
    spawnSync("docker", ["rm", "-f", id], { encoding: "utf8" });
  }
}

export function smokeImages(references) {
  if (references.length === 0) {
    process.stdout.write("oci-image-smoke: no image arguments, skip\n");
    return 0;
  }
  if (!dockerReady()) return fail("oci-image-smoke: docker unavailable");
  for (const reference of references) {
    const plan = probePlan(reference);
    const status =
      plan.kind === "version"
        ? probeVersion(reference)
        : probeHttp(reference, plan);
    if (status !== 0) return status;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = smokeImages(process.argv.slice(2));
}
