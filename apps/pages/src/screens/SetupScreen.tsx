/**
 * Deployment setup — one optional ceremony.
 *
 * Nothing here is a gate. This static app is complete without a backend (ADR
 * 0090): a first visitor signs in through the compiled-in broker, continues
 * as a guest, or seals a local vault, and never has to answer an operator's
 * question first. This screen is reached on purpose — `Deployment setup`
 * from the sign-in screen's foot.
 *
 * With no step and no join, the first screen is a configuration choice
 * (ADR 0154): Default, Minimal, Full or Custom. Custom opens this ceremony.
 * Its first tab is always `capabilities` — what this installation runs,
 * as a draft reviewed and applied (CONSENT-03). Every further tab is a
 * `setup-panel` contribution registered by a capability the person has
 * applied: nothing is hardcoded here any more, so a deselected capability
 * has no tab. Every tab writes its record as it is answered — `settings.v1`,
 * or the connector directory's own — every tab is skippable, and "Skip all"
 * takes the whole tour off the table. Skipping is recorded so "looked and
 * passed" stays distinct from "never looked"; it is never consent. The foot
 * is icon keys for previous / skip / next, and the shared `.go` Finish.
 *
 * Designed in `docs/design/canvases/first-run-setup/`.
 */

import {
  loadSettings,
  signInMethods,
} from "@opensesame/app-core/lib/settings.js";
import { completeSetup } from "@opensesame/app-core/lib/setup.js";
import { useEffect, useRef, useState } from "react";
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconSkip,
  IconSkipAll,
  IconX,
} from "../components/Icons.js";
import { landFocus } from "../lib/focus.js";
import { GuideTarget, useGuideTarget } from "../tutorial/registry/react.jsx";
import { CapabilitySetup } from "./capabilities/CapabilitySetup.js";
import {
  type AppliedConfiguration,
  applySetupConfiguration,
} from "./setup/apply-configuration.js";
import { KeepIt } from "./setup/KeepIt.js";
import {
  dismissMinimalConfirm,
  showMinimalConfirm,
} from "./setup/minimal-confirm.js";
import { SetupBrand } from "./setup/SetupBrand.js";
import {
  type ConfigurationChoice,
  SetupConfiguration,
} from "./setup/SetupConfiguration.js";
import { SetupTabList } from "./setup/SetupTabList.js";
import { useSetupRoute } from "./setup/use-setup-route.js";
import { useRovingTabs } from "./use-roving-tabs.js";
import "./setup.css";
import "./setup/steps/steps.css";

import {
  CAPABILITIES_STEP,
  baseSetupPanels,
  useContributedPanels,
} from "./setup/setup-panels.js";

export type { SetupPanel } from "./setup/setup-panels.js";
export { CAPABILITIES_STEP } from "./setup/setup-panels.js";

export const setupScreenDependencies = {
  completeSetup,
  loadSettings,
  /** The tabs after `capabilities` — a seam so a suite can register a fixture. */
  useSetupPanels: useContributedPanels,
};

export type SetupRoad = "setup";

/** A tab of the ceremony: `capabilities`, or a contribution's id. */
export type SetupStep = string;

export function SetupScreen({
  onDone,
  step,
  join = false,
}: {
  /** Back to the sign-in screen — after finishing, or by backing out. */
  onDone: () => void;
  /**
   * The tab to open on — a road that knows its concern (the no-way-in notice)
   * lands on it directly; anything else takes the tour from the top.
   */
  step?: SetupStep;
  /** Arrive on the join road: a managed instance's required roots to accept. */
  join?: boolean;
}) {
  const finishRef = useGuideTarget<HTMLButtonElement>("setup.finish");
  const [finishing, setFinishing] = useState(false);
  useEffect(() => () => dismissMinimalConfirm(), []);
  const contributed = setupScreenDependencies.useSetupPanels();
  const STEPS = baseSetupPanels(contributed);
  // The tab is remembered by name: a panel that arrives late can slot in
  // before it, and one can leave when its capability is retired.
  const [at, setAt] = useState(() => ({ id: step ?? STEPS[0]?.id, place: 0 }));
  const named = STEPS.findIndex((entry) => entry.id === at.id);
  const index = named >= 0 ? named : Math.min(at.place, STEPS.length - 1);
  const setIndex = (place: number) => setAt({ id: STEPS[place]?.id, place });
  const [skipped, setSkipped] = useState<SetupStep[]>([]);
  const [phase, setPhase] = useState<"choose" | "ceremony">(() =>
    step || join ? "ceremony" : "choose",
  );
  const [pending, setPending] = useState<ConfigurationChoice | null>(null);
  // Both confirm choices can run in one turn, before `pending` renders.
  const committing = useRef(false);
  // Set once a Minimal, Default or Full commit has been stored. Skip all
  // on the choice screen applies Default only while this is still false.
  const configurationCommitted = useRef(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const { tabProps } = useRovingTabs({
    count: STEPS.length,
    index,
    select: setIndex,
  });

  // The choice screen lands on its first road — Default, the recommended
  // one (ADR 0221) — so Enter takes it and Tab reaches Skip all. The
  // ceremony lands on Finish: a step body's first control can be a Remove.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    landFocus(frame.querySelector(phase === "choose" ? ".road" : ".go"));
  }, [phase]);

  const verb = finishing ? "Saving…" : "Finish setup";

  function finish(skippedSteps: readonly SetupStep[]) {
    dismissMinimalConfirm();
    // Every step already wrote its answer to `settings.v1`. The record only
    // says which roads were taken and which were stepped past, so a later
    // screen can tell "nobody set this up" from a deliberate choice.
    const settings = setupScreenDependencies.loadSettings();
    const methods = signInMethods(settings);
    setFinishing(true);
    void setupScreenDependencies
      .completeSetup({
        ways: [
          ...(methods.builtin ? ["builtin"] : []),
          ...methods.providers.map((idp) => idp.providerId || "oidc"),
        ],
        service: Boolean(settings.identityApi.trim()),
        skipped: [...skippedSteps],
      })
      .catch(() => {
        // A convenience, not a gate: a browser that cannot keep it asks again.
      })
      .finally(onDone);
  }

  function skipStep() {
    const current = STEPS[index];
    if (!current) return;
    const next = [...skipped, current.id];
    setSkipped(next);
    if (index + 1 < STEPS.length) setIndex(index + 1);
    else finish(next);
  }

  function skipAll() {
    if (committing.current || pending || finishing) return;
    if (phase === "choose" && !configurationCommitted.current) {
      // Lock before the body. commit() returns when this flag is already
      // set, so a second Skip all in this turn cannot start another apply.
      committing.current = true;
      startCommit("default");
      return;
    }
    finish([...skipped, ...STEPS.slice(index).map((step) => step.id)]);
  }

  function commit(id: AppliedConfiguration) {
    if (committing.current || pending || finishing) return;
    committing.current = true;
    startCommit(id);
  }

  function startCommit(id: AppliedConfiguration) {
    dismissMinimalConfirm();
    setPending(id);
    // Skip all and the profile roads return immediately while either lock is
    // set. A throw (not only a "refused" result) has to release both, or the
    // choice stays stuck after the apply rejects.
    let applied = false;
    void (async () => {
      try {
        const result = await applySetupConfiguration(id);
        if (result !== "applied") return;
        applied = true;
        configurationCommitted.current = true;
        finish([]);
      } catch {
        // Apply can throw before anything is stored. finish() can also throw
        // after the flag is set. Either way Skip all must be able to run
        // startCommit again, and the Saving… lock must not stay up.
        applied = false;
        configurationCommitted.current = false;
        setFinishing(false);
      } finally {
        committing.current = false;
        if (!applied) setPending(null);
      }
    })();
  }

  function choose(id: ConfigurationChoice) {
    if (committing.current || pending || finishing) return;
    if (id === "custom") {
      dismissMinimalConfirm();
      setPhase("ceremony");
      return;
    }
    if (id === "minimal") {
      showMinimalConfirm(
        () => commit("minimal"),
        () => commit("default"),
      );
      return;
    }
    dismissMinimalConfirm();
    commit(id);
  }
  function stepBack() {
    if (index <= 0) return;
    setIndex(index - 1);
  }

  const current = STEPS[index] ?? STEPS[0];
  const atStart = index <= 0;
  const atEnd = index + 1 >= STEPS.length;
  const busy = pending !== null || finishing;
  useSetupRoute(phase, current?.id);

  if (phase === "choose") {
    return (
      <div className="setup">
        <div className="setup__frame" ref={frameRef}>
          <div className="setup__bar">
            <SetupBrand />
            <button
              type="button"
              className="icon-btn setup__back"
              aria-label="Close"
              title="Close"
              onClick={() => {
                dismissMinimalConfirm();
                onDone();
              }}
            >
              <IconX size={18} />
            </button>
          </div>
          <main className="setup__body" id="main">
            <SetupConfiguration
              busy={busy}
              pending={pending}
              onChoose={choose}
            />
          </main>
          <div className="setup__foot">
            <div className="go-row setup__skip">
              <button
                type="button"
                className="icon-btn"
                disabled={busy}
                aria-label="Skip all"
                title="Skip all"
                onClick={skipAll}
              >
                <IconSkipAll size={18} />
              </button>
              {/* The key's sentence, in sight: a bare chevron pair under four
                  roads was the one control nobody could name (ADR 0221). */}
              <span className="go-verb" aria-hidden="true">
                Skip setup — decide later
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="setup">
      <div className="setup__frame" ref={frameRef}>
        <div className="setup__bar">
          <SetupBrand />
          {/* Backing out changes nothing: every step writes to settings as it
              is answered, and nothing here was ever required. */}
          <button
            type="button"
            className="icon-btn setup__back"
            aria-label="Close"
            title="Close"
            onClick={onDone}
          >
            <IconX size={18} />
          </button>
          <button
            type="button"
            className="icon-btn setup__back setup__skipall"
            disabled={finishing}
            aria-label="Skip all"
            title="Skip all"
            onClick={skipAll}
          >
            <IconSkipAll size={18} />
          </button>
        </div>

        {/* The rail and the tabs pin to the frame, above the scrollport —
            a step the body scrolled past would otherwise take its tab
            with it, stranding the later steps on a phone. */}
        <div className="setup__chrome">
          {/* An ordered list: the steps are a sequence, and a list takes the
              name a bare div could not carry. */}
          <ol className="steps" aria-label="Setup steps">
            {STEPS.map((entry, at) => (
              <li
                key={entry.id}
                className={`steps__seg${
                  at < index ? " is-done" : at === index ? " is-now" : ""
                }`}
              >
                <span className="steps__bar" />
                <span className="steps__label">{`${at + 1} · ${entry.rail}`}</span>
              </li>
            ))}
          </ol>

          <SetupTabList
            tabs={STEPS}
            index={index}
            tabProps={tabProps}
            select={setIndex}
          />
        </div>

        <main className="setup__body" id="main">
          {/* The capabilities tab takes the join road as a prop; a
              contributed panel takes nothing — it reads its own settings. */}
          {current?.id === CAPABILITIES_STEP ? (
            <CapabilitySetup join={join} />
          ) : current ? (
            <current.Panel />
          ) : null}

          <GuideTarget id="setup.keep">
            <KeepIt />
          </GuideTarget>
          <div
            className="first-visit-host"
            data-first-visit-offer
            data-first-visit-return="setup.finish"
          />
        </main>

        <div className="setup__foot">
          <div className="setup__foot-start">
            <button
              type="button"
              className="icon-btn"
              disabled={finishing || atStart}
              aria-label="Previous step"
              title="Previous step"
              onClick={stepBack}
            >
              <IconChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={finishing}
              aria-label="Skip this step"
              title="Skip this step"
              onClick={skipStep}
            >
              <IconSkip size={18} />
            </button>
          </div>
          <div className="setup__foot-end">
            {atEnd ? null : (
              <button
                type="button"
                className="icon-btn"
                disabled={finishing}
                aria-label="Next step"
                title="Next step"
                onClick={() => setIndex(index + 1)}
              >
                <IconChevronRight size={18} />
              </button>
            )}
            <div className="go-row">
              <button
                ref={finishRef}
                type="button"
                className="go"
                disabled={finishing}
                aria-busy={finishing}
                aria-label={verb}
                title={verb}
                onClick={() => finish(skipped)}
              >
                <IconCheck size={18} />
              </button>
              <span className="go-verb" aria-hidden="true">
                {verb}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
