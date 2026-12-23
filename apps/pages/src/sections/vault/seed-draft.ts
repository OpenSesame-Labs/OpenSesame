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
import { onVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import {
  newItemDraft,
  prefillNewDraft,
} from "@opensesame/app-core/lib/vault/new-draft.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultItem } from "@opensesame/vault-core";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { withoutListContext } from "../../lib/vault-list-path.js";

export type SeededDraft = {
  readonly item: VaultItem | null;
  readonly error: string | null;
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
    return { item: prefillNewDraft(kind, prefill), error: null };
  } catch {
    return {
      item: newItemDraft(kind),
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
  /** The saved record the edit began from; an edit never lands on another. */
  readonly from: string | null;
};

const kept = new Map<string, KeptDraft>();
const noticeId = (itemId: string): string => `vault:kept-draft:${itemId}`;

onVaultLock(() => {
  for (const itemId of kept.keys()) dismissNotice(noticeId(itemId));
  kept.clear();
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
  if (draft === undefined) return null;
  if (mode === "new") return { item: draft.item, error: null };
  if (existing === undefined) return null;
  if (existing.updatedAt === draft.from)
    return { item: draft.item, error: null };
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

/**
 * Keep what was typed when the form goes away without Save or Cancel, and say
 * so with the way back. A form nobody typed in leaves nothing behind, and
 * neither does one that is being saved: that save finishes on its own.
 */
export function useKeptDraft(
  form: RefObject<HTMLFormElement | null>,
  draft: { readonly current: VaultItem | null },
  existing: VaultItem | undefined,
): void {
  const { pathname } = useLocation();
  const [search] = useSearchParams();
  const resumed = readKeptDraftId(search);
  const touched = useRef(resumed !== null && kept.has(resumed));
  const from = useRef(existing?.updatedAt ?? null);
  const opened = useRef({ pathname, search });

  // Passive, so the notice is gone once the draft is back on screen.
  useEffect(() => {
    if (resumed !== null) dismissNotice(noticeId(resumed));
  }, [resumed]);

  useLayoutEffect(() => {
    const element = form.current;
    if (element === null) return;
    const settle = (): void => {
      touched.current = false;
      const itemId = draft.current?.id;
      if (itemId !== undefined) kept.delete(itemId);
    };
    const onInput = (): void => {
      touched.current = true;
    };
    const onClick = (event: Event): void => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-pane-close]")
      )
        settle();
    };
    element.addEventListener("input", onInput);
    element.addEventListener("click", onClick);
    element.addEventListener("os-edit-committed", settle);
    return () => {
      element.removeEventListener("input", onInput);
      element.removeEventListener("click", onClick);
      element.removeEventListener("os-edit-committed", settle);
      const item = draft.current;
      const saving = element.querySelector('.go[aria-busy="true"]') !== null;
      if (!touched.current || item === null || saving) return;
      if (vaultStore.getSnapshot().status !== "unlocked") return;
      keep(item, from.current, opened.current);
    };
  }, [form, draft]);
}

function keep(
  item: VaultItem,
  from: string | null,
  opened: { pathname: string; search: URLSearchParams },
): void {
  kept.set(item.id, { item, from });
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
