/**
 * React bindings for the semantic target registry.
 *
 * Instrumenting a control is one hook call and one ref. Registration follows
 * the component's own lifecycle, so a target exists exactly while the control
 * it names is on screen — which is what lets a guide wait for `appear` and
 * `disappear` without anybody polling the DOM.
 */

import {
  type MountOptions,
  mountGuideTarget,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTargetId } from "@opensesame/guide-lang";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useRef,
} from "react";

/**
 * Returns a ref to spread onto the element that *is* the named control — the
 * button, the link, the panel. Attach it to the smallest element a person
 * would point at, because that is what gets highlighted.
 *
 * A callback ref rather than an object one, because binding has to follow the
 * element and not the component. An effect keyed on the id reads `ref.current`
 * once and never again, so a control rendered later — the health link inside
 * the notifications sheet, a Settings row on a category the person has not
 * opened yet — would never register at all, and a control that swapped between
 * two branches would leave the registry holding the node React had already
 * removed. React calls this on attach and again with the detach, so the
 * registry tracks what is actually on screen.
 */
export function useGuideTarget<E extends HTMLElement = HTMLElement>(
  id: GuideTargetId,
  options?: MountOptions,
): (element: E | null) => void {
  return useOptionalGuideTarget<E>(id, options);
}

/** Bind two semantic targets to one control when the second is present. */
export function useGuideTargetPair<E extends HTMLElement = HTMLElement>(
  id: GuideTargetId,
  second: GuideTargetId | undefined,
): (element: E | null) => void {
  const firstRef = useGuideTarget<E>(id);
  const secondRef = useOptionalGuideTarget<E>(second);
  return useCallback(
    (element: E | null) => {
      firstRef(element);
      secondRef(element);
    },
    [firstRef, secondRef],
  );
}

/**
 * The same ref for a row that is a target only sometimes — a rail row that is
 * one of the filters a tutorial names, its neighbours not. With no id it binds
 * nothing, so one component serves both without a hook behind a condition.
 */
export function useOptionalGuideTarget<E extends HTMLElement = HTMLElement>(
  id: GuideTargetId | undefined,
  options?: MountOptions,
): (element: E | null) => void {
  const bound = useRef<(() => void) | null>(null);
  const activation = options?.activation;
  const ready = options?.ready;
  return useCallback(
    (element: E | null) => {
      bound.current?.();
      bound.current =
        element && id !== undefined
          ? mountGuideTarget(id, element, { activation, ready })
          : null;
    },
    [id, activation, ready],
  );
}

/**
 * Wrapper for controls whose element is rendered by something that does not
 * forward a ref. Renders a plain `<span>` that carries no layout of its own.
 */
export function GuideTarget({
  id,
  ready,
  children,
}: {
  id: GuideTargetId;
  ready?: boolean;
  children?: ReactNode;
}) {
  const ref = useGuideTarget<HTMLSpanElement>(id, { ready });
  return (
    <span ref={ref} className="guide-target" data-guide-target={id}>
      {children}
    </span>
  );
}

/**
 * Names the commit a tutorial walks without touching every form that draws it.
 *
 * A connector page draws one of a dozen forms (a native provider, an AI
 * model, an identity provider, a secret store, a key, a configuration…), and
 * each of them ends in the same `FormCommit`. A tour that walks a person
 * through connecting a provider has to point at that commit whichever form
 * the provider uses, so the page declares a scope and every commit inside it
 * binds the scope's target. Outside a scope a commit binds nothing.
 */

const Scope = createContext<GuideTargetId | null>(null);

export function GuideCommitScope({
  target,
  children,
}: {
  /** The target every commit in the scope binds. */
  target: GuideTargetId;
  children: ReactNode;
}) {
  return <Scope.Provider value={target}>{children}</Scope.Provider>;
}

/** The ref a commit button spreads: inside a scope it binds the scope's target. */
export function useGuideCommitRef(
  ready: boolean,
): (element: HTMLButtonElement | null) => void {
  return useOptionalGuideTarget<HTMLButtonElement>(
    useContext(Scope) ?? undefined,
    { ready },
  );
}
