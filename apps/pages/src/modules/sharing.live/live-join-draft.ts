/** The joiner's in-memory draft: what was typed, and the state of its seal. */

import { useCallback, useState } from "react";
import { joinDraft, useDraftField } from "./live-hooks.js";

/**
 * What the joiner typed. A passkey seals the vault, so these fields have no
 * password and no confirmation.
 */
export type AskFields = {
  pasted: string;
  code: string;
  name: string;
  note: string;
  peerTrust: string;
  useRoutes: boolean;
};

/** The in-memory join draft, with device-sealing fields kept only in this mount. */
export function useAskDraft() {
  const [pasted, setPasted] = useDraftField("pasted");
  const [code, setCode] = useDraftField("code");
  const [name, setName] = useDraftField("name");
  const [note, setNote] = useDraftField("note");
  const [peerTrust, setPeerTrust] = useDraftField("peerTrust");
  const [busy, setBusy] = useState(false);
  const [sealBusy, setSealBusy] = useState(false);
  const [failed, setFailed] = useDraftField("failed");
  const [alarm, setAlarm] = useDraftField("alarm");
  const [sealBlocked, setSealBlockedState] = useState(joinDraft.sealBlocked);
  const setSealBlocked = useCallback((next: boolean) => {
    joinDraft.sealBlocked = next;
    setSealBlockedState(next);
  }, []);
  const [useRoutes, setRoutesState] = useState(joinDraft.useRoutes);
  const setUseRoutes = (next: boolean) => {
    joinDraft.useRoutes = next;
    setRoutesState(next);
  };
  // A seal failure is not an ask the person can edit away. Clearing `failed`
  // is not recovery. A later successful seal lifts the hold, and so does an
  // open vault that already has an owner.
  const clearAskError = () => {
    if (joinDraft.sealBlocked) return;
    setFailed("");
  };
  const fields: AskFields = {
    pasted,
    code,
    name,
    note,
    peerTrust,
    useRoutes,
  };
  return {
    fields,
    set: {
      setPasted: (next: string) => {
        setPasted(next);
        clearAskError();
      },
      setCode: (next: string) => {
        setCode(next);
        clearAskError();
      },
      setName: (next: string) => {
        setName(next);
        clearAskError();
      },
      setNote: (next: string) => {
        setNote(next);
        clearAskError();
      },
      setPeerTrust: (next: string) => {
        setPeerTrust(next);
        setAlarm("");
        clearAskError();
      },
      setUseRoutes,
    },
    busy,
    sealBusy,
    failed,
    alarm,
    sealBlocked,
    setBusy,
    setSealBusy,
    setFailed,
    setAlarm,
    setSealBlocked,
  };
}
