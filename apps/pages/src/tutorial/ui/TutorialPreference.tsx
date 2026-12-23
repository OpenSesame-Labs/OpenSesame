import {
  type GuidanceMode,
  resetGuidanceMode,
  setGuidanceMode,
  tipsMaySpeak,
} from "@opensesame/app-core/lib/guidance.js";
import {
  sessionTutorialsPaused,
  setSessionTutorialsPaused,
  subscribeSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { type Ref, useSyncExternalStore } from "react";

import { useGuidance } from "../../lib/use-guidance.js";

const MODES: readonly { value: GuidanceMode; label: string }[] = [
  { value: "auto", label: "Start on every new screen" },
  { value: "offer", label: "Offer a tutorial" },
  { value: "off", label: "Only when I ask" },
];

/** The unchosen default: tips on, one tour starts, later ones are offered. */
const DEFAULT_VALUE = "default";

export function TutorialPreference({
  id,
  modeRef,
}: {
  id: string;
  modeRef?: Ref<HTMLSelectElement>;
}) {
  const guidance = useGuidance();
  // Tips speak, one tour starts itself and later screens offer theirs, unless
  // chosen otherwise (a driven browser is only offered them). Drawn as its own
  // option, always selectable, so "Only when I ask" silences tips too and
  // a person can come back to the default.
  const value = guidance.chosen ? guidance.mode : DEFAULT_VALUE;
  const paused = useSyncExternalStore(
    subscribeSessionTutorialsPaused,
    sessionTutorialsPaused,
    () => false,
  );
  return (
    <div className="sw tutorial-pref">
      <label className="sw__name" htmlFor={id}>
        Tips on new screens
      </label>
      <select
        id={id}
        ref={modeRef}
        className="sw__select"
        value={value}
        onChange={(event) => {
          const next = MODES.find((item) => item.value === event.target.value);
          if (next) setGuidanceMode(next.value);
          else if (event.target.value === DEFAULT_VALUE) resetGuidanceMode();
          else return;
          setSessionTutorialsPaused(false);
        }}
      >
        <option value={DEFAULT_VALUE}>Default (start once, then offer)</option>
        {MODES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {tipsMaySpeak(guidance) ? (
        <div className="sw">
          <label className="sw__name" htmlFor={`${id}-pause`}>
            Pause tips until reload
          </label>
          <button
            id={`${id}-pause`}
            type="button"
            role="switch"
            className="toggle"
            aria-checked={paused}
            onClick={() => setSessionTutorialsPaused(!paused)}
          />
        </div>
      ) : null}
    </div>
  );
}
