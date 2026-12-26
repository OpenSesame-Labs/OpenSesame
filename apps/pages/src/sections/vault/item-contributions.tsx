import type { DraftAssistProps } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { VaultItem } from "@opensesame/vault-core";
import { useContributions } from "../../bindings/contributions.js";

/**
 * What the vault's item pages draw from other capabilities: a contributed
 * kind's record view (a legacy drop, `sharing.drops`), a way to share any
 * stored item, and help for a new item's draft (labels from the on-device
 * model, `support.local-ai`; values read from a picture, `vault.scan-fill`). Absent, the page draws none of them.
 */
export function useEditorContributions(kind: string | undefined) {
  const kinds = useContributions("item-kind");
  const assists = useContributions("item-draft-assist");
  return {
    Create: kinds.find((entry) => entry.kind === kind && entry.Create)?.Create,
    Suggestions: assists.length > 0 ? DraftAssists : undefined,
  };
}

/** Every contributed draft assist, in contribution order. */
function DraftAssists(props: DraftAssistProps) {
  const assists = useContributions("item-draft-assist");
  return (
    <>
      {assists.map(({ id, Suggestions }) => (
        <Suggestions key={id} {...props} />
      ))}
    </>
  );
}

/** The record view the item's kind contributes, if its capability is on. */
export function KindRecord({ item }: { item: VaultItem }) {
  const Record = useContributions("item-kind").find(
    (entry) => entry.kind === item.kind && entry.Record,
  )?.Record;
  return Record ? <Record item={item} /> : null;
}

/** Whether any capability offers to share a stored item once. */
export function useCanShare(): boolean {
  return useContributions("secret-share").length > 0;
}

/** Every ceremony that shares this item, in contribution order. */
export function SecretShares({
  item,
  open,
  onClose,
}: {
  item: VaultItem;
  open: boolean;
  onClose: () => void;
}) {
  const shares = useContributions("secret-share");
  return (
    <>
      {shares.map(({ id, Panel }) => (
        <Panel key={id} item={item} open={open} onClose={onClose} />
      ))}
    </>
  );
}
