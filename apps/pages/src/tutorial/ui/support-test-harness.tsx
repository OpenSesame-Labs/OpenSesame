/**
 * How a support suite mounts the panel and drives it.
 *
 * Split out of `support.test.tsx` when that file crossed the module-size
 * budget (ADR 0093). `support-test-engine.ts` beside it owns the engine; this
 * owns the seams, the render, and the panel's affordances. A suite calls
 * `resetSupport()` from its own `afterEach`. Test support: never imported by
 * the app.
 */

import { registerTutorialRealm } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import type { FakeSupportAgent } from "@opensesame/support-agent";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeAll, expect } from "vitest";
import {
  SupportProvider,
  type SupportTransport,
  supportSessionSeams,
} from "../session.js";
import { SupportLauncher } from "./SupportLauncher.js";
import { buildEngine } from "./support-test-engine.js";

const original = { ...supportSessionSeams };

// The panel is `lazy()` behind the launcher. Its first open in a file was a
// cold import of the panel's module graph, raced against the one second
// `findByRole("dialog")` allows; the suite pays for it once, here, instead.
beforeAll(async () => {
  await import("./SupportPanel.js");
});

// The identity help these answers cite belongs to the identity capability;
// a panel on a deployment without it has nothing written to draw from.
let revokeRealm: (() => void) | null = null;
let cleared = 0;
const lockHandlers = new Set<() => void>();

/** How many times the session cleared the overlay's targets. */
export function clearedCount(): number {
  return cleared;
}

/**
 * The two seams every mount shares: the lock feed the panel subscribes to,
 * and the target clearing it does on the way out. A suite that supplies its
 * own `loadEngine` spreads these beside it.
 */
export function supportLifecycleSeams() {
  return {
    onLock: (handler: () => void) => {
      lockHandlers.add(handler);
      return () => lockHandlers.delete(handler);
    },
    clearTargets: () => {
      cleared += 1;
    },
  };
}

/** Render the launcher with whatever seams the suite has already installed. */
export function renderLauncher(route = "/vault") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <SupportProvider>
        <SupportLauncher />
      </SupportProvider>
    </MemoryRouter>,
  );
}

export function mount(
  agent: FakeSupportAgent,
  transport: SupportTransport = "on-device",
  warning: string | null = null,
  route = "/vault",
) {
  revokeRealm?.();
  revokeRealm = registerTutorialRealm();
  const built = buildEngine(agent, transport, warning);
  Object.assign(supportSessionSeams, {
    loadEngine: () => Promise.resolve(built),
    ...supportLifecycleSeams(),
  });
  return { ...renderLauncher(route), engine: built };
}

export function lockTheVault(): void {
  for (const handler of [...lockHandlers]) handler();
}

export async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  const affordance = screen.getByRole("button", { name: "Support" });
  await user.click(affordance);
  const panel = await screen.findByRole("dialog", {
    name: "Support",
    busy: false,
  });
  await waitFor(() =>
    expect(panel.contains(document.activeElement)).toBe(true),
  );
  return { affordance, panel };
}

export function waitForPanelToClose() {
  return waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Support" })).toBeNull(),
  );
}

/**
 * The composer field, typed so `disabled` can be read without a cast.
 *
 * Its accessible name is the verb it carries: "Ask about this screen" with a
 * model ready, "Search the written help" with nothing to answer. One field,
 * two verbs — a suite that wants it regardless asks for either.
 */
export function composer(): Promise<HTMLInputElement> {
  // One query for either verb. Trying one label and falling back to the other
  // on a miss waited out the whole timeout whenever the field carried the
  // second, which is every time no model is ready.
  return screen.findByLabelText<HTMLInputElement>(
    /^(Ask about this screen|Search the written help)$/,
  );
}

/**
 * Bring the written-help questions forward. A fresh panel opens on the
 * Tutorials tab (the tour is the primary road), so a suite about the
 * questions list makes the same one tap a person would.
 */
export async function showQuestions(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  const tab = screen.getByRole("tab", { name: /^(Ask|Search)$/ });
  if (tab.getAttribute("aria-selected") !== "true") await user.click(tab);
}

export async function ask(
  user: ReturnType<typeof userEvent.setup>,
  question: string,
): Promise<void> {
  const field = await composer();
  await waitFor(() => expect(field.disabled).toBe(false));
  await user.type(field, question);
  await user.click(screen.getByRole("button", { name: "Ask" }));
}

/** One teardown for a support suite: the render, the realm and the seams. */
export function resetSupport(): void {
  cleanup();
  revokeRealm?.();
  revokeRealm = null;
  Object.assign(supportSessionSeams, original);
  lockHandlers.clear();
  cleared = 0;
}
