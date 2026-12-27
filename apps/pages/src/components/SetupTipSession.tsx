import { commandModelAvailable } from "@opensesame/app-core/lib/command-bar/model-availability.js";
import { type ReactNode, createContext, useState } from "react";

// One place at a time, at most two different suggestions per unlock.
// A competing suggestion is dropped, never queued to replace a dismissal.
function createSession() {
  const seen = new Map<string, symbol | null>();
  let preview = false;
  let active: symbol | null = null;
  let modelSupport: Promise<boolean> | undefined;
  const canTake = (topic: string, owner: symbol) =>
    !preview &&
    active === null &&
    (seen.get(topic) === owner || (!seen.has(topic) && seen.size < 2));
  return {
    canTake,
    setPreview(showing: boolean) {
      preview = showing;
    },
    allowNotice(id: string) {
      if (preview || active || seen.size >= 2 || seen.has(id)) return false;
      seen.set(id, null);
      return true;
    },
    checkModel() {
      modelSupport ??=
        import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false
          ? Promise.resolve(false)
          : commandModelAvailable();
      return modelSupport;
    },
    take(topic: string, owner: symbol) {
      if (!canTake(topic, owner)) return false;
      active = owner;
      seen.set(topic, owner);
      return true;
    },
    release(owner: symbol) {
      if (active === owner) active = null;
    },
    retire(topic: string) {
      if (active === seen.get(topic)) active = null;
      seen.set(topic, null);
    },
  };
}

export const SetupSession = createContext<ReturnType<
  typeof createSession
> | null>(null);

export function SetupTipSession({ children }: { children: ReactNode }) {
  const [session] = useState(createSession);
  return (
    <SetupSession.Provider value={session}>{children}</SetupSession.Provider>
  );
}
