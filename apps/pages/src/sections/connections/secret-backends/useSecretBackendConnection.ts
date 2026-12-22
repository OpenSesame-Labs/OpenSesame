import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import type {
  SecretBackendConfiguration,
  SecretBackendDraft,
} from "@opensesame/app-core/lib/secret-backends/types.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { type FormEvent, useState } from "react";
import {
  currentSecretBackend,
  secretBackendDependencies as dependencies,
} from "./secret-backend-dependencies.js";
import { useSecretBackendAction } from "./useSecretBackendAction.js";
import { useSecretBackendSession } from "./useSecretBackendSession.js";

export type SecretBackendPanelProps = {
  provider: Provider;
  connection: Connection | null;
  online: boolean;
  onFlash: (flash: Flash) => void;
  /** Given the connection a save wrote, or nothing after any other change. */
  onChanged: (saved?: string) => void;
  onSaving?: (saving: boolean) => void;
};
function useBackendDraft(props: SecretBackendPanelProps) {
  const [saved, setSaved] = useState(() =>
    currentSecretBackend(props.provider.id, props.connection),
  );
  const [draft, setDraft] = useState<SecretBackendDraft>(() => {
    const selected: SecretBackendDraft =
      (saved && dependencies.readSecretBackendConnection(saved.connectionId)) ||
      dependencies.secretBackendDraft(props.provider.id);
    return selected.mode === "bitwarden-api" && !selected.deviceIdentifier
      ? { ...selected, deviceIdentifier: crypto.randomUUID() }
      : selected;
  });
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  return {
    saved,
    setSaved,
    draft,
    setDraft,
    file,
    setFile,
    password,
    setPassword,
  };
}
function configurationActions(
  editor: ReturnType<typeof useBackendDraft>,
  status: ReturnType<typeof useSecretBackendAction>,
  props: SecretBackendPanelProps,
) {
  function changed(key: keyof SecretBackendDraft, value: string) {
    editor.setDraft((draft) => {
      const next = { ...draft, [key]: value };
      if (key === "mode") {
        next.token = "";
        next.clientSecret = "";
        next.encryptionKey = "";
        if (value === "bitwarden-api") {
          next.organizationId = "";
          if (!next.deviceIdentifier)
            next.deviceIdentifier = crypto.randomUUID();
        }
      }
      return next;
    });
    if (
      key === "mode" ||
      key === "fileFormat" ||
      editor.draft.mode === "bitwarden-api"
    ) {
      editor.setFile(null);
      editor.setPassword("");
    }
    status.clear();
  }
  function reload() {
    if (!editor.saved) return;
    const draft = dependencies.readSecretBackendConnection(
      editor.saved.connectionId,
    );
    if (draft) {
      editor.setDraft(draft);
      editor.setPassword("");
      status.clear();
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    props.onSaving?.(true);
    await status.run(async () => {
      const saved = await dependencies.saveSecretBackendConnection(
        editor.draft,
        editor.saved?.connectionId,
      );
      editor.setSaved(saved);
      if (editor.draft.mode === "bitwarden-api") editor.setPassword("");
      const draft = dependencies.readSecretBackendConnection(
        saved.connectionId,
      );
      if (draft) editor.setDraft(draft);
      props.onChanged(saved.connectionId);
      return "Secret backend configuration saved";
    });
    props.onSaving?.(false);
  }
  function remove() {
    void status.run(async () => {
      if (!editor.saved) return undefined;
      await dependencies.deleteSecretBackendConnection(
        editor.saved.connectionId,
      );
      editor.setSaved(null);
      editor.setDraft(dependencies.secretBackendDraft(props.provider.id));
      props.onChanged();
      return "Secret backend configuration removed";
    });
  }
  return { changed, reload, save, remove };
}
async function openSession(
  input: SecretBackendConfiguration | string,
  id: string | undefined,
  signal: AbortSignal,
  initialize: boolean,
) {
  if (initialize) {
    if (!id) throw new Error("Save this encrypted remote configuration first.");
    return dependencies.initializeSecretBackend(id, signal);
  }
  return dependencies.connectSecretBackend(input, id, signal);
}
export function useSecretBackendConnection(props: SecretBackendPanelProps) {
  const editor = useBackendDraft(props);
  const status = useSecretBackendAction(props.onFlash);
  const session = useSecretBackendSession(status.clear);
  const config = (draft = editor.draft): SecretBackendConfiguration => ({
    ...draft,
    file: editor.file ?? undefined,
    filePassword: draft.mode === "file-import" ? editor.password : undefined,
    masterPassword:
      draft.mode === "bitwarden-api" ? editor.password : undefined,
  });
  function probe() {
    void status.run(async (action) => {
      try {
        await dependencies.probeSecretBackend(
          config(),
          editor.saved?.connectionId,
          action.signal,
        );
        action.check();
        return "Secret backend connection verified";
      } finally {
        if (action.current()) editor.setPassword("");
      }
    });
  }
  function startSession(initialize: boolean) {
    void status.run(async (action) => {
      const attempt = session.begin(action.signal);
      const current = () => action.current() && attempt.current();
      if (!attempt.current()) return undefined;
      try {
        const savedId = editor.saved?.connectionId;
        const saved = savedId
          ? dependencies.readSecretBackendConnection(savedId)
          : null;
        const input =
          savedId &&
          saved &&
          !["file-import", "bitwarden-api"].includes(saved.mode)
            ? savedId
            : config(saved ?? editor.draft);
        const accepted = session.accept(
          attempt,
          await openSession(input, savedId, attempt.signal, initialize),
        );
        return accepted && current()
          ? "Secret backend session connected"
          : undefined;
      } catch (error) {
        if (attempt.current()) throw error;
        return undefined;
      } finally {
        if (current()) editor.setPassword("");
        session.end(attempt);
      }
    });
  }
  function disconnect() {
    session.disconnect();
    status.clear();
    editor.setFile(null);
    editor.setPassword("");
  }
  return {
    ...editor,
    ...status,
    ...session,
    ...configurationActions(editor, status, props),
    probe,
    connect: () => startSession(false),
    initialize: () => {
      if (editor.saved) startSession(true);
    },
    disconnect,
  };
}
export type SecretBackendConnectionEditor = ReturnType<
  typeof useSecretBackendConnection
>;
