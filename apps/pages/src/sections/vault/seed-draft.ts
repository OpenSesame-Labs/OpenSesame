/**
 * How a new draft is seeded before the person has touched anything.
 *
 * Two questions, kept out of the form because they are not the form's: which
 * type this draft is (the route's, or the first this installation may create),
 * and what the link may fill in. Link values are refused on anything secret,
 * and that refusal is the error the form opens with.
 *
 * A form a person fills in opens with no invented name or user name: they read
 * as somebody's real account and have to be deleted first (ADR 0232). The
 * password it makes stays, because that is what a new login needs. A program
 * that asks for a draft still gets the made-up labels (`newItemDraft`).
 *
 * And the one exception: a draft the person had begun and was taken away from
 * is held for them, and seeds the form when they come back to it.
 */
import { defaultCreatableKind } from "@opensesame/app-core/lib/item-kinds.js";
import {
  appendStatusNotice,
  dismissNotice,
} from "@opensesame/app-core/lib/notices.js";
import { onVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import {
  acceptsDraftUsername,
  draftWebsite,
  generateDraftLabels,
  isGeneratedDraftName,
  newItemDraft,
  prefillNewDraft,
} from "@opensesame/app-core/lib/vault/new-draft.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { isString } from "@opensesame/os-domain";
import {
  type Folder,
  type VaultItem,
  itemTypeId,
} from "@opensesame/vault-core";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { withoutListContext } from "../../lib/vault-list-path.js";

const MADE_UP_USERNAME = /^user_[0-9a-f]{16}$/;

/** Only fresh forms get these defaults. Edits and resumed drafts keep their choices. */
function newFormDraft(draft: VaultItem): VaultItem {
  // A share is made in one press, under the name it is given here.
  if (draft.kind === "drop") return draft;
  const typeId = itemTypeId(draft);
  const name = isGeneratedDraftName(draft.name, typeId) ? "" : draft.name;
  if (draft.kind === "account" || draft.kind === "passkey") {
    const username = MADE_UP_USERNAME.test(draft.username)
      ? ""
      : draft.username;
    if (draft.kind === "account") {
      const methods = draft.methods.map((method) =>
        method.type === "password" ? { ...method, pepper: false } : method,
      );
      return { ...draft, name, username, methods };
    }
    return { ...draft, name, username };
  }
  if (draft.kind === "typed" && acceptsDraftUsername(typeId)) {
    const { username } = draft.values;
    const madeUp = isString(username) && MADE_UP_USERNAME.test(username);
    return madeUp
      ? { ...draft, name, values: { ...draft.values, username: "" } }
      : { ...draft, name };
  }
  return { ...draft, name };
}

/** An empty form of one type, under a name the person already typed, if any. */
export const blankDraft = (typeId: string, name?: string): VaultItem =>
  newFormDraft(newItemDraft(typeId, name));

/**
 * The name to carry to another type: what the person typed. A name the
 * previous type generated belongs to that type, so it stays behind.
 */
export const typedName = (draft: VaultItem): string | undefined =>
  isGeneratedDraftName(draft.name, itemTypeId(draft)) ? undefined : draft.name;

/**
 * What a new item is called when it is saved with the name left empty: its
 * website, else its type and a few characters that tell two apart. Saving is
 * never refused for want of a name.
 */
function nameLeftEmpty(draft: VaultItem): string {
  const site = draft.kind === "account" ? draft.uris[0]?.uri.trim() : "";
  if (site) {
    try {
      return draftWebsite(site).hostname.replace(/^www\./, "");
    } catch {
      // A pattern, not an address: it names no one site.
    }
  }
  return generateDraftLabels(itemTypeId(draft)).name;
}

/** The draft as it will be saved: a new one always has a name. */
export function named(
  draft: VaultItem | null,
  mode: "new" | "edit",
): VaultItem | null {
  if (draft === null || mode === "edit") return draft;
  // A certificate takes its common name, and asks for that itself.
  if (draft.name.trim() || draft.kind === "certificate") return draft;
  return { ...draft, name: nameLeftEmpty(draft) };
}

export type SeededDraft = {
  readonly item: VaultItem | null;
  readonly error: string | null;
  /** A draft put back as it was left, with the folder it had chosen. */
  readonly kept?: { readonly folder: Folder | undefined };
};

/**
 * `existing` is the record being edited, or null when creating. A creation
 * route names its own kind; a bare `/vault/new` does not, and must not invent
 * one: a device whose plan excludes account would otherwise open on an account
 * draft wearing an account draft's generated name.
 */
export function seedDraft(
  mode: "new" | "edit",
  existing: VaultItem | undefined,
  kindParam: string | undefined,
  search: URLSearchParams,
): SeededDraft {
  if (mode === "edit") return { item: existing ?? null, error: null };
  const kind = kindParam ?? defaultCreatableKind();
  try {
    // The list the link was pressed on travels with it; it fills in nothing.
    const prefill = withoutListContext(search);
    const item = newFormDraft(prefillNewDraft(kind, prefill));
    return { item, error: null };
  } catch {
    return {
      item: blankDraft(kind),
      error:
        "Link values were refused. Use public metadata parameters or supported field.<id> values; never put secrets in links.",
    };
  }
}

/**
 * Half-written items, by item id. A shortcut, a notice or the Back key can
 * take a person off a form they had begun, and what they typed is not thrown
 * away for it. Memory only, like the vault's own keys, and gone when it locks.
 */
type KeptDraft = {
  readonly item: VaultItem;
  /** The vault it was written in; it is never offered or opened in another. */
  readonly tomb: string;
  /** The saved record the edit began from; an edit never lands on another. */
  readonly from: string | null;
  /** Its folder, which the vault may not have until the item is saved. */
  readonly folder: Folder | undefined;
};

const kept = new Map<string, KeptDraft>();
const noticeId = (itemId: string): string => `vault:kept-draft:${itemId}`;

const openTomb = (): string => vaultStore.getSnapshot().tomb;

function forget(gone: (draft: KeptDraft) => boolean): void {
  for (const [itemId, draft] of kept) {
    if (!gone(draft)) continue;
    dismissNotice(noticeId(itemId));
    kept.delete(itemId);
  }
}

onVaultLock(() => forget(() => true));
// A vault made or opened with this session's key takes over without a lock
// being told of it.
vaultStore.subscribe(() => {
  if (kept.size > 0) forget((draft) => draft.tomb !== openTomb());
});

/** The kept draft a link asks for. Only its random id is in the address. */
const KEPT_PARAM = "draft";
export const readKeptDraftId = (search: URLSearchParams): string | null =>
  search.get(KEPT_PARAM);

function seedKept(
  keptId: string | null,
  mode: "new" | "edit",
  existing: VaultItem | undefined,
): SeededDraft | null {
  const draft = keptId === null ? undefined : kept.get(keptId);
  if (draft === undefined || draft.tomb !== openTomb()) return null;
  const back = {
    item: draft.item,
    error: null,
    kept: { folder: draft.folder },
  };
  if (mode === "new") return back;
  if (existing === undefined) return null;
  if (existing.updatedAt === draft.from) return back;
  return {
    item: existing,
    error:
      "This item was changed since you left it, so your unsaved edit was not put back.",
  };
}

/** The form's opening values: a kept draft when the visit asks for one. */
export function useSeededDraft(
  mode: "new" | "edit",
  existing: VaultItem | undefined,
  kindParam: string | undefined,
  search: URLSearchParams,
): SeededDraft {
  return useMemo(() => {
    const seeded = seedKept(readKeptDraftId(search), mode, existing);
    if (seeded !== null) return seeded;
    const rest = new URLSearchParams(search);
    rest.delete(KEPT_PARAM);
    return seedDraft(mode, existing, kindParam, rest);
  }, [mode, existing, kindParam, search]);
}

/** Whether two drafts hold the same values; every patch makes a new object. */
const sameDraft = (one: VaultItem | null, other: VaultItem): boolean =>
  one === other || JSON.stringify(one) === JSON.stringify(other);

/**
 * Keep what was changed when the form goes away without Save or Cancel, and
 * say so with the way back. The draft itself is compared with how it opened,
 * so a pin or a removed login method counts as much as typing does, and a
 * form nobody changed leaves nothing behind. Neither does one that is being
 * saved: that save finishes on its own.
 */
export function useKeptDraft(
  form: RefObject<HTMLFormElement | null>,
  draft: { readonly current: VaultItem | null },
  folder: { readonly current: Folder | undefined },
  initial: SeededDraft,
  existing: VaultItem | undefined,
): void {
  const { pathname } = useLocation();
  const [search] = useSearchParams();
  const resumed = readKeptDraftId(search);
  const opened = useRef({ pathname, search, tomb: openTomb() });
  const from = useRef<string | null>(null);
  // What the draft is compared with: null for one that was already kept, and
  // undefined once it is saved or cancelled, until the person acts again.
  const before = useRef<VaultItem | null | undefined>(undefined);

  // The form starts over from these values whenever they change.
  useLayoutEffect(() => {
    before.current = initial.kept === undefined ? initial.item : null;
    from.current = existing?.updatedAt ?? null;
  }, [initial, existing]);

  // Passive, so the notice is gone once the draft is back on screen.
  useEffect(() => {
    if (resumed !== null) dismissNotice(noticeId(resumed));
  }, [resumed]);

  useLayoutEffect(() => {
    const element = form.current;
    if (element === null) return;
    const settle = (): void => {
      before.current = undefined;
      const itemId = draft.current?.id;
      if (itemId !== undefined) kept.delete(itemId);
    };
    // Captured, so heard before the control's own handler: the draft is still
    // unchanged, and a Cancel that takes the form away at once (as the shipped
    // renderer does) has already been heard.
    const onAct = (): void => {
      if (before.current === undefined) before.current = draft.current;
    };
    const onClick = (event: Event): void => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-pane-close]")
      )
        settle();
      else onAct();
    };
    element.addEventListener("input", onAct, true);
    element.addEventListener("click", onClick, true);
    element.addEventListener("os-edit-committed", settle);
    return () => {
      element.removeEventListener("input", onAct, true);
      element.removeEventListener("click", onClick, true);
      element.removeEventListener("os-edit-committed", settle);
      const item = draft.current;
      const saving = element.querySelector('.go[aria-busy="true"]') !== null;
      // A drop is sent once from its own form; it is never an item to edit.
      if (item === null || item.kind === "drop" || saving) return;
      if (before.current === undefined || sameDraft(before.current, item))
        return;
      const { tomb } = opened.current;
      if (vaultStore.getSnapshot().status !== "unlocked") return;
      if (tomb !== openTomb()) return;
      keep(
        { item, tomb, from: from.current, folder: folder.current },
        opened.current,
      );
    };
  }, [form, draft, folder]);
}

function keep(
  draft: KeptDraft,
  opened: { pathname: string; search: URLSearchParams },
): void {
  const { item } = draft;
  kept.set(item.id, draft);
  const back = new URLSearchParams(opened.search);
  back.set(KEPT_PARAM, item.id);
  dismissNotice(noticeId(item.id));
  appendStatusNotice({
    id: noticeId(item.id),
    tone: "info",
    title: "Unsaved item kept",
    body: "You left before saving. It stays here until the vault locks.",
    transient: true,
    open: { to: `${opened.pathname}?${back}`, label: "Keep editing" },
  });
}
