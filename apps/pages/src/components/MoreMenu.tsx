import {
  type ConnectorId,
  type ConnectorStatus,
  isOfflineSet,
  needsAttention,
} from "@opensesame/app-core/lib/connectors.js";
import { type RefObject, useCallback, useRef, useState } from "react";
import { useConnectors } from "../bindings/connectors.js";
import { keymapLabel } from "../lib/gestures.js";
import { showKeymapHelp } from "../lib/keymap.js";
import { useModalFocus } from "../lib/modal-focus.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { useSupport } from "../tutorial/session.js";
import { AppearanceChoices } from "./AppearanceChoices.js";
import { ConnectionCeremony, connectorGlyph } from "./ConnectionCeremony.js";
import { IconBell, IconDots, IconHelp, IconTerminal, IconX } from "./Icons.js";
import { InstallMark } from "./InstallMark.js";
import { NotificationsBar, useNoticeCount } from "./NotificationsBar.js";

/**
 * The worst tone in the set, which is the one a single dot has to report.
 * Offline outranks attention because with no network nothing else is knowable;
 * `off` is the resting state of a connector nobody has configured.
 */
function aggregateTone(connectors: ConnectorStatus[]): ConnectorStatus["tone"] {
  if (isOfflineSet(connectors)) return "offline";
  if (needsAttention(connectors) > 0) return "attn";
  if (connectors.length > 0 && connectors.every((c) => c.tone === "live")) {
    return "live";
  }
  return "off";
}

/** The same sentence the desktop bar puts on its group, said of one key. */
function summarize(connectors: ConnectorStatus[]): string {
  if (isOfflineSet(connectors)) return "offline";
  const attention = needsAttention(connectors);
  if (attention === 1) return "1 connection needs setup";
  if (attention > 1) return `${attention} connections need setup`;
  if (connectors.every((c) => c.tone === "live")) return "all connected";
  return "nothing needs setup";
}

const ACTION = {
  live: "Connected",
  attn: "Set up",
  off: "Connect",
  offline: "Offline",
} satisfies Record<ConnectorStatus["tone"], string>;

export function MoreMenu() {
  const connectors = useConnectors();
  const [open, setOpen] = useState(false);
  // The notifications sheet is a sibling of the menu, never a child: closing
  // the menu would unmount it, and leaving the menu open behind it stacks two
  // scrims and squeezes it into a sliver against the bottom edge.
  const [notices, setNotices] = useState(false);
  const [ceremony, setCeremony] = useState<ConnectorId | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // The key is where the connections' state is read at a glance on a phone:
  // its dot is the strip's pips, summed. The rows behind it carry the id too,
  // and the registry resolves to whichever can be pointed at.
  const keyRef = useGuideTarget<HTMLButtonElement>("shell.connectivity");
  const tone = aggregateTone(connectors);
  // The dot is the strip's pips, summed: anything inside that wants a person.
  const waiting = useNoticeCount();
  const attention = tone === "attn" || tone === "offline" || waiting > 0;
  const label = `More — ${summarize(connectors)}`;
  // Stable: `useModalFocus` keeps this in its effect deps, and a fresh
  // arrow each render would re-run the effect — re-focusing Close and
  // taking the keyboard off whatever the person was on. `useConnectors`
  // re-renders on a timer, so that fired on its own.
  const close = useCallback(() => setOpen(false), []);
  const openNotices = useCallback(() => {
    setOpen(false);
    setNotices(true);
  }, []);
  const closeNotices = useCallback(() => setNotices(false), []);
  const openCeremony = useCallback((id: ConnectorId) => {
    setOpen(false);
    setCeremony(id);
  }, []);
  const closeCeremony = useCallback(() => setCeremony(null), []);
  useModalFocus(open, sheetRef, closeRef, close);

  return (
    <>
      <button
        ref={keyRef}
        type="button"
        className={`icon-btn topbar__more${attention ? " is-attn" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <IconDots size={18} />
      </button>

      {open ? (
        <MoreSheet
          connectors={connectors}
          waiting={waiting}
          closeRef={closeRef}
          sheetRef={sheetRef}
          onClose={close}
          onNotices={openNotices}
          onPick={openCeremony}
        />
      ) : null}

      {notices ? (
        <NotificationsBar form="panel" onClose={closeNotices} />
      ) : null}

      {ceremony ? (
        <ConnectionCeremony
          id={ceremony}
          connectors={connectors}
          onClose={closeCeremony}
          onSwitch={(next) => setCeremony(next)}
        />
      ) : null}
    </>
  );
}

/**
 * What the statusline used to hold: notifications, help, the keymap, and the
 * five connectors as named rows rather than as glyphs nobody can tell apart.
 */
function MoreSheet({
  connectors,
  waiting,
  closeRef,
  sheetRef,
  onClose,
  onNotices,
  onPick,
}: {
  connectors: ConnectorStatus[];
  waiting: number;
  closeRef: RefObject<HTMLButtonElement | null>;
  sheetRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onNotices: () => void;
  onPick: (id: ConnectorId) => void;
}) {
  return (
    <div className="sheet-layer">
      <button
        type="button"
        className="scrim"
        aria-label="Close"
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        className="sheet"
        // biome-ignore lint/a11y/useSemanticElements: native <dialog open> inerts the page and paints a blank top-layer surface
        role="dialog"
        aria-label="More"
        aria-modal="true"
      >
        <div className="sheet__head">
          <div className="sheet__grow">
            <h2>More</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            ref={closeRef}
            onClick={onClose}
            title="Close"
          >
            <IconX size={18} />
          </button>
        </div>
        <div className="sheet__body">
          <UtilityRows
            waiting={waiting}
            onClose={onClose}
            onNotices={onNotices}
          />
          <InstallMark form="row" />
          <h3 className="more__head">Appearance</h3>
          <AppearanceChoices />
          <h3 className="more__head">Connections</h3>
          <ConnectionRows connectors={connectors} onPick={onPick} />
        </div>
      </div>
    </div>
  );
}

/** Notifications, help and the keymap: the strip's non-connector business. */
function UtilityRows({
  waiting,
  onClose,
  onNotices,
}: {
  waiting: number;
  onClose: () => void;
  onNotices: () => void;
}) {
  const { support } = useSupport();
  // A phone draws no statusline, so these are where `shell.notifications` and
  // `shell.support` can actually be pointed at. The strip keeps the same ids
  // where it is drawn; the registry resolves to whichever is pointable.
  const bellRef = useGuideTarget<HTMLButtonElement>("shell.notifications");
  const helpRef = useGuideTarget<HTMLButtonElement>("shell.support");
  return (
    <div className="more__rows">
      <button
        ref={bellRef}
        type="button"
        className="more__row"
        aria-haspopup="dialog"
        onClick={onNotices}
      >
        <IconBell size={17} />
        <span className="more__name">Notifications</span>
        <span className={waiting > 0 ? "more__n is-attn" : "more__n"}>
          {waiting === 0 ? "none" : waiting}
        </span>
      </button>
      <button
        ref={helpRef}
        type="button"
        className="more__row"
        onClick={() => {
          onClose();
          support.open();
        }}
      >
        <IconHelp size={17} />
        <span className="more__name">Help</span>
      </button>
      <button
        type="button"
        className="more__row"
        onClick={() => {
          onClose();
          showKeymapHelp();
        }}
      >
        <IconTerminal size={17} />
        <span className="more__name">{keymapLabel()}</span>
      </button>
    </div>
  );
}

/** The five connectors, as the tiles Settings already draws for this list. */
function ConnectionRows({
  connectors,
  onPick,
}: {
  connectors: ConnectorStatus[];
  onPick: (id: ConnectorId) => void;
}) {
  const planesRef = useGuideTarget<HTMLDivElement>("shell.connectivity");
  return (
    <div className="conn-grid" ref={planesRef}>
      {connectors.map((connector) => (
        <button
          key={connector.id}
          type="button"
          className={`conn conn--${connector.tone}`}
          onClick={() => onPick(connector.id)}
        >
          <span className="conn__mark" aria-hidden="true">
            {connectorGlyph(connector.id, 20)}
          </span>
          <span className="conn__grow">
            <span className="conn__name">{connector.name}</span>
            <span className="conn__state">{connector.detail}</span>
          </span>
          <span className="conn__act">{ACTION[connector.tone]}</span>
        </button>
      ))}
    </div>
  );
}
