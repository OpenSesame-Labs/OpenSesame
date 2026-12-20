/** The library is always available. Proactive help is a device preference. */

import { forgetGuidanceAnswers } from "@opensesame/app-core/lib/guidance.js";
import { useContext, useRef } from "react";
import { IconKey } from "../../components/IconKey.js";
import { IconPlay, IconRefresh } from "../../components/Icons.js";
import { landFocus } from "../../lib/focus.js";
import { useGuidance } from "../../lib/use-guidance.js";
import { SupportContext } from "../../tutorial/support-context.js";
import { TutorialPreference } from "../../tutorial/ui/TutorialPreference.js";

export function GuidedToursRow() {
  const support = useContext(SupportContext);
  const guidance = useGuidance();
  const modeRef = useRef<HTMLSelectElement>(null);
  if (!support) return null;
  const answered = guidance.tours.length + guidance.recommendations.length;
  return (
    <section className="panel" id="settings-guided-tours">
      <div className="panel__head">
        <div>
          <h2>Guided tours</h2>
        </div>
      </div>
      <div className="panel__body">
        <div className="keyed-row">
          <p className="set__danger-target">
            Open Support to start or replay any available tutorial.
          </p>
          <IconKey
            label="Open guided tours"
            onClick={() => support.open("tutorials")}
          >
            <IconPlay size={16} />
          </IconKey>
        </div>
        <TutorialPreference id="settings-guidance-mode" modeRef={modeRef} />
        {answered > 0 ? (
          <div className="keyed-row">
            <p className="set__danger-target">
              {answered === 1
                ? "1 tour or recommendation already answered."
                : `${answered} tours and recommendations already answered.`}
            </p>
            <IconKey
              label="Offer tours and recommendations again"
              onClick={() => {
                forgetGuidanceAnswers();
                // This row goes with its answers, and its key with it: the
                // keyboard is handed to the setting that stays.
                landFocus(modeRef.current);
              }}
            >
              <IconRefresh size={16} />
            </IconKey>
          </div>
        ) : null}
      </div>
    </section>
  );
}
