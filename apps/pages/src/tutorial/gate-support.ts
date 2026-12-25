import type { SupportController } from "./session.js";

/**
 * The gate draws its support controller beside the screen, not around it, so
 * the unlock form cannot see that controller through context. The idle guide
 * has to talk to the controller whose route is the ceremony (`/unlock/form`
 * or `/unlock/passkey`), which is this one.
 */
let current: SupportController | null = null;
const listeners = new Set<() => void>();

export function registerGateSupport(
  controller: SupportController | null,
): void {
  current = controller;
  for (const listener of [...listeners]) listener();
}

export function subscribeGateSupport(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getGateSupport(): SupportController | null {
  return current;
}
