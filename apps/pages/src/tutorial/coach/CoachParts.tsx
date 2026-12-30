/**
 * The pieces of the tutorial card: the dim with its aperture, the meter, the
 * head and the foot. Each draws data the runtime already published and holds
 * no state of its own.
 */

import { FIRST_VAULT_GATE_WALK_STEPS } from "@opensesame/app-core/tutorial/registry/first-vault-guide.js";
import {
  isKnownGuidePredicate,
  readGuidePredicate,
} from "@opensesame/app-core/tutorial/registry/state.js";
import type {
  GuideRuntimeSnapshot,
  GuideTourView,
} from "@opensesame/guide-runtime";
import type { CSSProperties, ReactElement } from "react";
import { IconKey } from "../../components/IconKey.js";
import {
  IconAlert,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconRefresh,
  IconSkip,
  IconSupport,
  IconX,
} from "../../components/Icons.js";
import type { SupportController } from "../session.js";
import { type Box, type CoachPlacement, isTightViewport } from "./placement.js";

/** How far the aperture stands off the control it lights. */
export const APERTURE_PAD = 6;

export const CLOSING_TEXT = "Tutorial complete.";

/** Describe a recovery control when the original action cannot yet succeed. */
export function coachMessage(
  tour: GuideTourView,
  ready: boolean,
  recovery: "edit" | "options" | "pepper" | "save" | "",
): string | null {
  if (recovery === "edit")
    return "There is no generated password to copy. Select Edit.";
  if (recovery === "options")
    return "Open Password options to choose where to type your part.";
  if (recovery === "pepper")
    return "Set the position to end or turn off “Type part of the password yourself”.";
  if (recovery === "save") return "Select Save item to save the password.";
  if (ready && !tour.action && tour.target === "settings.account-pack")
    return "Account is already on. Select Next.";
  if (ready && !tour.action && tour.target === "editor.password-options")
    return "Password options are open. Select Next.";
  return tour.message;
}

type TourProgress = { offset: number; count: number };

/**
 * The shell continuation's length, pinned to the authored walk in
 * `@opensesame/app-core/tutorial/registry/first-vault-guide.ts`.
 * CoachHud.test.tsx re-derives it from the guide, so an edit that changes the
 * walk's length fails the meter test instead of drifting the counter silently.
 */
export const FIRST_VAULT_SHELL_STEPS = 6;

/** Join the create page's steps to their continuation in the shell. */
export function firstVaultTourProgress(target: string | null): TourProgress {
  return {
    offset: target?.startsWith("unlock.") ? 0 : FIRST_VAULT_GATE_WALK_STEPS,
    count: FIRST_VAULT_GATE_WALK_STEPS + FIRST_VAULT_SHELL_STEPS,
  };
}

export function padded(box: Box): Box {
  return {
    left: box.left - APERTURE_PAD,
    top: box.top - APERTURE_PAD,
    width: box.width + APERTURE_PAD * 2,
    height: box.height + APERTURE_PAD * 2,
  };
}

/** The four panels of dim around an aperture; pointer events pass through. */
export function Dim({
  hole,
  viewport,
  gliding,
}: {
  hole: Box | null;
  viewport: { width: number; height: number };
  gliding: boolean;
}): ReactElement {
  const box = hole ?? {
    left: viewport.width / 2,
    top: viewport.height / 2,
    width: 0,
    height: 0,
  };
  const top = Math.max(0, box.top);
  const bottom = Math.max(top, box.top + box.height);
  const left = Math.max(0, box.left);
  const right = Math.max(left, box.left + box.width);
  const panel = (style: CSSProperties): ReactElement => (
    <div
      className={`coach__dim${gliding ? " is-gliding" : ""}`}
      style={style}
      aria-hidden="true"
    />
  );
  return (
    <>
      {panel({ top: 0, left: 0, width: "100%", height: top })}
      {panel({ top: bottom, left: 0, width: "100%", bottom: 0 })}
      {panel({ top, left: 0, width: left, height: bottom - top })}
      {panel({ top, left: right, right: 0, height: bottom - top })}
    </>
  );
}

export function Ring({
  hole,
  gliding,
  action,
}: {
  hole: Box;
  gliding: boolean;
  action: boolean;
}): ReactElement {
  return (
    <div
      className={`coach__ring${gliding ? " is-gliding" : ""}${action ? " is-action" : ""}`}
      style={{
        left: hole.left,
        top: hole.top,
        width: hole.width,
        height: hole.height,
      }}
      aria-hidden="true"
    />
  );
}

export function Meter({ tour }: { tour: GuideTourView }): ReactElement {
  const positions = Array.from(
    { length: Math.max(tour.count, 1) },
    (_, at) => at + 1,
  );
  return (
    <div className="coach__meter" aria-hidden="true">
      {positions.map((position) => {
        const state =
          tour.kind === "close" || position < tour.step
            ? "done"
            : position === tour.step
              ? "now"
              : "ahead";
        return (
          <span key={position} className={`coach__seg coach__seg--${state}`} />
        );
      })}
    </div>
  );
}

/** "Step 2 of 5", or "Complete" on the closing card. */
export function counterOf(tour: GuideTourView): string {
  if (tour.kind === "close") return "Complete";
  return tour.count > 0 ? `Step ${tour.step} of ${tour.count}` : "";
}

/** The coach exit key, found by attribute so focus never depends on copy. */
export const COACH_EXIT_SELECTOR = "[data-coach-exit]";

export function Head({
  titleId,
  title,
  counter,
  closing,
  support,
}: {
  titleId: string;
  title: string;
  counter: string;
  closing: boolean;
  support: SupportController;
}): ReactElement {
  return (
    <header className="coach__head">
      <span className="coach__mark" aria-hidden="true">
        {closing ? <IconCheck size={16} /> : <IconSupport size={16} />}
      </span>
      <h2 className="coach__title" id={titleId}>
        <span className="visually-hidden">Tutorial: </span>
        {title}
      </h2>
      <span className="coach__count">{counter}</span>
      <IconKey
        small
        label="Exit tutorial"
        data-coach-exit=""
        onClick={() => support.stopGuide()}
      >
        <IconX size={15} />
      </IconKey>
    </header>
  );
}

function Cue({
  missing,
  action,
}: {
  missing: boolean;
  action: boolean;
}): ReactElement | null {
  if (missing) {
    return (
      <>
        <IconAlert size={14} />
        not on screen
      </>
    );
  }
  if (!action) return null;
  return (
    <>
      <span className="coach__pulse" aria-hidden="true" />
      Complete this step
    </>
  );
}

export function Foot({
  skip = false,
  tour,
  missing,
  support,
  primary,
  firstVault,
  canBack,
  ready,
}: {
  skip?: boolean;
  tour: GuideTourView;
  missing: boolean;
  support: SupportController;
  primary: React.Ref<HTMLButtonElement>;
  firstVault: boolean;
  canBack: boolean;
  ready: boolean;
}): ReactElement {
  const closing = tour.kind === "close";
  const action = closing ? "Done" : skip ? "Skip" : "Next";
  const Icon = closing ? IconCheck : skip ? IconSkip : IconChevronRight;
  return (
    <footer className="coach__foot">
      <span className="coach__cue">
        <Cue missing={missing} action={tour.action} />
      </span>
      <div className="coach__keys">
        {closing ? (
          <button
            type="button"
            className="icon-btn coach__btn"
            aria-label={firstVault ? "Replay steps" : "Replay"}
            title={firstVault ? "Replay steps" : "Replay"}
            disabled={!ready}
            onClick={() => support.replayGuide()}
          >
            <IconRefresh size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="icon-btn coach__btn coach__btn--back"
            aria-label="Back"
            title="Back"
            disabled={!ready || !canBack}
            onClick={() => support.backStep()}
          >
            <IconChevronLeft size={15} />
          </button>
        )}
        <button
          ref={primary}
          aria-label={action}
          title={action}
          type="button"
          className="icon-btn coach__btn coach__btn--go"
          aria-disabled={!ready || tour.action ? true : undefined}
          onClick={() => {
            if (ready && !tour.action) support.nextStep();
          }}
        >
          <Icon size={15} />
        </button>
      </div>
    </footer>
  );
}

export function viewportDockStyle(
  placement: CoachPlacement | null,
  viewport: {
    width: number;
    height: number;
    offsetLeft: number;
    rightOffset: number;
    offsetTop: number;
    bottomOffset: number;
  },
): CSSProperties {
  if (placement?.kind !== "dock") {
    return { maxWidth: `calc(${viewport.width}px - 1.5rem)` };
  }
  const horizontal = {
    left: `calc(0.5rem + ${viewport.offsetLeft}px)`,
    right: `calc(0.5rem + ${viewport.rightOffset}px)`,
  };
  const edge = isTightViewport(viewport) ? "0px" : "0.5rem";
  if (placement.edge === "top") {
    return {
      ...horizontal,
      top: `calc(${edge} + env(safe-area-inset-top, 0px) + ${viewport.offsetTop}px)`,
    };
  }
  return {
    ...horizontal,
    bottom: `calc(${edge} + env(safe-area-inset-bottom, 0px) + ${viewport.bottomOffset}px)`,
  };
}

const NARROW_FILTER_GOALS = new Set([
  "vault.item.favorite",
  "vault.item.accounts",
]);
const NARROW_FILTER_TARGETS = new Set([
  "vault.filter.favorites",
  "vault.filter.logins",
]);
const GATE_CREATE = new Set(["unlock.create"]);
const GATE_EDITOR = new Set([
  "item.editor.username",
  "editor.generate-password",
  "item.editor.save",
]);
// An open editor hides New item on a phone; Back never returns to it.
const ITEM_EDITOR_GOALS = new Set([
  "vault.item.first",
  "vault.item.existing",
  "vault.item.password-options",
]);
const BACK_BLOCKED_TARGETS = new Set([
  "item.editor.name",
  "item.copy-generated",
  "editor.password-options",
  "editor.generate-password",
]);

function narrowFilterHidden(goal: string, target: string): boolean {
  if (!(NARROW_FILTER_GOALS.has(goal) && NARROW_FILTER_TARGETS.has(target))) {
    return false;
  }
  return (
    isKnownGuidePredicate("shell.narrow") && readGuidePredicate("shell.narrow")
  );
}

function gateCanReturn(tour: GuideTourView, target: string): boolean {
  if (GATE_CREATE.has(target)) return true;
  return tour.count === FIRST_VAULT_SHELL_STEPS && GATE_EDITOR.has(target);
}

/** Keep Back from returning to controls removed by an earlier action. */
export function canReturn(
  guide: GuideRuntimeSnapshot,
  tour: GuideTourView,
): boolean {
  const goal = guide.goal ?? "";
  const target = tour.target ?? "";
  if (!tour.canBack || narrowFilterHidden(goal, target)) return false;
  if (goal === "gate.front-door") return gateCanReturn(tour, target);
  if (
    (target === "item.editor.name" || target === "item.editor.save") &&
    (goal === "vault.item.create" || goal === "vault.item.edit")
  )
    return false;
  return !(ITEM_EDITOR_GOALS.has(goal) && BACK_BLOCKED_TARGETS.has(target));
}
