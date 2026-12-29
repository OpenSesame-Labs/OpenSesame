import { useState } from "react";
import { useNavigate } from "react-router";
import { lockAfterDraft } from "../lib/sw-update-guard.js";
import { useVaultStore } from "../lib/vault/hooks.js";
import { VaultTransferKeys } from "../sections/vault/VaultActions.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { AccountSwitcher } from "./AccountSwitcher.js";
import { openContextMenu } from "./context-menu/menu-model.js";
import { IconLock } from "./Icons.js";
import { ProjectSwitcher } from "./ProjectSwitcher.js";
import { sessionSections, useSections } from "./RailRows.js";
import { VaultShareSeat } from "./vault-share-seat.js";

export function LockKey() {
  const store = useVaultStore();
  const ref = useGuideTarget<HTMLButtonElement>("shell.lock");
  return (
    <button
      ref={ref}
      type="button"
      className="icon-btn"
      onClick={() => lockAfterDraft(store)}
      aria-label="Lock vault"
      title="Lock vault"
    >
      <IconLock size={18} />
    </button>
  );
}

export function SessionPrompt({
  showLock = true,
  header = false,
}: {
  showLock?: boolean;
  header?: boolean;
}) {
  const [accountLabel, setAccountLabel] = useState("");
  const [vaultGlyphHost, setVaultGlyphHost] = useState<HTMLElement | null>(
    null,
  );
  const [accountGlyphHost, setAccountGlyphHost] = useState<HTMLElement | null>(
    null,
  );
  const navigate = useNavigate();
  const sections = useSections();
  const roots = sessionSections(sections);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the prompt only offers its sections as a context menu; every action stays on its own keys
    <div
      className={header ? "rail__prompt header-prompt" : "rail__prompt"}
      onContextMenu={(event) => {
        if (roots.length === 0) return;
        // A sheet the vault's keys open is drawn inside the prompt: its fields
        // keep the browser's own menu (paste), never the Session one.
        const target = event.target;
        if (target instanceof Element && target.closest('[role="dialog"]'))
          return;
        openContextMenu(event, event.currentTarget, "Session", [
          roots.map((root) => ({
            id: root.id,
            label: root.label,
            hint: `g ${root.jump}`,
            run: () => navigate(root.to),
          })),
        ]);
      }}
    >
      {header ? (
        <>
          <span className="header-prompt__glyphs" aria-hidden="true">
            <span ref={setAccountGlyphHost} />
            <span ref={setVaultGlyphHost} />
          </span>
          <AccountSwitcher
            onLabel={setAccountLabel}
            glyphHost={accountGlyphHost}
          />
          <span className="prompt__dim" aria-hidden="true">
            @
          </span>
          <ProjectSwitcher
            accountLabel={accountLabel}
            glyphHost={vaultGlyphHost}
          />
          <VaultShareSeat />
          <span className="header-prompt__keys">
            <VaultTransferKeys />
            {showLock ? <LockKey /> : null}
          </span>
        </>
      ) : (
        <>
          <div className="prompt__line prompt__line--account">
            <AccountSwitcher onLabel={setAccountLabel} />
            <span className="prompt__dim" aria-hidden="true">
              @
            </span>
          </div>
          <div className="prompt__line prompt__line--vault">
            <ProjectSwitcher accountLabel={accountLabel} />
            <span className="prompt__dim prompt__dim--path" aria-hidden="true">
              :/
            </span>
            <VaultShareSeat />
            {showLock ? <LockKey /> : null}
          </div>
        </>
      )}
    </div>
  );
}
