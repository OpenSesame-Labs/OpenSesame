/**
 * Semantic targets resolve only through registered refs. Models see the
 * authored description and presence, never the element or form readiness.
 */

import type { GuideTargetId, GuideWaitEvent } from "@opensesame/guide-lang";
import type {
  SupportTargetDescription,
  SupportTargetRole,
} from "@opensesame/support-agent";
import { mergedGuideTargets } from "./catalog.js";
import { inDevelopment } from "./dev.js";
import { type GuideRouteId, scopeApplies } from "./routes.js";
import {
  hasVisibleTarget,
  pointableTarget,
  revealVisibleTarget,
} from "./visible-target.js";

export type GuideTargetDescriptor = {
  readonly id: GuideTargetId;
  /**
   * Authored, checked-in prose. Never a user-created label — no vault item
   * name, folder name, account address or connection title may appear here.
   */
  readonly description: string;
  readonly role: SupportTargetRole;
  /** Routes the control can appear on. Empty means "anywhere in the shell". */
  readonly routes: readonly GuideRouteId[];
  /** The ADR-0065 capability this control exercises, when it exercises one. */
  readonly capabilityId: string | null;
  /** A private state marker for authored guides; never include it in model context. */
  readonly authoredOnly?: boolean;
};

type MountedTarget = {
  readonly ready: boolean;
  readonly descriptor: GuideTargetDescriptor;
  readonly element: HTMLElement;
  readonly detach: () => void;
};

type ActivationListener = () => void;

/**
 * The attribute a bound element carries, a space-separated list of the target
 * ids it answers to. Nothing in the app reads it: resolution is the registry's
 * and only the registry's. It exists so a real-browser run can ask the page
 * which element an id stands for, instead of trusting the ring a tour drew.
 */
export const GUIDE_TARGETS_ATTRIBUTE = "data-guide-targets";

function markBound(element: HTMLElement, id: GuideTargetId): void {
  const held = (element.getAttribute(GUIDE_TARGETS_ATTRIBUTE) ?? "")
    .split(" ")
    .filter(Boolean);
  if (!held.includes(id)) {
    element.setAttribute(GUIDE_TARGETS_ATTRIBUTE, [...held, id].join(" "));
  }
}

function markUnbound(element: HTMLElement, id: GuideTargetId): void {
  const left = (element.getAttribute(GUIDE_TARGETS_ATTRIBUTE) ?? "")
    .split(" ")
    .filter((held) => held !== "" && held !== id);
  if (left.length === 0) element.removeAttribute(GUIDE_TARGETS_ATTRIBUTE);
  else element.setAttribute(GUIDE_TARGETS_ATTRIBUTE, left.join(" "));
}

const descriptorsById = new Map<GuideTargetId, GuideTargetDescriptor>();
let indexed: readonly GuideTargetDescriptor[] | null = null;

/**
 * The declared targets, by id, over the live catalog: the core entries plus
 * what approved capabilities contributed. Rebuilt when that catalog moves.
 */
function declared(): ReadonlyMap<GuideTargetId, GuideTargetDescriptor> {
  const live = mergedGuideTargets();
  if (live === indexed) return descriptorsById;
  descriptorsById.clear();
  for (const descriptor of live) {
    if (descriptorsById.has(descriptor.id)) {
      throw new Error(`guide_target_declared_twice:${descriptor.id}`);
    }
    descriptorsById.set(descriptor.id, descriptor);
  }
  indexed = live;
  return descriptorsById;
}

/**
 * Responsive layouts can mount a desktop and phone control for one id.
 * Only binding the same element twice counts as a duplicate.
 */
const mounted = new Map<GuideTargetId, MountedTarget[]>();
const mountListeners = new Set<() => void>();
const activationListeners = new Map<GuideTargetId, Set<ActivationListener>>();
// Session diagnostics, deduplicated: a control that keeps mounting with an
// undeclared or duplicate id records the id once, not once per mount, so a
// list rendered before its capability lands cannot grow these without bound.
const duplicateMounts = new Set<string>();
const undeclaredMounts = new Set<string>();

function announce(): void {
  for (const listener of [...mountListeners]) listener();
}

function fireActivation(id: GuideTargetId): void {
  const listeners = activationListeners.get(id);
  if (!listeners) return;
  for (const listener of [...listeners]) listener();
}

/** Report a completed action for a target mounted with manual activation. */
export function reportGuideActivation(id: GuideTargetId): void {
  fireActivation(id);
}

/**
 * Hear `id` activate in the same turn as the click or key, before a lock
 * tears the guide down. The wait in `observeGuideTarget` shares this signal.
 */
export function subscribeGuideActivation(
  id: GuideTargetId,
  listener: () => void,
): () => void {
  const listeners = activationListeners.get(id) ?? new Set();
  listeners.add(listener);
  activationListeners.set(id, listeners);
  return () => {
    const live = activationListeners.get(id);
    if (!live) return;
    live.delete(listener);
    if (live.size === 0) activationListeners.delete(id);
  };
}

export type MountOptions = Readonly<{
  /**
   * The default listens for a change on a select and a click elsewhere.
   * With `manual`, the control reports a completed action through
   * `reportGuideActivation`, including actions that can fail or use a drag.
   */
  activation?: "click" | "manual";
  /** A control may expose completion to the local coach without exposing values. */
  ready?: boolean;
}>;

/**
 * Binds a declared target to a live element. Returns the unbind function the
 * React effect calls on unmount.
 *
 * Activation is observed passively, in the capture phase, so a guide can tell
 * that the person acted without the tutorial ever standing between them and
 * the control. The listener only reports; it never calls `preventDefault`,
 * never synthesises an event and never activates anything itself.
 */
export function mountGuideTarget(
  id: GuideTargetId,
  element: HTMLElement,
  options: MountOptions = {},
): () => void {
  const descriptor = declared().get(id);
  if (!descriptor) {
    // A capability can render before its catalog contribution arrives.
    // Record the missing declaration without taking down the page.
    undeclaredMounts.add(id);
    if (inDevelopment()) {
      throw new Error(`guide_target_undeclared:${id}`);
    }
    return () => {};
  }
  const candidates = mounted.get(id) ?? [];
  if (candidates.some((candidate) => candidate.element === element)) {
    duplicateMounts.add(id);
    if (inDevelopment()) {
      throw new Error(`guide_target_mounted_twice:${id}`);
    }
    return () => {};
  }

  // Native buttons dispatch click for keyboard activation too. Enter can
  // move focus before keyup, so its release can land on the next step.
  const onActivate = () => fireActivation(id);
  const activationEvent = element.tagName === "SELECT" ? "change" : "click";
  const observed = options.activation !== "manual";
  if (observed)
    element.addEventListener(activationEvent, onActivate, { capture: true });

  const entry: MountedTarget = {
    ready: options.ready === true,
    descriptor,
    element,
    detach: () => {
      if (!observed) return;
      element.removeEventListener(activationEvent, onActivate, {
        capture: true,
      });
    },
  };
  mounted.set(id, [...candidates, entry]);
  markBound(element, id);
  announce();

  return () => {
    const live = mounted.get(id);
    if (!live) return;
    const remaining = live.filter((candidate) => candidate !== entry);
    if (remaining.length === live.length) return;
    entry.detach();
    markUnbound(element, id);
    if (remaining.length === 0) mounted.delete(id);
    else mounted.set(id, remaining);
    announce();
  };
}

export function isKnownGuideTarget(id: GuideTargetId): boolean {
  return declared().has(id);
}

export function isMountedGuideTarget(id: GuideTargetId): boolean {
  return resolveGuideTargetElement(id) !== null;
}

export function isReadyGuideTarget(id: GuideTargetId): boolean {
  const control = resolveGuideTargetElement(id);
  return (
    mounted
      .get(id)
      ?.some(({ element, ready }) => element === control && ready) ?? false
  );
}

export function isVisibleGuideTarget(id: GuideTargetId): boolean {
  return hasVisibleTarget(
    (mounted.get(id) ?? []).map(({ element }) => element),
  );
}

/** Resolve a declared target to its best pointable element. */
export function resolveGuideTargetElement(
  id: GuideTargetId,
): HTMLElement | null {
  return pointableTarget((mounted.get(id) ?? []).map(({ element }) => element));
}

export function guideTargetDescriptor(
  id: GuideTargetId,
): GuideTargetDescriptor | null {
  return declared().get(id) ?? null;
}

export function guideTargetIds(): readonly GuideTargetId[] {
  return [...declared().keys()];
}

export function guideTargetDescriptors(): readonly GuideTargetDescriptor[] {
  return mergedGuideTargets();
}

/** Duplicate mounts seen this session; the registry test asserts it is empty. */
export function duplicateGuideTargetMounts(): readonly string[] {
  return [...duplicateMounts];
}

/** Ids a control claimed that no capability had declared when it mounted. */
export function undeclaredGuideTargetMounts(): readonly string[] {
  return [...undeclaredMounts];
}

export function subscribeToGuideTargets(listener: () => void): () => void {
  mountListeners.add(listener);
  return () => {
    mountListeners.delete(listener);
  };
}

/**
 * Sanitized snapshot for model context. Deliberately returns descriptions and
 * a mounted flag — never an `HTMLElement`, never a `resolveElement` closure,
 * and never anything read out of the live DOM.
 */
export function describeGuideTargets(
  route: GuideRouteId,
): readonly SupportTargetDescription[] {
  const out: SupportTargetDescription[] = [];
  for (const descriptor of mergedGuideTargets()) {
    if (descriptor.authoredOnly) continue;
    if (!scopeApplies(descriptor.routes, route)) continue;
    out.push({
      id: descriptor.id,
      description: descriptor.description,
      role: descriptor.role,
      mounted: isMountedGuideTarget(descriptor.id),
    });
  }
  return out;
}

/**
 * Settles when the target reaches `event`. The runtime owns every deadline, so
 * this never resolves on a timer of its own — only on the observation or on
 * `signal`.
 */
export function observeGuideTarget(
  id: GuideTargetId,
  event: GuideWaitEvent,
  signal: AbortSignal,
  options?: {
    readonly allowOffscreen?: boolean;
    readonly expectedReady?: boolean;
  },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    // A focus step can attempt one reveal per offscreen candidate, but all
    // appearance waits require a visible box and ignore hidden duplicates.
    const attempted = new WeakSet<HTMLElement>();
    const elements = () =>
      (mounted.get(id) ?? []).map(({ element }) => element);
    const satisfied = () =>
      event === "ready"
        ? isReadyGuideTarget(id) === (options?.expectedReady ?? true)
        : event === "appear"
          ? options?.allowOffscreen
            ? revealVisibleTarget(elements(), attempted)
            : hasVisibleTarget(elements())
          : event === "disappear"
            ? !isMountedGuideTarget(id)
            : false;

    let stop = () => {};
    const finish = () => {
      stop();
      resolve();
    };

    if (satisfied()) {
      queueMicrotask(resolve);
      return;
    }

    const onAbort = () => {
      stop();
      reject(new DOMException("aborted", "AbortError"));
    };

    if (event === "activate") {
      const listeners = activationListeners.get(id) ?? new Set();
      listeners.add(finish);
      activationListeners.set(id, listeners);
      stop = () => {
        listeners.delete(finish);
        if (listeners.size === 0) activationListeners.delete(id);
        signal.removeEventListener("abort", onAbort);
      };
    } else {
      const check = () => {
        if (!signal.aborted && satisfied()) finish();
      };
      mountListeners.add(check);
      // A mounted control can become visible after its ref is bound, for
      // example when a pane finishes its entrance animation. That does not
      // register another ref, so recheck pointability while this wait is live.
      const timer = globalThis.setInterval(check, 100);
      stop = () => {
        globalThis.clearInterval(timer);
        mountListeners.delete(check);
        signal.removeEventListener("abort", onAbort);
      };
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Drops every live binding. Vault lock calls this. */
export function clearMountedGuideTargets(): void {
  for (const candidates of mounted.values()) {
    for (const candidate of candidates) candidate.detach();
  }
  mounted.clear();
  activationListeners.clear();
  undeclaredMounts.clear();
  duplicateMounts.clear();
  announce();
}
