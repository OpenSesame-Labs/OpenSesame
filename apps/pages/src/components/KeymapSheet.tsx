import { keymapCommands } from "@opensesame/app-core/lib/keymap/commands.js";
import {
  loadKeymap,
  subscribeKeymap,
} from "@opensesame/app-core/lib/keymap/store.js";
import { useRef, useSyncExternalStore } from "react";
import { useContributions } from "../bindings/contributions.js";
import { gestureHelpRows } from "../lib/gesture-help.js";
import {
  motionAccessSnapshot,
  subscribeMotionAccess,
} from "../lib/gesture-motion.js";
import { isTouchPointer, keymapLabel } from "../lib/gestures.js";
import { keymapHelp } from "../lib/keymap.js";
import { useModalFocus } from "../lib/modal-focus.js";
import { IconX } from "./Icons.js";

export function KeymapSheet({
  open,
  close,
}: {
  open: boolean;
  close: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  useModalFocus(open, sheetRef, closeRef, close);
  // Re-render when a jump, the voice or the share is registered or revoked; the rows themselves come
  // from the same accessor the handler binds, so the sheet cannot advertise a
  // key the handler would swallow.
  useContributions("keymap-jump");
  const [assist] = useContributions("command-assist");
  useContributions("secret-share");
  const keymap = useSyncExternalStore(subscribeKeymap, loadKeymap, loadKeymap);
  // Under a finger the keys are not what is there to learn: the gestures are.
  const touch = isTouchPointer();
  const title = keymapLabel(touch);
  // Drawn from the keys in force (ADR 0156): a key moved onto another command
  // is on that command, and one taken away is gone, so the sheet never
  // promises a key the handler would not run.
  const motion = useSyncExternalStore(
    subscribeMotionAccess,
    () => motionAccessSnapshot() !== "unsupported",
    () => false,
  );
  const rows = touch
    ? gestureHelpRows({ config: keymap, motion })
    : keymapHelp({ config: keymap, commands: keymapCommands() });

  if (!open) return null;
  return (
    <div className="sheet-layer">
      <button
        type="button"
        className="scrim"
        aria-label="Close"
        onClick={close}
      />
      <section
        ref={sheetRef}
        className="sheet keymap"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="sheet__head">
          <div className="sheet__grow">
            <h2>{title}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="Close"
            onClick={close}
            title="Close"
          >
            <IconX size={18} />
          </button>
        </div>
        <div className="sheet__body">
          <h3>Voice and typed commands</h3>
          <p>
            {assist?.Voice
              ? "Type a command or tap the mic. Tap again to run. Never dictate secrets."
              : "Type a command or say a button name using your device’s voice controls."}{" "}
            Try “new item” or “next item”.
          </p>
          <table className="keymap__table">
            <tbody>
              {rows.map(([keys, action]) => (
                <tr key={`${keys}\u0000${action}`}>
                  <th scope="row">
                    <kbd>{keys}</kbd>
                  </th>
                  <td>{action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
