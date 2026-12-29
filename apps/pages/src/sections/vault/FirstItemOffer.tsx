import type { ComponentProps, ReactNode } from "react";
import {
  IconDownload,
  IconNote,
  IconPlay,
  IconPlus,
  IconPower,
} from "../../components/Icons.js";
import type { VaultPane } from "../../lib/vault-list-path.js";
/**
 * A truly empty vault's first-run offer: the one moment the empty state
 * carries acting keys (DESIGN.md § Empty states, first-run carve-out),
 * because there is no list to act on yet and the app is new to the person
 * looking at it.
 *
 * Creating a password goes straight to the editor. The separate walkthrough
 * is optional, and a browser export can start an import from the same pane.
 * The offer disappears once anything is sealed.
 *
 * A Minimal vault has no password type at all (ADR 0153), so there the first
 * road is the switch that gives it one (`PasswordTypesRoad`, ADR 0221); the
 * first password action follows once the types are on.
 *
 * Import is the `vault.interop-formats` capability's (ADR 0130), so this
 * offer neither loads it nor owns its sheet: it stands only while that
 * capability's Import command is registered, walks the export, and holds
 * the chosen file for the Import key to read — the same hand-off the front
 * door makes (ADR 0188). The sheet therefore outlives this offer, which is
 * gone the moment the import seals its first item.
 */

import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { isCreatableItemKind } from "@opensesame/app-core/lib/item-kinds.js";
import { guideGoal } from "@opensesame/app-core/tutorial/registry/goals.js";
import type { CapabilityState } from "@opensesame/capability-composition";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useComposition } from "../../bindings/capabilities.js";
import { useContributions } from "../../bindings/contributions.js";
import { FailureNotice } from "../../components/FailureNotice.js";
import { landFocus } from "../../lib/focus.js";
import { useGuidedImport } from "../../screens/unlock/ImportRoad.js";
import { SupportContext } from "../../tutorial/support-context.js";

/** Walk the export, then hold the file for the vault's own Import key. */
function GuidedImportOffer() {
  const guided = useGuidedImport();
  return (
    <>
      <button
        type="button"
        className="icon-btn empty__first-key"
        aria-haspopup="dialog"
        onClick={guided.open}
        aria-label="Import passwords instead"
        title="Import passwords instead"
      >
        <IconDownload size={17} />
      </button>
      {guided.element}
    </>
  );
}

/** The capability that gives the vault its login, card and note types. */
const PASSWORD_TYPES = "vault.derived-records";

/** The three facts of a capability that decide whether its switch is offered. */
export type PasswordTypesState = Pick<
  CapabilityState,
  "distributed" | "permitted" | "approved"
>;

/** A build made without the types may leave them out of its plan. */
const NOT_SHIPPED: PasswordTypesState = {
  distributed: false,
  permitted: false,
  approved: false,
};

/**
 * Whether this vault has no password type yet and could have one: a Minimal
 * installation, or one whose setup was skipped (ADR 0153), where the plan
 * carries the item types and permits them but nobody has switched them on. A
 * plan that does not ship them, or an operator who withheld them, is not
 * offered a switch it could not honour; nor is a plan that has not resolved.
 */
export function passwordTypesMissing(
  state: PasswordTypesState | undefined,
): boolean {
  return state?.distributed === true && state.permitted && !state.approved;
}

export const firstItemOfferSeams = {
  /** What the plan says of the item types now, or undefined before it resolves. */
  usePasswordTypes: (): PasswordTypesState | undefined => {
    const { plan } = useComposition();
    return plan
      ? (plan.capabilities[PASSWORD_TYPES] ?? NOT_SHIPPED)
      : undefined;
  },
  /**
   * Whether an account can already be made here. The item types as a whole
   * may be off while the Account pack was switched on by itself in Settings
   * › Item types; that vault has passwords and is not told it has none.
   */
  accountCreatable: (): boolean => isCreatableItemKind("account"),
  /**
   * The switch, loaded on the press: it is no part of a vault that already
   * has types. It commits against the composition as it stands at the press.
   */
  turnOnPasswordTypes: async (): Promise<string | null> => {
    const { commitPasswordsOnboarding } = await import(
      "./passwords-onboarding.js"
    );
    return commitPasswordsOnboarding(
      capabilityPorts.compositionStore.getSnapshot(),
    );
  },
};

/**
 * A Minimal vault's first road (ADR 0221): it holds plain secrets only, and a
 * person who came for a password manager finds no password in it. One press
 * switches the item types on — the same commit, with the same consent
 * receipt, as the switch in Settings › Features — and the first
 * password action takes this road's place.
 */
function PasswordTypesRoad({ createPath }: { createPath: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const turnOn = useCallback(() => {
    if (busy) return;
    setBusy(true);
    void firstItemOfferSeams
      .turnOnPasswordTypes()
      .then(setNotice, () => setNotice("Passwords could not be turned on."))
      .finally(() => setBusy(false));
  }, [busy]);
  return (
    <>
      <p className="empty__first-note">
        You can save private text and files now. Turn on passwords to save
        logins, too.
      </p>
      <button
        type="button"
        className="icon-btn empty__first-key"
        disabled={busy}
        aria-busy={busy}
        onClick={turnOn}
        aria-label="Turn on passwords, cards and notes"
        title="Turn on passwords, cards and notes"
      >
        <IconPower size={17} />
      </button>
      <Link
        className="icon-btn empty__first-key"
        to={createPath}
        aria-label="Save private text"
        title="Save private text"
      >
        <IconNote size={17} />
      </Link>
      <FailureNotice
        id="vault:first-run-password-types"
        title="Passwords"
        message={notice}
      />
    </>
  );
}

/** `/vault/new/<kind>`: the kind a narrowed list's New item makes. */
const NAMED_KIND = /^\/vault\/new\/([^/?#]+)/;

/**
 * Both ways in are about passwords, so the offer stands only where New item
 * makes an account: the unfiltered list, or one narrowed to accounts. On a
 * list narrowed to another kind the walkthrough would describe website,
 * username and password fields that its editor does not have.
 */
function makesAccount(createPath: string): boolean {
  const kind = NAMED_KIND.exec(createPath)?.[1];
  return kind === undefined || kind === "account";
}

export function FirstItemOffer({
  createPath,
  listedCount,
  inTrash,
}: {
  createPath: string;
  /** Everything sealed, trash included: the offer stands only at zero. */
  listedCount: number;
  inTrash: boolean;
}) {
  const support = useContext(SupportContext);
  const passwordTypes = firstItemOfferSeams.usePasswordTypes();
  const first = guideGoal("vault.item.first");
  const roads = useRef<HTMLDivElement>(null);
  // Until a plan resolves, the vault is taken to have passwords.
  const textOnly =
    passwordTypes?.approved === false &&
    !firstItemOfferSeams.accountCreatable();
  const needsTypes = textOnly && passwordTypesMissing(passwordTypes);
  // Turning the types on replaces the switch with the first-password road,
  // and takes the pressed key with it. Where that left focus on nothing, it
  // lands on the road that took its place, ready for the next press.
  const hadSwitch = useRef(needsTypes);
  useEffect(() => {
    const replaced = hadSwitch.current && !needsTypes;
    hadSwitch.current = needsTypes;
    if (!replaced) return;
    const lost =
      document.activeElement === null ||
      document.activeElement === document.body;
    if (lost) landFocus(roads.current?.querySelector(".empty__first-key"));
  }, [needsTypes]);
  const canImport = useContributions("vault-command").some(
    (command) => command.id === "import",
  );
  if (listedCount > 0 || inTrash || !makesAccount(createPath)) return null;
  if (textOnly) {
    return (
      <div className="empty__first" ref={roads}>
        {needsTypes ? (
          <PasswordTypesRoad createPath={createPath} />
        ) : (
          // No switch here could give this vault passwords.
          <Link
            className="icon-btn empty__first-key"
            to={createPath}
            aria-label="Save private text"
            title="Save private text"
          >
            <IconNote size={17} />
          </Link>
        )}
        {canImport ? <GuidedImportOffer /> : null}
      </div>
    );
  }
  return (
    <div
      className="empty__first"
      ref={roads}
      data-offers-tour={support && first ? first.id : undefined}
    >
      <Link
        className="icon-btn empty__first-key"
        to={createPath}
        aria-label="Add your first password"
        title="Add your first password"
      >
        <IconPlus size={17} />
      </Link>
      {support && first ? (
        <button
          type="button"
          className="icon-btn empty__first-key"
          onClick={() => void support.startGuide(first.guide, "authored")}
          aria-label="Walk me through it"
          title="Walk me through it"
        >
          <IconPlay size={17} />
        </button>
      ) : null}
      {canImport ? <GuidedImportOffer /> : null}
    </div>
  );
}

/**
 * Where the first-run offer stands among the vault's panes. Both panes stay
 * mounted on a phone, so the roads are drawn in one only: on the section tree
 * a phone lands on (ADR 0221), and in the list everywhere else.
 */
export function firstRunPlacement(
  narrow: boolean,
  showing: VaultPane,
  offer: ComponentProps<typeof FirstItemOffer>,
): { tree: ReactNode; list: ReactNode } {
  const element = <FirstItemOffer {...offer} />;
  return narrow && showing === "tree"
    ? { tree: element, list: null }
    : { tree: null, list: element };
}
