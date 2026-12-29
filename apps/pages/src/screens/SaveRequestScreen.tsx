import {
  SAVE_REQUEST_TYPES,
  type SaveRequest,
  type SaveRequestType,
  decodeSaveRequest,
} from "@opensesame/app-core/lib/save-request.js";
import { type JsonValue, isString } from "@opensesame/os-domain";
import { passwordMethod } from "@opensesame/vault-core";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { FailureNotice } from "../components/FailureNotice.js";
import {
  ConcealedValue,
  FieldRow,
  RevealButton,
} from "../components/FieldRow.js";
import { FormCommit } from "../components/FormCommit.js";
import { IconKey } from "../components/IconKey.js";
import { IconArrowRight, IconChevronLeft, IconX } from "../components/Icons.js";
import { SetupTip } from "../components/SetupTip.js";
import { StatusMark } from "../components/StatusMark.js";
import { keyboardIsIdle, landFocus } from "../lib/focus.js";
import { useVaultStore } from "../lib/vault/hooks.js";
import { buildSaveItem } from "./save-request-item.js";

const CONCEALED = new Set([
  "current-password",
  "new-password",
  "password",
  "cc-number",
  "cc-csc",
  "crypto-recovery-seed",
  "one-time-code",
]);

const TYPES = new Set<string>(SAVE_REQUEST_TYPES);

function isType(value: JsonValue | undefined): value is SaveRequestType {
  return isString(value) && TYPES.has(value);
}

function sourceOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function label(autocomplete: string): string {
  return autocomplete
    .replaceAll(/[-_]/gu, " ")
    .replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function useSiteRequest(saved: boolean) {
  const [request, setRequest] = useState<SaveRequest | null>(null);
  const [type, setType] = useState<SaveRequestType>("login");
  const [source, setSource] = useState("");
  const [title, setTitle] = useState("");
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (saved) return;
    const opener: Window | null = window.opener;
    if (!opener) {
      setError("Open this page from a site's Save in OpenSesame button.");
      return;
    }
    const receive = (event: MessageEvent) => {
      if (event.source !== opener) return;
      const origin = sourceOrigin(event.origin);
      if (!origin) return;
      const data = event.data;
      if (data?.type === "opensesame.save.request") {
        const decoded = decodeSaveRequest(String(data.request ?? ""));
        setRevealed(new Set());
        setSource(origin);
        if (!decoded || !isType(data.itemType)) {
          // A malformed replacement must not leave the earlier request saveable.
          setRequest(null);
          setTitle("");
          opener.postMessage(
            {
              type: "opensesame.save.failed",
              message: "The save request could not be read.",
            },
            origin,
          );
          setError(
            "The save request could not be read. Ask the site to try again.",
          );
          return;
        }
        setError(null);
        setRequest(decoded);
        setTitle(decoded.title);
        setType(data.itemType);
      }
    };
    window.addEventListener("message", receive);
    opener.postMessage({ type: "opensesame.save.ready" }, "*");
    return () => window.removeEventListener("message", receive);
  }, [saved]);

  const toggle = (key: string) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  function clearRequest() {
    setRequest(null);
    setRevealed(new Set());
  }
  return {
    request,
    type,
    source,
    title,
    setTitle,
    revealed,
    toggle,
    error,
    setError,
    clearRequest,
  };
}

function useSaveRequest() {
  const store = useVaultStore();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{
    id: string;
    topic: "backup" | "wallet" | null;
  } | null>(null);
  const openItem = useRef<HTMLAnchorElement>(null);
  const review = useSiteRequest(saved !== null);
  const { request, source, type, title, setError, clearRequest } = review;
  useEffect(() => {
    if (saved && keyboardIsIdle()) landFocus(openItem.current);
  }, [saved]);

  async function save() {
    if (!request || !source) return;
    setBusy(true);
    setError(null);
    try {
      const result = await buildSaveItem(
        { ...request, title: title.trim() || request.title },
        type,
        source,
        store,
      );
      if ("error" in result) {
        setError(result.error);
        window.opener?.postMessage(
          { type: "opensesame.save.failed", message: result.error },
          source,
        );
        return;
      }
      await store.saveItem(result.item);
      const item = result.item;
      clearRequest();
      setSaved({
        id: item.id,
        topic:
          item.kind === "card"
            ? "wallet"
            : item.kind === "account" && passwordMethod(item)
              ? "backup"
              : null,
      });
      window.opener?.postMessage(
        { type: "opensesame.save.saved", itemId: result.item.id },
        source,
      );
    } catch {
      // The site's button stops listening on failure. Keep it waiting while
      // this review is still open, so a successful retry reaches the site.
      setError("The item could not be saved. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (!saved) {
      window.opener?.postMessage(
        { type: "opensesame.save.failed", message: "Save cancelled." },
        source || "*",
      );
    }
    window.close();
  }

  return { review, saved, openItem, busy, save, close };
}

function RequestedFields({
  request,
  type,
  revealed,
  toggle,
}: {
  request: SaveRequest;
  type: SaveRequestType;
  revealed: ReadonlySet<string>;
  toggle: (key: string) => void;
}) {
  const changingPassword =
    type === "login" &&
    request.fields.some(({ autocomplete }) => autocomplete === "new-password");

  return (
    <>
      <section className="detail__group" aria-label="Fields to save">
        <h2 className="detail__grouphead">Fields</h2>
        {request.fields.map((field, index) => {
          const key = `${index}:${field.autocomplete}`;
          const concealed = CONCEALED.has(field.autocomplete);
          const name = label(field.autocomplete);
          const skipped =
            changingPassword &&
            (field.autocomplete === "current-password" ||
              field.autocomplete === "password");
          return (
            <FieldRow
              key={key}
              label={skipped ? `${name} · skipped` : name}
              actions={
                concealed ? (
                  <RevealButton
                    label={name}
                    revealed={revealed.has(key)}
                    onToggle={() => toggle(key)}
                  />
                ) : null
              }
            >
              {concealed ? (
                <ConcealedValue
                  label={name}
                  value={field.value}
                  revealed={revealed.has(key)}
                />
              ) : (
                <span className="frow__value">{field.value}</span>
              )}
            </FieldRow>
          );
        })}
      </section>
      {request.notes ? (
        <section className="detail__group">
          <h2 className="detail__grouphead">Notes</h2>
          <p className="frow__notes">{request.notes}</p>
        </section>
      ) : null}
    </>
  );
}

export function SaveRequestScreen() {
  const { review, saved, openItem, busy, save, close } = useSaveRequest();
  const { request, source, type, title, setTitle, revealed, toggle, error } =
    review;
  return (
    <div className="section__inner">
      <header className="section__head">
        <h1>Save in OpenSesame</h1>
        <output aria-live="polite">
          {!saved && !request ? (error ?? "Waiting for the site…") : null}
          {saved ? "Saved to this vault." : null}
        </output>
      </header>
      {!request && !saved && error ? (
        <Link
          className="icon-btn"
          to="/vault"
          replace
          aria-label="Back to the vault"
          title="Back to the vault"
        >
          <IconChevronLeft size={17} />
        </Link>
      ) : null}
      {request && !saved ? (
        <>
          <FieldRow label="From">
            <strong className="frow__value">{source}</strong>
          </FieldRow>
          <div className="field">
            <label className="label" htmlFor="save-title">
              Name
            </label>
            <input
              id="save-title"
              className="input"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <RequestedFields
            request={request}
            type={type}
            revealed={revealed}
            toggle={toggle}
          />
          <FailureNotice
            id="vault:save-request"
            title="Save in OpenSesame"
            message={error}
          />
          <FormCommit
            label="Save"
            busy={busy}
            connects={false}
            onClick={() => void save()}
          >
            {error ? <StatusMark tone="err" label={error} /> : null}
            <IconKey label="Cancel" disabled={busy} onClick={close}>
              <IconX size={17} />
            </IconKey>
          </FormCommit>
        </>
      ) : null}
      {saved ? (
        <div className="actions">
          <Link
            ref={openItem}
            className="icon-btn"
            aria-label="Open item"
            title="Open item"
            to={`/vault/${saved.id}`}
            replace
          >
            <IconArrowRight size={17} />
          </Link>
          <IconKey label="Close" onClick={close}>
            <IconX size={17} />
          </IconKey>
        </div>
      ) : null}
      {saved?.topic && !error ? <SetupTip topic={saved.topic} /> : null}
    </div>
  );
}
