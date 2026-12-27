import {
  type VaultItem,
  itemTypeId,
  passwordMethod,
} from "@opensesame/vault-core";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useLocation, useNavigationType } from "react-router";
import { SetupTip } from "../../components/SetupTip.js";
import { isPasswordResetEligible } from "./use-password-reset-generate.js";

type Action = "copied" | "updated";

/** List, keyboard and detail keys share one suggestion in the visible pane.
 * A late clipboard result belongs only to the location that requested it. */
export function useVaultTip() {
  const { key } = useLocation();
  // Back can revisit an existing history key. Only this visit may earn a tip.
  const visit = useMemo(() => ({ key, active: true }), [key]);
  useLayoutEffect(() => {
    visit.active = true;
    return () => {
      visit.active = false;
    };
  }, [visit]);
  const [last, setLast] = useState<{ visit: typeof visit; action: Action }>();
  const offer = useCallback(
    (action: Action) => {
      if (visit.active) setLast({ visit, action });
    },
    [visit],
  );
  return { action: last?.visit === visit ? last.action : undefined, offer };
}

export const VaultTipContext = createContext<ReturnType<typeof useVaultTip>>({
  action: undefined,
  offer: () => {},
});

function needsBackup(item: VaultItem) {
  return (
    item.kind === "secret" ||
    (item.kind === "account" && passwordMethod(item) !== undefined) ||
    (item.kind === "credential" && item.method.type === "password")
  );
}

export function VaultSetupTip({ item }: { item: VaultItem }) {
  const { action } = useContext(VaultTipContext);
  const { state } = useLocation();
  const navigation = useNavigationType();
  // Autofill, reset, wallet and backup are all optional features.
  if (
    import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false ||
    item.deletedAt !== null
  )
    return null;
  if (action === "copied") return <SetupTip topic="autofill" />;
  // Back/forward or reloading the item is not a new save.
  const saved = navigation === "PUSH" && state?.saved === true;
  const updated =
    action === "updated" || (saved && state.passwordUpdated === true);
  if (updated && isPasswordResetEligible(item)) {
    return <SetupTip topic="reset" />;
  }
  if (!updated && !saved) return null;
  if (item.kind === "card" || itemTypeId(item) === "bank-account") {
    return <SetupTip topic="wallet" />;
  }
  return needsBackup(item) ? <SetupTip topic="backup" /> : null;
}
