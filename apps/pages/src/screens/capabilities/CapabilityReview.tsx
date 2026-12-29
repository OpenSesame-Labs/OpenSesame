import { IconX } from "../../components/Icons.js";
/**
 * Before / after — what Apply would change, from the store's review: first
 * in the words of somebody deciding, then, under Technical details, every
 * claim the receipt binds.
 *
 * The review is the consent object: capabilities enabled and disabled, the
 * modules, egress and permissions the after-plan gains, any worker change
 * or reload, every conflict with the alternative the plan could run instead,
 * and the consent delta the receipt will bind. Apply is the one `.go`;
 * Cancel discards the draft with no side effect at all (CONSENT-02). Escape
 * is Cancel.
 */

import type {
  BrowserPermission,
  CapabilityCatalog,
  CapabilityId,
  CompositionChangeReview,
  EgressClass,
  PlanConflict,
} from "@opensesame/capability-composition";
import { type KeyboardEvent, useEffect, useRef } from "react";
import "../door.css";

function Row({
  name,
  ids,
  titleOf,
}: {
  name: string;
  ids: readonly string[];
  titleOf: (id: string) => string;
}) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{ids.length > 0 ? ids.map(titleOf).join(", ") : "—"}</dd>
    </>
  );
}

function ConflictRow({
  conflict,
  alternatives,
  titleOf,
  onReplace,
}: {
  conflict: PlanConflict;
  alternatives: readonly CapabilityId[];
  titleOf: (id: CapabilityId) => string;
  onReplace: (from: CapabilityId, to: CapabilityId) => void;
}) {
  return (
    <li className="caprev__conflict">
      <p>
        <strong>{titleOf(conflict.capability)}</strong>
        {` — ${conflict.message}`}
      </p>
      {alternatives.length > 0 ? (
        <fieldset
          className="capcard__alts"
          aria-label={`Instead of ${titleOf(conflict.capability)}`}
        >
          {alternatives.map((id) => (
            <button
              key={id}
              type="button"
              className="preset__opt"
              onClick={() => onReplace(conflict.capability, id)}
            >
              <span className="preset__name">{titleOf(id)}</span>
              <span className="preset__kind">instead</span>
            </button>
          ))}
        </fieldset>
      ) : null}
    </li>
  );
}

const identity = (id: string) => id;

function egressLine(review: CompositionChangeReview): string {
  if (review.addedEgress.length === 0) return "—";
  return review.addedEgress
    .map(
      (entry) =>
        `${entry.class} → ${entry.purpose}${entry.automatic ? " (on its own)" : ""}`,
    )
    .join("; ");
}

function workerLine(review: CompositionChangeReview): string {
  const transition = review.workerTransition;
  if (!transition) return "unchanged";
  return `${transition.from ?? "core"} → ${transition.to ?? "core"}`;
}

const REACHES = {
  "application-assets": "more of this app’s own files",
  "external-service": "services on the internet that you choose or set up",
  "peer-or-local-network": "another person’s browser, or devices near you",
  "user-mediated-navigation": "pages and links you open yourself",
} as const satisfies Readonly<Record<EgressClass, string>>;

const ASKS = {
  notifications: "show notifications",
  camera: "use the camera",
  microphone: "use the microphone",
  "clipboard-write": "copy to the clipboard",
  "persistent-storage": "keep its data on this device",
  webauthn: "use your fingerprint, face or security key",
  "web-share": "open the share menu",
  "file-system-access": "open and save files you pick",
} as const satisfies Readonly<Record<BrowserPermission, string>>;

/** The same review as sentences. Only what this change does is said. */
function plainLines(
  review: CompositionChangeReview,
  titleOf: (id: string) => string,
): { term: string; text: string }[] {
  const names = (ids: readonly string[]) => ids.map(titleOf).join(", ");
  const own = (kinds: typeof review.addedEgress) => [
    ...new Set(kinds.map((entry) => REACHES[entry.class])),
  ];
  const asked = review.addedEgress.filter((entry) => !entry.automatic);
  const unasked = review.addedEgress.filter((entry) => entry.automatic);
  return [
    { term: "Turns on", text: names(review.enabled) },
    { term: "Turns off", text: names(review.disabled) },
    { term: "Can connect to", text: own(asked).join("; ") },
    { term: "Connects by itself to", text: own(unasked).join("; ") },
    {
      term: "Can ask to",
      text: review.addedPermissions.map((id) => ASKS[id]).join("; "),
    },
    {
      term: "Afterwards",
      text:
        review.requiresDocumentReload.length > 0 ||
        review.restartRequiredFor.length > 0
          ? "the app may need to start again"
          : "",
    },
    {
      term: "You still need to accept",
      text: names(review.consent.requiredNotAccepted),
    },
  ].filter((line) => line.text !== "");
}

/** Before / after as one list of claims, each read from the review alone. */
function ReviewDelta({
  review,
  titleOf,
}: {
  review: CompositionChangeReview;
  titleOf: (id: string) => string;
}) {
  return (
    <dl className="caprev__delta">
      <Row name="enable" ids={review.enabled} titleOf={titleOf} />
      <Row name="disable" ids={review.disabled} titleOf={titleOf} />
      <Row name="new modules" ids={review.addedModules} titleOf={identity} />
      <dt>new egress</dt>
      <dd>{egressLine(review)}</dd>
      <Row
        name="new permissions"
        ids={review.addedPermissions}
        titleOf={identity}
      />
      <dt>worker</dt>
      <dd>{workerLine(review)}</dd>
      <Row
        name="reload after enabling"
        ids={review.requiresDocumentReload}
        titleOf={titleOf}
      />
      <Row
        name="restart to unload"
        ids={review.restartRequiredFor}
        titleOf={identity}
      />
      <Row
        name="new roots to accept"
        ids={review.consent.addedRoots}
        titleOf={titleOf}
      />
      <Row
        name="new dependencies"
        ids={review.consent.addedDependencies}
        titleOf={titleOf}
      />
      <Row
        name="removed roots"
        ids={review.consent.removedRoots}
        titleOf={titleOf}
      />
      <Row
        name="required, not accepted"
        ids={review.consent.requiredNotAccepted}
        titleOf={titleOf}
      />
    </dl>
  );
}

/** The button says what pressing it does. */
function applyVerb(review: CompositionChangeReview): string {
  const on = review.enabled.length > 0;
  const off = review.disabled.length > 0;
  if (on && !off) return "Turn on";
  if (off && !on) return "Turn off";
  return "Save changes";
}

function ReviewFoot({
  busy,
  blocked,
  verb,
  onApply,
  onCancel,
}: {
  busy: boolean;
  blocked: boolean;
  verb: string;
  onApply: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="caprev__foot">
      <button
        type="button"
        className="plain-key"
        aria-busy={busy}
        disabled={busy || blocked}
        data-testid="capability-apply"
        onClick={onApply}
      >
        {busy ? "Working…" : verb}
      </button>
      <button
        type="button"
        className="icon-btn"
        disabled={busy}
        onClick={onCancel}
        aria-label="Cancel"
        title="Cancel"
      >
        <IconX size={17} />
      </button>
    </div>
  );
}

export function CapabilityReview({
  review,
  catalog,
  alternativesFor,
  busy,
  onApply,
  onCancel,
  onReplace,
}: {
  review: CompositionChangeReview;
  catalog: CapabilityCatalog;
  alternativesFor: (root: CapabilityId) => readonly CapabilityId[];
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
  onReplace: (from: CapabilityId, to: CapabilityId) => void;
}) {
  const frame = useRef<HTMLElement>(null);
  const titleOf = (id: string) =>
    catalog.capabilities.find((entry) => entry.id === id)?.title ?? id;
  // The review takes the keyboard when it opens so Escape and Tab start
  // inside it; the caller lands focus back on the first road when it closes.
  useEffect(() => {
    frame.current?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onCancel();
  };
  const blocked =
    review.conflicts.length > 0 ||
    review.consent.requiredNotAccepted.length > 0;
  return (
    <section
      ref={frame}
      className="caprev"
      tabIndex={-1}
      aria-label="Review changes"
      data-testid="capability-review"
      onKeyDown={onKeyDown}
    >
      <dl className="caprev__plain">
        {plainLines(review, titleOf).map(({ term, text }) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Technical details</summary>
        <ReviewDelta review={review} titleOf={titleOf} />
      </details>
      {review.conflicts.length > 0 ? (
        <ul className="reqs__list" aria-label="Conflicts">
          {review.conflicts.map((conflict) => (
            <ConflictRow
              key={`${conflict.capability}:${conflict.subject}`}
              conflict={conflict}
              alternatives={alternativesFor(conflict.capability)}
              titleOf={titleOf}
              onReplace={onReplace}
            />
          ))}
        </ul>
      ) : null}
      <ReviewFoot
        busy={busy}
        blocked={blocked}
        verb={applyVerb(review)}
        onApply={onApply}
        onCancel={onCancel}
      />
    </section>
  );
}
