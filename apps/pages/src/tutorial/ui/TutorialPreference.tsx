import {
  type GuidanceMode,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import {
  sessionTutorialsPaused,
  setSessionTutorialsPaused,
  subscribeSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { type Ref, useSyncExternalStore } from "react";

import { useGuidance } from "../../lib/use-guidance.js";

const MODES: readonly { value: GuidanceMode; label: string }[] = [
  { value: "auto", label: "Start automatically" },
  { value: "offer", label: "Offer a tutorial" },
  { value: "off", label: "Only when I ask" },
];

export function TutorialPreference({
  id,
  modeRef,
}: {
  id: string;
  modeRef?: Ref<HTMLSelectElement>;
}) {
  const { mode } = useGuidance();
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
        value={mode}
        onChange={(event) => {
          const next = MODES.find((item) => item.value === event.target.value);
          if (next) {
            setGuidanceMode(next.value);
            setSessionTutorialsPaused(false);
          }
        }}
      >
        {MODES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {mode !== "off" ? (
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
