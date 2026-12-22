import { useCallback } from "react";
import { Link } from "react-router";
import { useContributions } from "../../bindings/contributions.js";
import {
  type MenuOpening,
  openContextMenu,
} from "../../components/context-menu/menu-model.js";
import { IconPlus } from "../../components/Icons.js";
import { useNarrow } from "../../lib/use-narrow.js";
import { AddSlide } from "./AddSlide.js";
import { type AddEntry, addEntries } from "./add-menu.js";
import { useAddSlide } from "./add-slide.js";
import { PasswordsOnboardingOffer } from "./passwords-onboarding-offer.js";
import { useListTypeScope } from "./VaultActions.js";
import "./new-item-fab.css";

/** Run an entry the person chose, by the slide or by the menu. */
function chooseEntry(entry: AddEntry): void {
  entry.run();
}

/**
 * The other ways to add as a menu: the road for a keyboard, a screen reader
 * or a mouse, none of which can hold and slide. Lifting a held finger without
 * selecting a slide zone opens the same menu.
 */
function openAddMenu(event: MenuOpening, anchor: Element | null): void {
  const listed = addEntries();
  if (listed.length === 0) return;
  const entries = listed.map((entry) => ({
    id: entry.id,
    label: entry.label,
    run: () => chooseEntry(entry),
  }));
  openContextMenu(event, anchor, "Add actions", [entries]);
}

/**
 * A phone's Add button, pinned to the bottom corner of the pane.
 *
 * It sits in the vault's own box rather than in a row at the top: the pane
 * does not scroll (its rows do), so the button is always where the thumb is,
 * above the pane's status line and clear of the statusline's prompt. The list
 * pads its last row past it so nothing is ever stranded underneath.
 *
 * The `+` is one tap. Holding it draws a drag area around it, with the other
 * ways to add named on it, slid to and let go there (`AddSlide`). Letting go
 * anywhere else opens those ways as a menu that stays after the lift, to be
 * tapped. The whole vault's Import and Export are not among them: they sit
 * beside the vault's name and lock in the header. It is a sharp
 * square, like every control (DESIGN.md § Shapes).
 */
export function NewItemFab({
  to,
  fabRef,
  shown,
}: {
  to: string;
  /** The shell's record of where New item is, for focus and the guide. */
  fabRef?: (element: HTMLAnchorElement | null) => void;
  /** Where the button is drawn: a phone's list only, never the tree, an item or the trash. */
  shown: boolean;
}) {
  const narrow = useNarrow();
  if (!narrow) return null;
  return (
    <>
      {shown ? <AddButton to={to} fabRef={fabRef} /> : null}
      <AddFlows />
    </>
  );
}

/**
 * The flows the Add button starts in one type's list — that type's Import and
 * Export — mounted beside it: they draw nothing but their sheets. A file
 * chosen at the door is the whole vault's, taken by the header's Import key
 * (ADR 0188), never by one of these.
 */
function AddFlows() {
  const scope = useListTypeScope();
  const flows = useContributions("vault-command");
  if (scope === null) return null;
  return flows.map(({ id, TypeEntry }) =>
    TypeEntry ? <TypeEntry key={`${id}:${scope.typeId}`} {...scope} /> : null,
  );
}

function AddButton({
  to,
  fabRef,
}: {
  to: string;
  fabRef?: (element: HTMLAnchorElement | null) => void;
}) {
  const openMenuOnLift = useCallback(
    (lift: { clientX: number; clientY: number; anchor: HTMLElement }) =>
      openAddMenu(
        {
          clientX: lift.clientX,
          clientY: lift.clientY,
          preventDefault: () => undefined,
        },
        lift.anchor,
      ),
    [],
  );
  const slide = useAddSlide(chooseEntry, openMenuOnLift);
  const plusRef = useCallback(
    (element: HTMLAnchorElement | null) => fabRef?.(element),
    [fabRef],
  );
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the wrapper only replaces the context menu of the link it wraps; every action stays on that link */}
      <div
        className="fab"
        data-own-hold=""
        onContextMenu={(event) => {
          // Never the link's own menu; and a held finger's is the slide's.
          event.preventDefault();
          if (slide.holding()) return;
          openAddMenu(event, event.currentTarget);
        }}
      >
        <Link
          ref={plusRef}
          className="fab__add"
          aria-label="New item"
          title="New item (n)"
          to={to}
          draggable={false}
          {...slide.bind}
        >
          <IconPlus size={24} />
        </Link>
      </div>
      {slide.state ? <AddSlide slide={slide.state} /> : null}
      <PasswordsOnboardingOffer placement="add-menu" />
    </>
  );
}
