/**
 * Keeping the browser's model context in step with the plan.
 *
 * Two halves, because the two scopes need different things. Boot tools
 * (status, navigate, health) live for as long as the app is mounted and
 * need only the router seam, so they are a `background-job` under the
 * lease. Session tools exist only between unlock and lock and are filtered
 * by the route the person is on, so they are bound from the shell wrapper
 * in `SessionTools.tsx`, which is mounted exactly when the vault is open.
 *
 * Both register the *contributed* set, kept only where the plan approves
 * the operation a tool is owned by (`approvedTool`), and both re-register when
 * that set or the plan changes, so approving or disabling another
 * capability mid-session is reflected without a reload.
 */

import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import {
  contributionsSnapshot,
  subscribeContributions,
} from "@opensesame/app-core/lib/contributions.js";
import {
  navigationTool,
  webmcpNavigationSeam,
} from "@opensesame/app-core/webmcp/navigation.js";
import type { WebMcpToolSpec } from "@opensesame/webmcp";
import { readOperationIds } from "../ports-b.js";
import { type WebMcpScope, registerWebMcpScope } from "./registrar.js";

/** The scope a tagged tool registers under, or null when it names none. */
function scopeOf(tool: WebMcpToolSpec): WebMcpScope | null {
  if (!("scope" in tool)) return null;
  return tool.scope === "boot" || tool.scope === "session" ? tool.scope : null;
}

/**
 * A tool the plan covers: the operation it is owned by — the first it names
 * — is approved. The rest are the registry capabilities the same tool also
 * serves (ADR 0065 parity), which may belong to capabilities this
 * installation never chose, so they neither admit nor hide it. An untagged
 * tool names none and is never exposed, so a withdrawn operation — an
 * operator may withdraw even an always-on capability (ADR 0142) — takes its
 * tool off the page.
 */
export function approvedTool(
  tool: WebMcpToolSpec,
  approved: readonly string[],
): boolean {
  const owner = readOperationIds(tool)?.[0];
  return owner !== undefined && approved.includes(owner);
}

/** Contributed tools of one scope the plan approves, in the registry's order. */
export function contributedTools(scope: WebMcpScope): WebMcpToolSpec[] {
  const approved =
    compositionStore.getSnapshot().plan?.approvedOperations ?? [];
  // Tagging the boot tool takes a snapshot of its schema. Re-read the
  // destination list here so later activations reach the browser too.
  return contributionsSnapshot("webmcp-tool")
    .filter((tool) => scopeOf(tool) === scope && approvedTool(tool, approved))
    .map((tool) =>
      tool.name === navigationTool.name
        ? { ...tool, inputSchema: navigationTool.inputSchema }
        : tool,
    );
}

/** A stable identity for a tool set, so a re-register only happens on change. */
export function toolSetKey(tools: readonly WebMcpToolSpec[]): string {
  return tools
    .map((tool) =>
      tool.name === navigationTool.name
        ? JSON.stringify([tool.name, tool.inputSchema])
        : tool.name,
    )
    .join("\u0000");
}

/**
 * Hold `scope` registered with whatever `select` currently yields, until
 * `signal` aborts. Returns nothing: the signal is the only way out, which
 * is what keeps a disabled capability from leaving tools on the page.
 */
export function holdScope(
  scope: WebMcpScope,
  select: () => WebMcpToolSpec[],
  signal: AbortSignal,
): void {
  if (signal.aborted) return;
  let unregister: (() => void) | null = null;
  let key: string | null = null;
  let request: AbortController | null = null;

  const sync = () => {
    if (signal.aborted) return;
    const tools = select();
    const next = toolSetKey(tools);
    if (next === key) return;
    key = next;
    unregister?.();
    unregister = null;
    // A schema change during SDK loading must prevent the old registration
    // itself, before it has a chance to claim the new registration's names.
    request?.abort();
    if (tools.length === 0) return;
    request = new AbortController();
    const current = request.signal;
    void registerWebMcpScope(scope, tools, current).then(
      (off) => {
        // A later sync (or the abort) won the race: drop this registration
        // rather than leaving two of the same names on the page.
        if (current.aborted) off();
        else unregister = off;
      },
      () => {
        // No model context, or an SDK that refused to load: the page is
        // unchanged, which is what a browser without WebMCP already sees.
        if (!current.aborted) key = null;
      },
    );
  };

  const stopContributions = subscribeContributions(sync);
  // A plan change can withdraw an operation without touching the registry.
  const stopPlan = compositionStore.subscribe(sync);
  signal.addEventListener(
    "abort",
    () => {
      stopContributions();
      stopPlan();
      request?.abort();
      unregister?.();
      unregister = null;
    },
    { once: true },
  );
  sync();
}

/**
 * The boot job: point the navigation seam at the router this activation was
 * given, then hold the boot scope. Without the `navigate` port the seam
 * keeps its throwing default (`router_unavailable`) — which is what the
 * tools reported before, not a silent no-op.
 */
export function startBootTools(
  signal: AbortSignal,
  navigate?: (to: string) => void,
): void {
  if (signal.aborted) return;
  if (navigate) {
    const previous = webmcpNavigationSeam.navigate;
    webmcpNavigationSeam.navigate = navigate;
    signal.addEventListener(
      "abort",
      () => {
        webmcpNavigationSeam.navigate = previous;
      },
      { once: true },
    );
  }
  holdScope("boot", () => contributedTools("boot"), signal);
}
