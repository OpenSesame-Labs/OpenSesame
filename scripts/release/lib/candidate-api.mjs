import { setTimeout } from "node:timers/promises";
import {
  CI_RECIPE,
  POLICY,
  demand,
  hash,
  identifier,
  sha,
  timestamp,
} from "./candidate-policy.mjs";
import { REQUIRED_SECURITY_POLICY_FILES } from "./candidate-security-files.mjs";

// Security tools read these paths from the candidate checkout. Include both
// present files and future additions so an older candidate cannot qualify under
// a controller that reviews different ignore rules or scanner settings.
const SCANNER_CONFIG_NAMES = new Set([
  ".gitleaks.toml",
  ".gitleaksignore",
  ".osv-scanner.toml",
  ".semgrepignore",
  ".semgrep.yml",
  ".semgrep.yaml",
  ".gitignore",
  ".ignore",
  ".rgignore",
  "sgconfig.yml",
  "sgconfig.yaml",
  "deny.toml",
  "osv-scanner.toml",
]);

function scannerHelper(path, prefix) {
  return (
    path.startsWith(prefix) &&
    /\.(?:mjs|cjs|js|sh|py)$/.test(path) &&
    !path.includes(".test.")
  );
}

// These inputs can select build logic, compilers or dependencies executed by
// CodeQL. Bind candidate copies to the controller; equality is only a drift
// guard, not proof that compiled-language extraction is isolated.
function extractionBuildInput(path) {
  const parts = path.split("/");
  const name = parts.at(-1);
  return (
    ((path === "package.json" ||
      /^(?:apps|packages|examples|tests|tools)\//.test(path)) &&
      name === "package.json") ||
    [
      "Cargo.toml",
      "Cargo.lock",
      "go.mod",
      "go.sum",
      "go.work",
      "go.work.sum",
      "build.rs",
      ".npmrc",
      ".pnpmfile.cjs",
    ].includes(name) ||
    [
      "rust-toolchain.toml",
      "package-lock.json",
      "pnpm-workspace.yaml",
    ].includes(path) ||
    /(?:^|\/)gradle\.properties$/.test(path) ||
    /\.gradle(?:\.kts)?$/.test(name) ||
    parts.includes("buildSrc") ||
    path.startsWith("apps/android/android/gradle/") ||
    path.startsWith("apps/android/scripts/") ||
    path.startsWith("crates/authenticator-core/") ||
    (path.startsWith("packages/app-core/scripts/sops-oracle/") &&
      /\.(?:mjs|cjs|js|json)$/.test(name)) ||
    path === "tools/pwa-tailscale-native-http/source.json"
  );
}

function securityHelperPath(path) {
  return (
    scannerHelper(path, "scripts/test/live-turn/") ||
    (path.startsWith("tools/pwa-tailscale-native-http/") &&
      /\.(?:mjs|cjs|js|sh|py)$/.test(path)) ||
    (path.startsWith("scripts/security/") && !path.includes(".test."))
  );
}
function scannerPolicyPath(path) {
  const parts = path.split("/");
  const name = parts.at(-1);
  return (
    extractionBuildInput(path) ||
    SCANNER_CONFIG_NAMES.has(name) ||
    path.startsWith(".github/codeql/") ||
    parts.includes(".semgrep") ||
    (parts.includes(".cargo") &&
      ["audit.toml", "config", "config.toml"].includes(name)) ||
    path === "scripts/lib/audit-directory.sh" ||
    path === "scripts/lib/dependency-compatibility.test.mjs" ||
    path === "scripts/fuzz/jazzer-gate.sh" ||
    path === "scripts/lib/fuzz-directory.sh" ||
    path === "scripts/mtls/mtls-fixtures.sh" ||
    (path.startsWith("scripts/audit/") && !path.includes(".test.")) ||
    securityHelperPath(path)
  );
}

function formalProofPolicyPath(path) {
  return (
    path.startsWith("spec/formal/") ||
    (path.startsWith("scripts/test/auth-formal") && !path.includes(".test."))
  );
}

function isPolicyPath(path) {
  return (
    (path.startsWith(".github/workflows/") && /\.ya?ml$/.test(path)) ||
    (path.startsWith("scripts/release/") && !path.includes(".test.")) ||
    (/^scripts\/(?:ci\/|lib\/ci-)/.test(path) && !path.includes(".test.")) ||
    (path.startsWith("scripts/audit/") && path.endsWith("-gate.sh")) ||
    path.startsWith("tools/mutation/") ||
    path.startsWith("tools/security/") ||
    formalProofPolicyPath(path) ||
    scannerPolicyPath(path) ||
    path === "scripts/fuzz/fuzz-batch.sh" ||
    CI_RECIPE.includes(path)
  );
}

export function policyEntriesForTree(tree) {
  return [...tree]
    .filter(([path]) => isPolicyPath(path))
    .sort(([a], [b]) => a.localeCompare(b));
}

// GitHub builds a job list in about 10 seconds or answers 502. A weekly run
// that was started again has 76 jobs, and 100 per page is always too slow.
const JOBS_PER_PAGE = 30;
const READ_TRIES = 3;

export class GitHub {
  constructor(ctx, fetcher = fetch, retryDelayMs = 2000) {
    this.ctx = ctx;
    this.fetcher = fetcher;
    this.retryDelayMs = retryDelayMs;
    this.cache = new Map();
  }

  // Every request here is a read, so a gateway error or a dropped connection
  // can be tried again. Any other refusal or a rejected body never is.
  async get(path, options) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.read(path, options);
      } catch (error) {
        const passing = error.gateway || error instanceof TypeError;
        if (!passing || attempt === READ_TRIES) throw error;
        await setTimeout(this.retryDelayMs * attempt);
      }
    }
  }

  async read(path, { optional = false, binary = false } = {}) {
    demand(
      path.startsWith("/") &&
        !path.split("/").includes("..") &&
        !path.includes("\\"),
      "Invalid API path",
    );
    const response = await this.fetcher(
      `https://api.github.com/repos/${this.ctx.repository}${path}`,
      {
        headers: {
          Authorization: `Bearer ${this.ctx.token}`,
          Accept: binary
            ? "application/octet-stream"
            : "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(60000),
      },
    );
    if (optional && response.status === 404) return null;
    if ([502, 503, 504].includes(response.status))
      throw Object.assign(
        new Error(
          `GitHub request failed (${response.status}): ${path.split("?")[0]}`,
        ),
        { gateway: true },
      );
    demand(
      response.ok,
      `GitHub request failed (${response.status}): ${path.split("?")[0]}`,
    );
    if (binary) {
      demand(response.body, "Metadata asset body is missing");
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        demand(size <= 2 * 1024 * 1024, "Metadata asset is too large");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }
    return response.json();
  }

  async pages(path, key, size = 100) {
    const all = [];
    for (let page = 1; page <= POLICY.page_limit; page++) {
      const data = await this.get(
        `${path}${path.includes("?") ? "&" : "?"}per_page=${size}&page=${page}`,
      );
      const items = key ? data[key] : data;
      demand(Array.isArray(items), "Invalid paginated API response");
      all.push(...items);
      if (items.length < size) return all;
    }
    throw new Error(
      "Selection is incomplete: API pagination safety limit reached",
    );
  }

  async attempt(id, attempt) {
    return this.get(
      `/actions/runs/${identifier(id)}/attempts/${identifier(attempt)}`,
    );
  }

  async jobs(id, attempt) {
    return this.pages(
      `/actions/runs/${identifier(id)}/attempts/${identifier(attempt)}/jobs`,
      "jobs",
      JOBS_PER_PAGE,
    );
  }

  async ancestor(older, newer) {
    sha(older);
    sha(newer);
    if (older === newer) return true;
    const key = `${older}...${newer}`;
    if (!this.cache.has(key))
      this.cache.set(
        key,
        this.get(`/compare/${key}`).then(
          (result) =>
            result.base_commit?.sha === older &&
            ["ahead", "identical"].includes(result.status),
        ),
      );
    return this.cache.get(key);
  }

  async main() {
    return (await this.get("/git/ref/heads/main")).object.sha;
  }

  async compatibleCi(sourceSha) {
    return this.compatiblePolicy(sourceSha);
  }

  async tree(ref) {
    const key = `tree:${ref}`;
    if (!this.cache.has(key))
      this.cache.set(
        key,
        this.get(`/git/trees/${ref}?recursive=1`).then((data) => {
          demand(
            !data.truncated && Array.isArray(data.tree),
            "Incomplete Git tree cannot establish policy compatibility",
          );
          const blobs = data.tree.filter((item) => item.type === "blob");
          for (const item of blobs) {
            if (isPolicyPath(item.path))
              demand(
                ["100644", "100755"].includes(item.mode) &&
                  /^[a-f0-9]{40}$/.test(item.sha),
                `Invalid policy file mode or digest: ${item.path}`,
              );
          }
          // Git blob IDs do not include file mode. Preserve it so an
          // executable or symlink change cannot inherit prior qualification.
          return new Map(
            blobs.map((item) => [item.path, `${item.mode}:${item.sha}`]),
          );
        }),
      );
    return this.cache.get(key);
  }

  async policyEntries() {
    const tree = await this.tree(this.ctx.workflowSha);
    const entries = policyEntriesForTree(tree);
    for (const path of [...CI_RECIPE, ...REQUIRED_SECURITY_POLICY_FILES])
      demand(tree.has(path), `Current policy is incomplete: ${path}`);
    demand(
      entries.length >= 12,
      "Qualification policy inventory is incomplete",
    );
    return entries;
  }

  async compatiblePolicy(sourceSha) {
    const tree = await this.tree(sourceSha);
    return (
      JSON.stringify(await this.policyEntries()) ===
      JSON.stringify(policyEntriesForTree(tree))
    );
  }

  async policyHash() {
    return hash(
      JSON.stringify({ policy: POLICY, files: await this.policyEntries() }),
    );
  }
}

export function assertRun(
  run,
  ctx,
  { paths, events, sourceSha, completed = true, attempt } = {},
) {
  demand(
    run.repository?.full_name === ctx.repository &&
      run.head_repository?.full_name === ctx.repository,
    "Workflow repository/fork origin mismatch",
  );
  demand(run.head_branch === "main", "Workflow did not run against main");
  demand(
    paths.includes(run.path?.split("@")[0]),
    "Workflow path is not trusted",
  );
  demand(events.includes(run.event), "Workflow event is not trusted");
  if (sourceSha)
    demand(run.head_sha === sourceSha, "Workflow source SHA mismatch");
  if (attempt)
    demand(
      String(run.run_attempt) === String(attempt),
      "Workflow attempt mismatch",
    );
  if (completed)
    demand(
      run.status === "completed" && run.conclusion === "success",
      "Workflow attempt did not succeed",
    );
}

export function successfulGate(jobs, name) {
  const matches = jobs.filter(
    (job) => job.name === name || job.name.endsWith(` / ${name}`),
  );
  demand(matches.length === 1, `Expected one unambiguous gate: ${name}`);
  const job = matches[0];
  demand(
    job.status === "completed" && job.conclusion === "success",
    `Required gate did not succeed: ${name}`,
  );
  demand(
    job.completed_at &&
      timestamp(job.completed_at) >= timestamp(job.started_at),
    "Invalid gate completion time",
  );
  return job;
}

export async function sourceCi(
  api,
  sourceSha,
  runId,
  attempt,
  { compatible = true } = {},
) {
  const run = await api.attempt(runId, attempt);
  assertRun(run, api.ctx, {
    paths: [POLICY.ci_path],
    events: ["push"],
    sourceSha,
    attempt,
  });
  const jobs = await api.jobs(runId, attempt);
  for (const name of ["TypeScript", "Bundle budgets", "Rust"])
    successfulGate(jobs, name);
  demand(
    await api.ancestor(sourceSha, await api.main()),
    "Source is no longer on main",
  );
  if (compatible)
    demand(
      await api.compatibleCi(sourceSha),
      "Source CI recipe is incompatible with current policy",
    );
  return run;
}
