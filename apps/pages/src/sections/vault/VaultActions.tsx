import type { VaultTypeScope } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { vaultFilterLabel } from "@opensesame/app-core/lib/crumbs.js";
import { resolveFilterSlug } from "@opensesame/app-core/lib/vault-filter-slug.js";
import { itemTypeRegistry } from "@opensesame/vault-core";
import type { Ref } from "react";
import { Link, useSearchParams } from "react-router";
import { useContributions } from "../../bindings/contributions.js";
import { IconPlus } from "../../components/Icons.js";
import { ExportKey } from "./ExportKey.js";
import { PasswordsOnboardingOffer } from "./passwords-onboarding-offer.js";

/**
 * The item type the list on screen shows, or null for every other listing
 * (all items, favourites, shared, the trash). A type's list keys its own
 * Import and Export; the others leave both to the header's vault keys.
 */
export function useListTypeScope(): VaultTypeScope | null {
  const [params] = useSearchParams();
  const typeId = resolveFilterSlug(params.get("f") ?? "all");
  if (!itemTypeRegistry().has(typeId)) return null;
  return { typeId, label: vaultFilterLabel(typeId) ?? typeId };
}

/**
 * The keys that add to the list on screen: New item, the fresh-vault
 * Passwords offer when this build asks for it, and, in one type's list, that
 * type's own Import and Export (whatever a capability contributes).
 *
 * A desktop's list carries them in its command row. A phone does not draw
 * them: Add is `NewItemFab`. Bringing the whole vault in or taking it out is
 * not the list's: those keys sit beside the vault's name and its lock in the
 * header (`VaultTransferKeys`), so they read as acting on the vault itself.
 */
export function VaultActions({
  createPath,
  createRef,
  hidden = false,
}: {
  createPath: string;
  /** Where the list pane records its New key for focus and the guide. */
  createRef?: Ref<HTMLAnchorElement>;
  /** A phone draws none of this cluster: see `NewItemFab`. */
  hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <>
      <Link
        ref={createRef}
        className="icon-btn icon-btn--sm"
        aria-label="New item"
        title="New item (n)"
        to={createPath}
      >
        <IconPlus size={15} />
      </Link>
      <PasswordsOnboardingOffer placement="path" />
      <TypeCommands />
    </>
  );
}

/** One type's Import and Export keys, in that type's list. */
function TypeCommands() {
  const scope = useListTypeScope();
  const commands = useContributions("vault-command");
  if (scope === null) return null;
  return commands.map(({ id, TypeCommand }) =>
    // Keyed by the type too: another type's list is a fresh flow, never the
    // last type's open sheet relabelled.
    TypeCommand ? (
      <TypeCommand key={`${id}:${scope.typeId}`} {...scope} />
    ) : null,
  );
}

/**
 * The whole vault's Import (whatever a capability adds: the formats it reads)
 * then Export, drawn beside the vault's name and its lock in the header at
 * every width. They act on the vault, not on the list or type on screen.
 */
export function VaultTransferKeys() {
  const commands = useContributions("vault-command");
  return (
    <>
      {commands.map(({ id, Command }) =>
        Command ? <Command key={id} /> : null,
      )}
      <ExportKey />
    </>
  );
}
