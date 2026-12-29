import type { VaultItem } from "@opensesame/vault-core";
import { type ComponentType, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { IconEdit, IconExternal } from "../../components/Icons.js";

export type DeviceRequest = {
  site: string;
  since: number;
  accountId: string;
  mailboxId: string;
};

// Core can guide a person without loading the optional mail capability.
let reader: ComponentType<DeviceRequest> | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function installDeviceReader(next: ComponentType<DeviceRequest>) {
  reader = next;
  for (const listener of listeners) listener();
  return () => {
    if (reader !== next) return;
    reader = null;
    for (const listener of listeners) listener();
  };
}

function sites(item: Extract<VaultItem, { kind: "account" }>) {
  const origins = new Set<string>();
  for (const { uri } of item.uris) {
    try {
      const url = new URL(uri.includes("://") ? uri : "https://" + uri);
      if (
        url.protocol === "https:" &&
        !url.hostname.includes("*") &&
        !url.username &&
        !url.password
      )
        origins.add(url.origin);
    } catch {
      // Non-web logins have no browser destination.
    }
  }
  return [...origins];
}

const touch = {
  minHeight: 44,
  maxWidth: "100%",
  height: "auto",
  whiteSpace: "normal",
} as const;

export function DeviceReset({ item }: { item: VaultItem }) {
  const Reader = useSyncExternalStore(
    subscribe,
    () => reader,
    () => null,
  );
  const [request, setRequest] = useState<DeviceRequest | null>(null);
  if (item.kind !== "account") return null;
  const origins = sites(item);
  if (!origins.length) return null;
  const active =
    request &&
    request.accountId === item.id &&
    request.mailboxId === (item.resetEmailId ?? "") &&
    origins.includes(request.site)
      ? request
      : null;
  return (
    <details
      className="detail__group"
      style={{ overflowWrap: "anywhere", minWidth: 0 }}
      onToggle={(event) => {
        if (!event.currentTarget.open) setRequest(null);
      }}
    >
      <summary style={{ minHeight: 44, cursor: "pointer" }}>
        Reset password on this device
      </summary>
      <p>
        Open the site in a new tab. Choose “Forgot password” and request an
        email. Then return here.
      </p>
      {origins.map((site) => (
        <div key={site}>
          <span>{new URL(site).host}</span>
          <a
            className="icon-btn"
            style={touch}
            href={site}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              setRequest({
                site,
                since: Date.now(),
                accountId: item.id,
                mailboxId: item.resetEmailId ?? "",
              })
            }
            aria-label={`Visit ${new URL(site).host}`}
            title={`Visit ${new URL(site).host}`}
          >
            <IconExternal size={17} />
          </a>
        </div>
      ))}
      <p>
        Open the reset email in your mail app. Check the website address before
        choosing a new password.
      </p>
      {active?.mailboxId && Reader ? (
        <Reader key={JSON.stringify(active)} {...active} />
      ) : null}
      <p>
        Save the new password in your device’s password manager. Sign in again
        with it, then update this saved login.
      </p>
      <Link
        className="icon-btn"
        aria-label="Edit saved login"
        title="Edit saved login"
        style={touch}
        to={`/vault/${item.id}/edit`}
      >
        <IconEdit size={17} />
      </Link>
    </details>
  );
}
