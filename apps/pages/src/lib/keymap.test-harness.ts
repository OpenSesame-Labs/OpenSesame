/**
 * The doubles and key-press helpers the keymap coverage suite drives the
 * handler with.
 *
 * Split out of `keymap.coverage.test.ts` when that file crossed the
 * module-size budget (ADR 0093). A suite owns its own lifecycle hooks; this
 * owns only the listing doubles and how a keydown is synthesised. Test
 * support: never imported by the app.
 */

import { registerLegacyShellData } from "@opensesame/app-core/lib/contributions.test-support.js";
import { onTestFinished, vi } from "vitest";
import {
  type ListingMotion,
  type VaultKeymapTarget,
  createKeymapHandler,
  registerRailKeymap,
  registerVaultKeymap,
} from "./keymap.js";

/**
 * The `g` jumps past `v` and `s` are contributions, so a suite that
 * characterizes the shell a whole plan draws registers the full set once.
 * SURFACE-09's core-only behaviour is asserted in `keymap.test.ts`.
 */
export function registerShellJumps(): () => void {
  return registerLegacyShellData();
}

/** Between cases: no rows left in the document, no fake clock left running. */
export function resetKeymapDom(): void {
  document.body.replaceChildren();
  vi.useRealTimers();
}

export function vault(
  overrides: Partial<VaultKeymapTarget> = {},
): VaultKeymapTarget {
  return {
    ...rail(),
    search: vi.fn(),
    closeSearch: vi.fn(),
    copySecret: vi.fn(),
    copyUsername: vi.fn(),
    edit: vi.fn(),
    trash: vi.fn(),
    create: vi.fn(),
    favorite: vi.fn(),
    share: vi.fn(),
    ...overrides,
  };
}
export function rail(): ListingMotion {
  return {
    next: vi.fn(),
    previous: vi.fn(),
    first: vi.fn(),
    last: vi.fn(),
    enter: vi.fn(),
    parent: vi.fn(),
    activate: vi.fn(),
    page: vi.fn(),
    edge: vi.fn(),
    focus: vi.fn(),
    toIndex: vi.fn(),
  };
}
export function shifted(key: string): boolean {
  return key.length === 1 && key !== key.toLowerCase()
    ? true
    : key === "$" || key === "?";
}
export function press(
  handler: (event: KeyboardEvent) => void,
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  return targeted(handler, key, null, init);
}

export function rowIn(className: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = className;
  const row = document.createElement("div");
  wrap.append(row);
  document.body.append(wrap);
  return row;
}

export function targeted(
  handler: (event: KeyboardEvent) => void,
  key: string,
  target: EventTarget | null,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    cancelable: true,
    shiftKey: init.shiftKey ?? shifted(key),
    ...init,
  });
  if (target) Object.defineProperty(event, "target", { value: target });
  handler(event);
  return event;
}

export function shortcuts() {
  const navigate = vi.fn();
  const showHelp = vi.fn();
  const handler = createKeymapHandler({ navigate, showHelp });
  const key = (name: string, init?: KeyboardEventInit) =>
    press(handler, name, init);
  const type = (keys: string) => {
    for (const char of keys) key(char);
  };
  return { navigate, showHelp, handler, key, type };
}

export function listing(tree = vault()) {
  onTestFinished(registerVaultKeymap(tree));
  return { tree, ...shortcuts() };
}

export function railListing(tree = rail()) {
  onTestFinished(registerRailKeymap(tree));
  return { tree, ...shortcuts() };
}

export function withRail(tree = vault()) {
  const nav = rail();
  onTestFinished(registerRailKeymap(nav));
  return { ...listing(tree), rail: nav };
}

export function railRow() {
  const nav = document.createElement("nav");
  nav.className = "railtree";
  const row = document.createElement("a");
  nav.append(row);
  document.body.append(nav);
  return row;
}
