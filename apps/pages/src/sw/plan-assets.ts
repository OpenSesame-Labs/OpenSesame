/**
 * Save an approved plan's assets for offline use (PWA-05, PWA-07, PWA-09).
 *
 * The page names module ids; this module turns them into files through the
 * release's `capability-graph.json`, downloads those files — and only those —
 * into a staging cache, and moves them into the release cache only once every
 * one of them arrived. A download that comes up short leaves both the
 * previous release's cache and whatever the current release already holds
 * exactly as they were, and says how many files are missing. A storage
 * refusal (quota) is reported, never thrown.
 */

import { type BoundaryValue, overlapCast } from "@opensesame/os-domain";
import { type WorkerContext, controlledSender } from "./context.js";
import {
  type CapabilityGraph,
  parseCapabilityGraph,
  resolvePlanAssets,
} from "./graph.js";
import {
  type PlanAssetsMessage,
  type PlanRejectReason,
  type WorkerToPageMessage,
  parsePlanAssets,
} from "./messages.js";

export const GRAPH_FILE = "capability-graph.json";

type StageOutcome =
  | Readonly<{ kind: "complete" }>
  | Readonly<{ kind: "partial"; missing: number }>
  | Readonly<{ kind: "storage-unavailable" }>;

function isQuotaError(error: BoundaryValue | Error): boolean {
  // SAFETY: a DOMException or Error carries `name`; anything else reads
  // undefined and is not a quota refusal.
  const named: { name?: string } = overlapCast(error);
  return named.name === "QuotaExceededError";
}

function post(client: Client, message: WorkerToPageMessage): void {
  try {
    client.postMessage(message);
  } catch {
    // The window went away; there is nobody to tell.
  }
}

/**
 * A redirect is not an asset. The cache key is the graph-listed URL, so a
 * response whose final URL differs (or leaves this origin) must never be
 * stored under it: `asset()` would later serve it as a first-party script.
 */
function responseIsTheRequestedAsset(
  ctx: WorkerContext,
  response: Response,
  requested: string,
): boolean {
  if (response.type === "opaque") return false;
  if (response.redirected && response.url === "") return false;
  if (response.url === "") return true;
  try {
    const final = new URL(response.url);
    const expected = new URL(requested);
    return (
      final.origin === new URL(ctx.scopeUrl).origin &&
      final.pathname === expected.pathname &&
      final.search === expected.search
    );
  } catch {
    return false;
  }
}

async function readGraph(ctx: WorkerContext): Promise<CapabilityGraph | null> {
  const url = new URL(GRAPH_FILE, ctx.scopeUrl).href;
  const cache = await ctx.caches.open(ctx.releaseCacheName);
  // The graph describes this release's hashed chunks. A plan change needs a
  // new traversal, but the same graph, even after the worker restarts.
  try {
    const cached = await cache.match(url);
    if (cached?.ok && responseIsTheRequestedAsset(ctx, cached, url)) {
      const graph = parseCapabilityGraph(await cached.json());
      if (graph) return graph;
    }
  } catch {
    // Repair an unreadable entry from the deployment.
  }
  try {
    const response = await ctx.fetch(new Request(url, { redirect: "error" }));
    if (!response.ok || !responseIsTheRequestedAsset(ctx, response, url))
      return null;
    const graph = parseCapabilityGraph(await response.clone().json());
    if (graph) await cache.put(url, response).catch(() => undefined);
    return graph;
  } catch {
    return null;
  }
}

async function alreadySaved(release: Cache, url: string): Promise<boolean> {
  try {
    return (await release.match(url)) !== undefined;
  } catch {
    return false;
  }
}

/** Order only the approved files. Static shell imports precede lazy features. */
export function offlineTiers(graph: CapabilityGraph, files: readonly string[]) {
  const initial = new Set(graph.shellAssets);
  const byFile = new Map(graph.chunks.map((chunk) => [chunk.file, chunk]));
  for (const chunk of graph.chunks) {
    if (chunk.isEntry && chunk.core) initial.add(chunk.file);
  }
  for (const file of initial) {
    const chunk = byFile.get(file);
    if (!chunk) continue;
    for (const asset of [...chunk.imports, ...chunk.css, ...chunk.assets]) {
      initial.add(asset);
    }
  }
  return [
    files.filter((file) => initial.has(file)),
    files.filter((file) => !initial.has(file)),
  ];
}

async function stageOne(
  ctx: WorkerContext,
  release: Cache,
  staging: Cache,
  file: string,
) {
  const url = new URL(file, ctx.scopeUrl).href;
  if (await alreadySaved(release, url)) return;
  const response = await ctx.fetch(
    new Request(url, { redirect: "error", priority: "low" }),
  );
  if (!response.ok || !responseIsTheRequestedAsset(ctx, response, url))
    return null;
  await staging.put(url, response);
  return url;
}

function* offlineBatches(tiers: string[][]) {
  const width = 3;
  for (const tier of tiers) {
    for (let start = 0; start < tier.length; start += width) {
      yield tier.slice(start, start + width);
    }
  }
}

async function stageFiles(
  ctx: WorkerContext,
  tiers: string[][],
): Promise<StageOutcome> {
  const release = await ctx.caches.open(ctx.releaseCacheName);
  const staging = await ctx.caches.open(ctx.stagingCacheName);
  let missing = 0;
  const staged: string[] = [];
  // Bound memory and leave capacity for foreground requests. Join every
  // in-flight write before reporting quota failure and deleting staging.
  for (const batch of offlineBatches(tiers)) {
    const results = await Promise.allSettled(
      batch.map((file) => stageOne(ctx, release, staging, file)),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        if (isQuotaError(overlapCast(result.reason)))
          return { kind: "storage-unavailable" };
        missing++;
      } else if (result.value === null) missing++;
      else if (result.value) staged.push(result.value);
    }
  }
  if (missing > 0) return { kind: "partial", missing };
  for (const url of staged) {
    const response = await staging.match(url);
    if (!response) return { kind: "partial", missing: 1 };
    try {
      await release.put(url, response);
    } catch (error) {
      if (isQuotaError(overlapCast(error)))
        return { kind: "storage-unavailable" };
      return { kind: "partial", missing: 1 };
    }
  }
  return { kind: "complete" };
}

async function runPlan(
  ctx: WorkerContext,
  client: Client,
  plan: PlanAssetsMessage,
): Promise<void> {
  const graph = await readGraph(ctx);
  if (!graph)
    return post(client, { type: "PLAN_REJECTED", reason: "graph-unavailable" });
  const resolved = resolvePlanAssets(graph, plan.moduleIds);
  if (!resolved.ok)
    return post(client, { type: "PLAN_REJECTED", reason: "unknown-module" });
  let outcome: StageOutcome;
  try {
    outcome = await stageFiles(ctx, offlineTiers(graph, resolved.files));
  } catch (error) {
    outcome = isQuotaError(overlapCast(error))
      ? { kind: "storage-unavailable" }
      : { kind: "partial", missing: resolved.files.length };
  } finally {
    await ctx.caches.delete(ctx.stagingCacheName).catch(() => false);
  }
  const identity = { releaseId: ctx.releaseId, planDigest: plan.planDigest };
  if (outcome.kind === "complete")
    post(client, { type: "OFFLINE_READY", ...identity });
  else if (outcome.kind === "partial")
    post(client, {
      type: "OFFLINE_PARTIAL",
      ...identity,
      missing: outcome.missing,
    });
  else post(client, { type: "OFFLINE_STORAGE_UNAVAILABLE", ...identity });
}

/** One plan at a time per worker; a second request waits for the first. */
export class PlanCoordinator {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly ctx: WorkerContext) {}

  /**
   * Admit a `PLAN_ASSETS` message. The sender is checked before the payload
   * is even parsed: a message from anything but a controlled same-scope
   * window is dropped without a reply, a fetch or a delete.
   */
  async handle(event: ExtendableMessageEvent): Promise<void> {
    const client = await controlledSender(this.ctx, event.source);
    if (!client) return;
    const parsed = parsePlanAssets(event.data);
    if (!parsed.ok) return this.reject(client, parsed.reason);
    if (parsed.message.releaseId !== this.ctx.releaseId)
      return this.reject(client, "release-mismatch");
    const run = this.queue.then(() =>
      runPlan(this.ctx, client, parsed.message),
    );
    this.queue = run.catch(() => undefined);
    return run;
  }

  private reject(client: Client, reason: PlanRejectReason): void {
    post(client, { type: "PLAN_REJECTED", reason });
  }
}
