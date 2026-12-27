import {
  type LocalAccessRequest,
  listLocalAccessRequests,
} from "@opensesame/app-core/lib/local-access-requests.js";
import { readLocalApplications } from "@opensesame/app-core/lib/local-applications.js";
import {
  LocalDirectoryError,
  readLocalDirectory,
} from "@opensesame/app-core/lib/local-directory.js";
import {
  subscribeLocalIamChanges,
  subscribeLocalIamChangesFromOtherTabs,
} from "@opensesame/app-core/lib/local-iam-events.js";
import { isSignInInFlight } from "@opensesame/app-core/lib/local-request-summary.js";
import {
  type PendingShare,
  listPendingShares,
} from "@opensesame/app-core/lib/local-share-grants-approvals.js";
import { useCallback, useEffect, useRef, useState } from "react";

async function readPendingGrants(tomb: string): Promise<PendingShare[]> {
  try {
    return await listPendingShares(tomb);
  } catch {
    return [];
  }
}

async function read(tomb: string) {
  const [directory, applications, requests, pendingGrants] = await Promise.all([
    readLocalDirectory(tomb),
    readLocalApplications(tomb),
    listLocalAccessRequests(tomb),
    readPendingGrants(tomb),
  ]);
  return {
    directory,
    applications: applications.applications,
    // A sign-in being consented to in its own window is decided there.
    requests: requests.filter((row) => !isSignInInFlight(row)),
    pendingGrants,
  };
}

export function useLocalRequests(tomb: string) {
  const [data, setData] = useState<Awaited<ReturnType<typeof read>> | null>(
    null,
  );
  const [error, setError] = useState("");
  const [correctable, setCorrectable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  const alive = useRef(false);
  const writing = useRef(false);
  const reload = useCallback(async () => {
    const turn = ++generation.current;
    try {
      const next = await read(tomb);
      if (!alive.current || turn !== generation.current) return;
      setData(next);
      setCorrectable(false);
      setError("");
    } catch {
      if (!alive.current || turn !== generation.current) return;
      setCorrectable(false);
      setError(
        "Could not read local requests. Unlock the vault and reload; existing drafts have been kept.",
      );
    }
  }, [tomb]);
  useEffect(() => {
    alive.current = true;
    const refresh = () => void reload();
    const off = subscribeLocalIamChanges(refresh);
    // A request raised or decided in another tab is waiting here too.
    const offOtherTabs = subscribeLocalIamChangesFromOtherTabs(refresh);
    window.addEventListener("focus", refresh);
    refresh();
    return () => {
      alive.current = false;
      generation.current++;
      off();
      offOtherTabs();
      window.removeEventListener("focus", refresh);
    };
  }, [reload]);
  useEffect(() => {
    const active = data?.requests.filter(
      (row) => row.status === "pending" || row.status === "approved",
    );
    if (!active?.length) return;
    const deadline = Math.min(...active.map((row) => row.expiresAt));
    const timer = setTimeout(
      () => void reload(),
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data, reload]);
  async function run(
    action: () => Promise<LocalAccessRequest> | Promise<void>,
    success: string,
  ) {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setCorrectable(false);
    setError("");
    setMessage("");
    try {
      await action();
      if (!alive.current) return false;
      await reload();
      if (!alive.current) return false;
      setMessage(success);
      return true;
    } catch (failure) {
      if (alive.current) {
        // A rejected selection can be corrected in the draft. A failed
        // read or an uncertain write still requires a successful reload.
        setCorrectable(failure instanceof LocalDirectoryError);
        setError(
          failure instanceof LocalDirectoryError
            ? failure.message
            : "The request operation failed. Reload and retry; your draft has been kept.",
        );
      }
      return false;
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { data, error, busy, correctable, message, reload, run };
}
