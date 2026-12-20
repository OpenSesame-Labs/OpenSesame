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

import type { GuideTargetId } from "@opensesame/guide-lang";
import { type ReactNode, createContext, useContext } from "react";
import { useOptionalGuideTarget } from "./react.jsx";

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
export function useGuideCommitRef(): (
  element: HTMLButtonElement | null,
) => void {
  return useOptionalGuideTarget<HTMLButtonElement>(
    useContext(Scope) ?? undefined,
  );
}
