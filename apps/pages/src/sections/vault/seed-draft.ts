/**
 * How a new draft is seeded before the person has touched anything.
 *
 * Two questions, kept out of the form because they are not the form's: which
 * type this draft is (the route's, or the first this installation may create),
 * and what the link may fill in. Link values are refused on anything secret,
 * and that refusal is the error the form opens with.
 *
 * And the one exception: a draft the person had begun and was taken away from
 * is held for them, and seeds the form when they come back to it.
 */
import { defaultCreatableKind } from "@opensesame/app-core/lib/item-kinds.js";
import {
  appendStatusNotice,
  dismissNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  type RetiredAccountPassword,
  mergeRetiredPasswords,
} from "@opensesame/app-core/lib/vault/account-single-password.js";
import { newSecretFor } from "@opensesame/app-core/lib/vault/generators/index.js";
import { onVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import {
  newItemDraft,
  prefillNewDraft,
} from "@opensesame/app-core/lib/vault/new-draft.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultStatus } from "@opensesame/app-core/lib/vault/store-state.js";
import type { Folder, VaultItem } from "@opensesame/vault-core";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { withoutListContext } from "../../lib/vault-list-path.js";
import { scanRetiredPasswords } from "./use-scan-fill.js";

export type RetiredPasswordMap = Map<
  string,
  readonly RetiredAccountPassword[] | undefined
>;

const LINK_PREFILL_ERROR =
  "Link values were refused. Use public metadata parameters or supported field.<id> values; never put secrets in links.";
const PASSWORD_MINT_ERROR = "Could not prepare a password for this item.";

/**
 * A new account's password method is created with an empty root. The root is
 * minted here, where the editor's draft is made, so the field opens on a
 * password and Save is not blocked until the person taps generate.
 */
function mintDraftPasswords(item: VaultItem): VaultItem {
  if (item.kind !== "account") return item;
  let changed = false;
  const methods = item.methods.map((method) => {
    if (method.type !== "password") return method;
    if (method.sealed || method.secret.trim() !== "") return method;
    if (method.generator.id === "manual" || method.generator.id === "sphinx") {
      return method;
    }
    changed = true;
    return { ...method, secret: newSecretFor(method.generator) };
  });
  return changed ? { ...item, methods } : item;
}

/** Mint at most once. A thrown mint stays a mint error and is not tried again. */
function mintOrKeep(item: VaultItem): SeededDraft {
  try {
    return { item: mintDraftPasswords(item), error: null };
  } catch {
    return { item, error: PASSWORD_MINT_ERROR };
  }
}

function isPrefillRefusal(caught: unknown): boolean {
  return caught instanceof Error && caught.message === "invalid_prefill";
}

function draftError(caught: unknown): string {
  return caught instanceof Error && caught.message
    ? caught.message
    : "Could not open a new item.";
}

/**
 * A blank draft of `kind`, or of the installation's default kind when `kind`
 * itself cannot be built. The form opens on an item either way.
 */
function stampOpenedTomb(draft: SeededDraft, tomb = openTomb()): SeededDraft {
  if (draft.openedTomb !== undefined) return draft;
  if (tomb === "") return draft;
  return { ...draft, openedTomb: tomb };
}

function openBlankDraft(kind: string): SeededDraft {
  try {
    return mintOrKeep(newItemDraft(kind));
  } catch (caught) {
    const fallback = defaultCreatableKind();
    if (fallback === kind) return { item: null, error: draftError(caught) };
    try {
      const minted = mintOrKeep(newItemDraft(fallback));
      return {
        item: minted.item,
        error: minted.error ?? draftError(caught),
      };
    } catch (again) {
      return { item: null, error: draftError(again) };
    }
  }
}

const appliedSeeds = new WeakMap<RetiredPasswordMap, WeakSet<SeededDraft>>();

function appliedSet(map: RetiredPasswordMap): WeakSet<SeededDraft> {
  const found = appliedSeeds.get(map);
  if (found) return found;
  const created = new WeakSet<SeededDraft>();
  appliedSeeds.set(map, created);
  return created;
}

/**
 * Remember retired passwords by item id. Each seed object is applied once.
 * A seed that omits the list leaves the id alone. An explicit empty list
 * clears it. A defined list replaces it.
 * After history succeeds, `clearRetiredPasswords` drops the id and a later
 * render of the same seed does not put the list back, so a failed retry
 * cannot write those secrets onto the account again.
 */
export function rememberRetiredPasswords(
  map: RetiredPasswordMap,
  initial: SeededDraft,
): void {
  const id = initial.item?.id;
  if (id === undefined) return;
  const applied = appliedSet(map);
  if (applied.has(initial)) return;
  applied.add(initial);
  // An omitted list must not wipe a retirement a previous seed already
  // stored. An explicit empty list still clears the id.
  if (initial.retiredPasswords === undefined) return;
  map.set(id, initial.retiredPasswords);
}

/**
 * Item ids whose removed passwords are in history and whose stripped item
 * was stored. `onCommitted` is the only reader, and only after persist
 * returns ok, so a locked save cannot clear the list early.
 */
const historyRecordedIds = new Set<string>();

/** History and the stripped item both landed. The commit event may clear. */
export function noteRetiredHistoryRecorded(itemId: string | undefined): void {
  if (itemId !== undefined) historyRecordedIds.add(itemId);
}

function consumeRetiredHistory(itemId: string | undefined): boolean {
  if (itemId === undefined || !historyRecordedIds.has(itemId)) return false;
  historyRecordedIds.delete(itemId);
  return true;
}

/**
 * What a successful commit does with the retirement list. History plus a
 * finished persist clears it. A locked or empty vault did not archive, so
 * the plaintext is dropped instead of copied back onto the draft. An
 * unlocked vault that has not finished history keeps the list.
 */
export function commitRetirementDisposition(
  historyRecorded: boolean,
  status: VaultStatus,
): "clear" | "keep" {
  if (historyRecorded || status !== "unlocked") return "clear";
  return "keep";
}

/** Drop a retirement that history has already recorded. */
export function clearRetiredPasswords(
  map: RetiredPasswordMap,
  itemId: string | undefined,
): void {
  if (itemId === undefined) return;
  map.delete(itemId);
}

export function retiredPasswordsFor(
  map: RetiredPasswordMap,
  itemId: string | undefined,
): readonly RetiredAccountPassword[] | undefined {
  if (itemId === undefined) return undefined;
  return map.get(itemId);
}

export type SeededDraft = {
  readonly item: VaultItem | null;
  readonly error: string | null;
  /** A draft put back as it was left, with the folder it had chosen. */
  readonly kept?: { readonly folder: Folder | undefined };
  /**
   * Readable passwords removed when an account was collapsed to one live
   * password. Save archives them; dropping the list would drop the secrets.
   */
  readonly retiredPasswords?: readonly RetiredAccountPassword[];
  /**
   * Tomb the draft was opened in. Save pins this once. It is not the tomb
   * read again at save time, which would match the vault to itself.
   */
  readonly openedTomb?: string;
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
  return stampOpenedTomb(seedDraftUnstamped(mode, existing, kindParam, search));
}

function seedDraftUnstamped(
  mode: "new" | "edit",
  existing: VaultItem | undefined,
  kindParam: string | undefined,
  search: URLSearchParams,
): SeededDraft {
  if (mode === "edit") {
    // Extra passwords stay on the draft. The editor shows one and reveals the
    // next when that row is removed. Save archives the ones it drops.
    return { item: existing ?? null, error: null };
  }
  const kind = kindParam ?? defaultCreatableKind();
  try {
    // The list the link was pressed on travels with it; it fills in nothing.
    const prefill = withoutListContext(search);
    return mintOrKeep(prefillNewDraft(kind, prefill));
  } catch (caught) {
    const opened = openBlankDraft(kind);
    if (opened.item === null) return opened;
    if (!isPrefillRefusal(caught)) {
      return { item: opened.item, error: opened.error ?? draftError(caught) };
    }
    return { item: opened.item, error: opened.error ?? LINK_PREFILL_ERROR };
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
  /** Passwords already taken off the draft that history still has to record. */
  readonly retiredPasswords?: readonly RetiredAccountPassword[];
};

const kept = new Map<string, KeptDraft>();
/** Retirement maps still mounted. Lock clears them so plaintext does not linger. */
const liveRetirementMaps = new Set<RetiredPasswordMap>();
const noticeId = (itemId: string): string => `vault:kept-draft:${itemId}`;

/**
 * A retirement map a mounted component holds. Lock clears every registered
 * map, so plaintext never outlives the vault session it belongs to.
 */
export function useLiveRetirementMap(map: RetiredPasswordMap): void {
  useEffect(() => {
    liveRetirementMaps.add(map);
    return () => {
      liveRetirementMaps.delete(map);
    };
  }, [map]);
}

const openTomb = (): string => vaultStore.getSnapshot().tomb;

function forget(gone: (draft: KeptDraft) => boolean): void {
  for (const [itemId, draft] of kept) {
    if (!gone(draft)) continue;
    dismissNotice(noticeId(itemId));
    kept.delete(itemId);
  }
}

onVaultLock(() => {
  historyRecordedIds.clear();
  forget(() => true);
  for (const map of liveRetirementMaps) map.clear();
});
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
    retiredPasswords: draft.retiredPasswords,
    openedTomb: draft.tomb,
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
  const tomb = openTomb();
  return useMemo(() => {
    // `tomb` is read so a vault switch recomputes the memo. seedKept also
    // checks the live tomb; this keeps the two in the same snapshot.
    if (tomb !== openTomb())
      return seedDraft(mode, existing, kindParam, search);
    const seeded = seedKept(readKeptDraftId(search), mode, existing);
    if (seeded !== null) return seeded;
    const rest = new URLSearchParams(search);
    rest.delete(KEPT_PARAM);
    return seedDraft(mode, existing, kindParam, rest);
  }, [mode, existing, kindParam, search, tomb]);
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
  const retiredByItem = useRef<RetiredPasswordMap>(new Map());
  // During render, before the layout effect that may keep the previous draft.
  rememberRetiredPasswords(retiredByItem.current, initial);
  useLiveRetirementMap(retiredByItem.current);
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
    // Cancel and pane-close forget the kept draft only. Clearing retired
    // passwords here runs before the save handler, and the same seed will
    // not put the list back.
    const forgetKept = (): void => {
      before.current = undefined;
      const itemId = draft.current?.id;
      if (itemId !== undefined) kept.delete(itemId);
    };
    // ItemEditor dispatches this only after persist returns ok. The history
    // mark is set only after the archive and the stripped item are stored.
    // A locked save drops the plaintext. It does not copy secrets back.
    const onCommitted = (): void => {
      const item = draft.current;
      const itemId = item?.id;
      const recorded = consumeRetiredHistory(itemId);
      const status = vaultStore.getSnapshot().status;
      forgetKept();
      const disposition = commitRetirementDisposition(recorded, status);
      if (disposition === "clear") {
        clearRetiredPasswords(retiredByItem.current, itemId);
      }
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
        forgetKept();
      else onAct();
    };
    element.addEventListener("input", onAct, true);
    element.addEventListener("click", onClick, true);
    element.addEventListener("os-edit-committed", onCommitted);
    return () => {
      element.removeEventListener("input", onAct, true);
      element.removeEventListener("click", onClick, true);
      element.removeEventListener("os-edit-committed", onCommitted);
      const item = draft.current;
      const saving = element.querySelector('.go[aria-busy="true"]') !== null;
      // A drop is sent once from its own form; it is never an item to edit.
      if (item === null || item.kind === "drop" || saving) return;
      if (before.current === undefined || sameDraft(before.current, item))
        return;
      const { tomb } = opened.current;
      const snapshot = vaultStore.getSnapshot();
      // Locked: history cannot be written. Drop the retirement plaintext.
      // Do not copy it back onto the draft, and do not keep a copy.
      if (snapshot.status !== "unlocked") {
        retiredByItem.current.clear();
        return;
      }
      if (tomb !== openTomb()) return;
      keep(
        {
          item,
          tomb,
          from: from.current,
          folder: folder.current,
          retiredPasswords: keptRetiredPasswords(item, retiredByItem.current),
        },
        opened.current,
      );
    };
  }, [form, draft, folder]);
}

function keptRetiredPasswords(
  item: VaultItem,
  map: RetiredPasswordMap,
): readonly RetiredAccountPassword[] | undefined {
  const carried = retiredPasswordsFor(map, item.id);
  if (item.kind !== "account") return carried;
  const scanned = scanRetiredPasswords(item.id);
  if (!scanned?.length) return carried;
  return mergeRetiredPasswords(item, carried, scanned);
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
