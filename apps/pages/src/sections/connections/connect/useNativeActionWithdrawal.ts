import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { useCallback, useLayoutEffect, useMemo } from "react";
import type { useSecretBackendAction } from "../secret-backends/useSecretBackendAction.js";
import type {
  NativeConnectorCallbacks,
  NativeConnectorController,
  SafeActionResult,
} from "./native-connector-ui.js";

function nativeActionVaultScope() {
  const state = vaultStore.getSnapshot();
  return JSON.stringify([
    state.status,
    state.tomb,
    state.guest,
    state.awaitingSecondStep,
    state.decoy,
  ]);
}

export function useNativeActionWithdrawal(
  controller: NativeConnectorController,
  enabled: boolean,
  pending: ReturnType<typeof useSecretBackendAction>,
  setResult: (value: SafeActionResult | null) => void,
  options?: { scope: string; preserveDisabledResult: boolean },
) {
  const { busy, clear } = pending;
  const scope = options?.scope;
  const preserveDisabledResult = options?.preserveDisabledResult === true;
  const lifetime = useMemo(
    () => ({ controller, scope, end: clear }),
    [controller, scope, clear],
  );
  useLayoutEffect(() => {
    if (!enabled) {
      if (!preserveDisabledResult || busy) setResult(null);
      if (busy) clear();
    }
  }, [enabled, busy, clear, setResult, preserveDisabledResult]);
  useLayoutEffect(() => {
    setResult(null);
    let scope = nativeActionVaultScope();
    const end = () => {
      lifetime.end();
      setResult(null);
    };
    const stopLock = vaultStore.onLock(end);
    const stopSnapshot = vaultStore.subscribe(() => {
      const next = nativeActionVaultScope();
      if (scope !== next) {
        scope = next;
        end();
      }
    });
    return () => {
      stopLock();
      stopSnapshot();
      lifetime.end();
    };
  }, [lifetime, setResult]);
}

type OnFlash = NativeConnectorCallbacks["onFlash"];
/** Per page notice, the one each action raised last. */
const raisedBy = new WeakMap<OnFlash, Map<string, Flash>>();

/**
 * The page header has one notice, shared by every action on the page. Each
 * action raises through here so that retrying it takes down the notice it
 * raised, and never one that another action has raised since. It is kept with
 * the page, not the component: a saved revision remounts the actions while the
 * notice stays up.
 */
export function useOwnFlash(
  onFlash: OnFlash,
  connectionId: string,
  name: string,
) {
  const action = `${connectionId}/${name}`;
  const raise = useCallback(
    (flash: Flash) => {
      const raised = raisedBy.get(onFlash) ?? new Map<string, Flash>();
      raisedBy.set(onFlash, raised.set(action, flash));
      onFlash(flash);
    },
    [onFlash, action],
  );
  const withdraw = useCallback(() => {
    const raised = raisedBy.get(onFlash);
    const mine = raised?.get(action);
    raised?.delete(action);
    if (mine) onFlash(null, mine);
  }, [onFlash, action]);
  return { raise, withdraw };
}
