import {
  type Provider,
  startGithubAppRegistration,
  submitGithubAppManifest,
} from "@opensesame/app-core/lib/connections.js";
import { noteTutorialHandoff } from "@opensesame/app-core/lib/tutorial-queue.js";
import {
  type Flash,
  errorText,
} from "@opensesame/app-core/sections/connections/shared.js";
import { guideGoal } from "@opensesame/app-core/tutorial/registry/goals.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { useContext, useEffect, useRef } from "react";
import { SupportContext } from "../../tutorial/support-context.js";

/** The tour that walks this form. */
export const GITHUB_SETUP_GOAL = "connection.github.setup";

/** A walk that finishes a provider waits here; it resumes from this line. */
export const CONNECTED_WAIT = 'wait state "connections.page-connected"';

/** The running tour, when it walks a connection to its confirmation. */
function connectingTour(guide: GuideRuntimeSnapshot | null | undefined) {
  if (!guide?.goal) return null;
  if (!["running", "waiting", "paused"].includes(guide.status)) return null;
  const goal = guideGoal(guide.goal);
  return goal?.guide.includes(CONNECTED_WAIT) ? goal.id : null;
}

export function useGithubAppRegistration(
  provider: Pick<Provider, "id" | "displayName">,
  onFlash: (flash: Flash) => void,
  setBusy: (busy: "app" | null) => void,
) {
  const support = useContext(SupportContext);
  const generation = useRef(0);
  const timeout = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (provider.id !== "github") return;
    generation.current += 1;
    const onHide = () => {
      // Form navigation to github.com — do not flash a CSP failure after we left.
      generation.current += 1;
      window.clearTimeout(timeout.current);
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      generation.current += 1;
      window.clearTimeout(timeout.current);
      window.removeEventListener("pagehide", onHide);
    };
  }, [provider.id]);

  return async () => {
    if (provider.id !== "github") return;
    const run = ++generation.current;
    window.clearTimeout(timeout.current);
    setBusy("app");
    try {
      const registration = await startGithubAppRegistration({
        returnTo: `${window.location.origin}${window.location.pathname}`,
        displayName: `OpenSesame ${provider.displayName}`,
      });
      if (run !== generation.current) return;
      // The form leaves the app; a tour carried across resumes on return.
      const tour = connectingTour(support?.view().guide);
      if (tour) {
        await noteTutorialHandoff(tour);
        if (run !== generation.current) return;
      }
      submitGithubAppManifest(registration);
      timeout.current = window.setTimeout(() => {
        if (run !== generation.current) return;
        setBusy(null);
        onFlash({
          tone: "err",
          text: "GitHub did not open. Hard-refresh so CSP allows form posts to github.com, then try again.",
        });
      }, 2500);
    } catch (error) {
      if (run !== generation.current) return;
      onFlash({ tone: "err", text: errorText(error) });
      setBusy(null);
    }
  };
}
