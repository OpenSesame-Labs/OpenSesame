/**
 * One edit to the ways in: an optional remote identity address and the
 * sign-in methods. Everything a patch does not name is left as it stands.
 * Host/daemon are not Pages backends (ADR 0090).
 */
import {
  type OperatorIdp,
  type PagesSettings,
  loadSettings,
  saveSettings,
  signInMethods,
} from "../../lib/settings.js";

export type WaysInPatch = {
  builtin?: boolean;
  providers?: OperatorIdp[];
  identityApi?: string;
};

/** The settings `patch` leaves behind when applied to `current`. */
export function applyWaysInPatch(
  current: PagesSettings,
  patch: WaysInPatch,
): PagesSettings {
  const live = signInMethods(current);
  return {
    ...current,
    identityApi: patch.identityApi ?? current.identityApi,
    signIn: {
      builtin: patch.builtin ?? live.builtin,
      providers: patch.providers ?? live.providers,
    },
  };
}

/**
 * Choosing the compiled-in broker is what turns it on (ADR 0232). Returns the
 * way back, for a sign-in that never started.
 */
export function turnOnBroker(): () => void {
  const { builtin } = signInMethods();
  const set = (on: boolean) =>
    saveSettings(applyWaysInPatch(loadSettings(), { builtin: on }));
  set(true);
  return () => set(builtin);
}
