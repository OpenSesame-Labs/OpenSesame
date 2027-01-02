/** Test-only keymap inputs, listing doubles and keyboard event helpers. */

import { registerLegacyShellData } from "@opensesame/app-core/lib/contributions.test-support.js";
import type { KeymapConfig } from "@opensesame/app-core/lib/keymap/config.js";
import { saveKeymap } from "@opensesame/app-core/lib/keymap/store.js";
import { overlapCast } from "@opensesame/os-domain";
import { expect, onTestFinished, vi } from "vitest";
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

export function keymap(partial: Partial<KeymapConfig>): void {
  const saved = saveKeymap({
    bindings: {},
    macros: {},
    singleKeys: true,
    ...partial,
  });
  expect(saved.ok).toBe(true);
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

/** Record actions reaching the vault below a tutorial overlay. */
export function recordingVault(
  record: (name: string) => () => void,
): VaultKeymapTarget {
  return {
    next: record("next"),
    previous: record("previous"),
    first: record("first"),
    last: record("last"),
    enter: record("enter"),
    parent: record("parent"),
    activate: record("activate"),
    search: record("search"),
    closeSearch: record("closeSearch"),
    copySecret: record("copySecret"),
    copyUsername: record("copyUsername"),
    edit: record("edit"),
    trash: record("trash"),
    create: record("create"),
    favorite: record("favorite"),
    share: record("share"),
  };
}

export type Finger = { id: number; x: number; y: number; target: EventTarget };

export function touchEvent(
  type: string,
  fingers: readonly Finger[],
  changed: readonly Finger[],
  cancelable = true,
): TouchEvent {
  const event = new Event(type, { bubbles: true, cancelable });
  const list = (items: readonly Finger[]) =>
    items.map((f) => ({
      identifier: f.id,
      clientX: f.x,
      clientY: f.y,
      target: f.target,
    }));
  Object.defineProperty(event, "touches", { value: list(fingers) });
  Object.defineProperty(event, "changedTouches", { value: list(changed) });
  // jsdom has no Touch constructor; the handlers read only `touches` and
  // `changedTouches`, which this defines.
  return overlapCast<Event, TouchEvent>(event);
}
