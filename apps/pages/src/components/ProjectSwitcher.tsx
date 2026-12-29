import { IconSettings } from "./Icons.js";
/**
 * The `@tomb` segment of the shell prompt — swaps the vault everything else
 * lives in (ADR 0089).
 *
 * The popover is the same list the front door shows, with names now that a
 * tomb is open. Its header says what a switch costs — it locks this vault —
 * because the store cannot carry a key into a tomb sealed with a different
 * one. The exception is a vault that shares this session's key: its row says
 * "opens without a prompt", and that is what happens.
 *
 * Swapping locks the previous vault and rehydrates the next project's keys
 * in this tab. A full reload would drop the in-memory Identity session
 * (guest included) and force a reconnect; locking the vault is enough to
 * keep the previous project's key from surviving into the next one.
 */

import { settingsPath } from "@opensesame/app-core/lib/crumbs.js";
import { isGuestVaultId } from "@opensesame/app-core/lib/guest-vault-id.js";
import {
  type PagesProject,
  createProject,
  projectsState,
  setActiveProject,
  subscribeProjects,
} from "@opensesame/app-core/lib/projects.js";
import {
  GUEST_TOMB,
  vaultStore,
} from "@opensesame/app-core/lib/vault/store.js";
import {
  type DeviceVault,
  enterActiveProjectScope,
  guestVaultLabel,
  switchVault,
  vaultLabel,
} from "@opensesame/app-core/lib/vaults.js";
import { useCallback, useId, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { useDeviceVaults } from "../bindings/vaults.js";
import { isTouchPointer } from "../lib/gestures.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { FailureNotice } from "./FailureNotice.js";
import { GlyphMark } from "./GlyphMark.js";
import { IconPlus } from "./Icons.js";
import { PromptGlyph } from "./PromptGlyph.js";
import { glyphStandsForName } from "./prompt-glyph.js";
import { useHold } from "./use-hold.js";
import { VaultList } from "./VaultList.js";
export type ProjectSwitcherProps = {
  accountLabel?: string;
  glyphHost?: HTMLElement | null;
};

/** The open vault's own label, else what its project is called. */
function projectLabel(
  active: PagesProject | undefined,
  vaults: readonly DeviceVault[],
): string {
  if (!active) return "personal";
  const row = vaults.find((v) => v.id === active.id && v.state === "open");
  return row?.label ?? vaultLabel(active);
}

/** A vault named like the account beside it would read as the account twice. */
function segmentName(label: string, accountLabel: string | undefined): string {
  const account = accountLabel?.trim().toLowerCase();
  if (label.trim().toLowerCase() !== account) return label;
  return account === "vault" ? "current vault" : "vault";
}

function ProjectSwitcherDefault({
  glyphHost,
  accountLabel,
}: ProjectSwitcherProps = {}) {
  const state = useSyncExternalStore(subscribeProjects, projectsState);
  const navigate = useNavigate();
  const promptRef = useGuideTarget<HTMLButtonElement>("prompt.tomb");
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const [draftName, setDraftName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const active =
    state.projects.find((project) => project.id === state.activeId) ??
    state.projects[0];
  const snapshot = vaultStore.getSnapshot();
  const guestOpen =
    snapshot.status === "unlocked" &&
    (snapshot.guest || isGuestVaultId(snapshot.tomb));
  const vaults = useDeviceVaults();

  function close(): void {
    setOpen(false);
    setDraftName("");
    setError(null);
  }

  // Held, the segment does what pressing it does: the list of vaults, by name.
  const hold = useHold(
    useCallback(() => setOpen(true), []),
    glyphStandsForName,
  );
  const bindSegment = useCallback(
    (element: HTMLButtonElement | null) => {
      promptRef(element);
      hold.bind(element);
    },
    [promptRef, hold.bind],
  );
  // A duress decoy is isolated like a guest but drawn as the vault it was typed at.
  const guestShown = guestOpen && !snapshot.decoy;
  const label = guestShown
    ? (vaults.find((vault) => vault.id === snapshot.tomb)?.label ??
      guestVaultLabel())
    : projectLabel(active, vaults);
  const name = segmentName(label, accountLabel);

  async function swap(vault: DeviceVault): Promise<void> {
    if (vault.state === "open") {
      close();
      return;
    }
    try {
      if (vault.kind === "guest") {
        // The guest road or one protected guest vault, by its own id.
        await switchVault(vault.id);
      } else {
        await setActiveProject(vault.id);
        await afterProjectChange(vault.sharedKey);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    close();
  }

  async function create(): Promise<void> {
    try {
      // The prompt's quick-create keeps the old road: the new vault shares
      // this session's key. The Manage panel is where that becomes a choice.
      // A guest has no key to share; its new vault gets its own ceremony.
      const carryUnlock = vaultStore.isUnlocked() && !guestOpen;
      const project = await createProject(draftName);
      await setActiveProject(project.id);
      await afterProjectChange(carryUnlock);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    close();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape forwarding only — focus and actions stay on the button and menu inside
    <div
      className="project-switcher"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.querySelector("button")?.focus();
        close();
      }}
    >
      <button
        ref={bindSegment}
        type="button"
        className="prompt__seg prompt__seg--tomb prompt__seg--glyph"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={name}
        title="Switch vault"
        onClick={() => {
          if (hold.consumeHold()) return;
          if (open) close();
          else setOpen(true);
        }}
        onContextMenu={(event) => {
          // A finger held here is asking for the vaults, not for the
          // session menu the prompt answers a right-click with.
          if (!isTouchPointer() || !glyphStandsForName(event.currentTarget))
            return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <PromptGlyph glyphHost={glyphHost}>
          <GlyphMark
            className="prompt__glyph"
            kind="vault"
            id={guestShown ? GUEST_TOMB : (active?.id ?? "personal")}
          />
        </PromptGlyph>
        <span className="prompt__name">{name}</span>
      </button>

      {open ? (
        <>
          <div
            className="project-switcher__backdrop"
            onClick={() => {
              if (!hold.consumeHold()) close();
            }}
            aria-hidden="true"
          />
          <section
            id={menuId}
            className="project-switcher__menu"
            aria-label="Vaults on this device"
          >
            <div className="project-switcher__head">
              <p className="project-switcher__label">Vaults on this device</p>
              <span className="project-switcher__cost">
                switching locks this one
              </span>
            </div>
            <VaultList
              vaults={vaults}
              density="menu"
              onPick={(vault) => void swap(vault)}
            />

            <form
              className="project-switcher__new"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <input
                type="text"
                value={draftName}
                placeholder="New vault name"
                aria-label="New vault name"
                onChange={(event) => {
                  setDraftName(event.target.value);
                  setError(null);
                }}
              />
              <button
                type="submit"
                aria-label="Create a new vault"
                title="Create a new vault with this vault's key"
                disabled={draftName.trim().length === 0}
              >
                <IconPlus size={14} />
              </button>
            </form>
            <div className="project-switcher__foot">
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  close();
                  navigate(settingsPath("vaults"));
                }}
                aria-label="Manage"
                title="Manage"
              >
                <IconSettings size={17} />
              </button>
            </div>
            <FailureNotice
              id="project-switcher:error"
              title="Vault"
              message={error}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}

/**
 * After the active project changed: bring its keys into this tab and hand the
 * store its scope. `carryUnlock` is the shared-key road (a new tomb is forked
 * with this session's key; a sealed one opens with it when the wrap matches);
 * otherwise the swap locks, and the unlock screen for that vault is next.
 */
async function afterProjectChangeDefault(carryUnlock: boolean): Promise<void> {
  await enterActiveProjectScope(carryUnlock);
}

export const projectSwitcherSeams = {
  ProjectSwitcher: ProjectSwitcherDefault,
  afterProjectChange: afterProjectChangeDefault,
};

export async function afterProjectChange(carryUnlock: boolean): Promise<void> {
  return projectSwitcherSeams.afterProjectChange(carryUnlock);
}

export function ProjectSwitcher(props: ProjectSwitcherProps = {}) {
  const Impl = projectSwitcherSeams.ProjectSwitcher;
  return <Impl {...props} />;
}
