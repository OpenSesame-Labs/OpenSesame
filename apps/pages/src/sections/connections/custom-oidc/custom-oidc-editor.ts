import {
  type OidcConnectorConfig,
  type OidcDeviceAuthorization,
  type OidcPending,
  type OidcTokens,
  beginOidcDevice,
  beginOidcLogin,
  completeOidcLogin,
  discoverOidc,
  oidcConnectorItem,
  pollOidcDevice,
} from "@opensesame/app-core/lib/custom-oidc.js";
import { useState } from "react";
import { useFailureNotice } from "../../../components/use-failure-notice.js";
import { useVaultStore } from "../../../lib/vault/hooks.js";

const EMPTY: OidcConnectorConfig = {
  name: "",
  issuer: "",
  authorizationEndpoint: "",
  tokenEndpoint: "",
  jwksUri: "",
  deviceAuthorizationEndpoint: "",
  clientId: "",
  clientSecret: "",
  callbackUrl: "",
  tokenRelayUrl: "",
  scopes: ["openid", "profile", "email"],
  tokenAuth: "client_secret_post",
};

export function useCustomOidcConfig() {
  const [config, setConfig] = useState(EMPTY);
  const set = <K extends keyof OidcConnectorConfig>(
    key: K,
    value: OidcConnectorConfig[K],
  ) => setConfig((current) => ({ ...current, [key]: value }));
  return { config, set, setConfig };
}

type DeviceEditorState = {
  setBusy: (value: boolean) => void;
  setFailure: (value: string | null) => void;
  setDevice: (value: OidcDeviceAuthorization | null) => void;
  setTokens: (value: OidcTokens) => void;
  setSaved: (value: boolean) => void;
};

export async function startOidcDeviceAuthorization(
  config: OidcConnectorConfig,
  store: ReturnType<typeof useVaultStore>,
  state: DeviceEditorState,
) {
  const { setBusy, setFailure, setDevice, setTokens, setSaved } = state;
  setBusy(true);
  setFailure(null);
  try {
    const authorization = await beginOidcDevice(config);
    setDevice(authorization);
    window.open(
      authorization.verificationUriComplete ?? authorization.verificationUri,
      "_blank",
      "noopener,noreferrer",
    );
    let interval = authorization.intervalSeconds;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, interval * 1000));
      const result = await pollOidcDevice(config, authorization);
      if (result.status === "pending") {
        interval = result.intervalSeconds;
        continue;
      }
      setTokens(result.tokens);
      await store.addItems([oidcConnectorItem(config, result.tokens)]);
      setSaved(true);
      setDevice(null);
      break;
    }
  } catch (error) {
    setFailure(
      error instanceof Error ? error.message : "Device authorization failed",
    );
  } finally {
    setBusy(false);
  }
}

/** Where discovery stands: not run, ran and filled the endpoints, or failed. */
export type OidcDiscoveryState = "idle" | "found" | "failed";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** What sign-in still needs, named the way a person would say it. */
export function signInNeeds(config: OidcConnectorConfig): string[] {
  const secretNeeded = config.tokenAuth !== "none";
  return [
    config.authorizationEndpoint.trim() ? null : "an authorization endpoint",
    // A relay performs the exchange itself, so the direct endpoint is unused.
    config.tokenEndpoint.trim() || config.tokenRelayUrl.trim()
      ? null
      : "a token endpoint",
    config.clientId.trim() ? null : "a client ID",
    config.callbackUrl.trim() ? null : "a redirect URI",
    secretNeeded && !config.clientSecret.trim() && !config.tokenRelayUrl.trim()
      ? "a client secret"
      : null,
  ].filter((entry): entry is string => entry !== null);
}

/** Busy and failure for one editor, and a runner that sets both. */
function useOidcRunner() {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFailureNotice("custom-oidc", "Custom OIDC", failure);
  async function run(fallback: string, work: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : fallback);
    } finally {
      setBusy(false);
    }
  }
  return { failure, setFailure, busy, setBusy, run };
}

/**
 * The custom OIDC connector's state: the configuration being drafted, the
 * sign-in in flight, and what is missing before each step can run.
 */
export function useCustomOidcEditor() {
  const store = useVaultStore();
  const { config, set, setConfig } = useCustomOidcConfig();
  const [discovery, setDiscovery] = useState<OidcDiscoveryState>("idle");
  const [pending, setPending] = useState<OidcPending | null>(null);
  const [device, setDevice] = useState<OidcDeviceAuthorization | null>(null);
  const [callback, setCallback] = useState("");
  const [tokens, setTokens] = useState<OidcTokens | null>(null);
  const [saved, setSaved] = useState(false);
  const { failure, setFailure, busy, setBusy, run } = useOidcRunner();

  const discover = () =>
    run("Discovery failed", async () => {
      try {
        const found = await discoverOidc(config.issuer);
        setConfig((current) => ({
          ...current,
          ...found,
          name: current.name || hostOf(found.issuer),
        }));
        setDiscovery("found");
      } catch (error) {
        setDiscovery("failed");
        throw error;
      }
    });

  const start = () =>
    run("Could not start OIDC", async () => {
      const started = await beginOidcLogin(config);
      setPending(started.pending);
      setCallback("");
      window.open(started.url, "_blank", "noopener,noreferrer");
    });

  const finish = () =>
    run("OIDC exchange failed", async () => {
      if (!pending) return;
      const received = await completeOidcLogin(pending, callback);
      setTokens(received);
      await store.addItems([oidcConnectorItem(config, received)]);
      setSaved(true);
      setPending(null);
    });

  const save = () =>
    run("Could not save", async () => {
      await store.addItems([oidcConnectorItem(config, tokens ?? undefined)]);
      setSaved(true);
    });

  const startDevice = () =>
    startOidcDeviceAuthorization(config, store, {
      setBusy,
      setFailure,
      setDevice,
      setTokens,
      setSaved,
    });

  const secretNeeded = config.tokenAuth !== "none";
  const missing = signInNeeds(config);

  return {
    config,
    set,
    discovery,
    secretNeeded,
    missing,
    pending,
    device,
    callback,
    setCallback,
    failure,
    busy,
    saved,
    signedIn: tokens !== null,
    discover,
    start,
    finish,
    save,
    startDevice,
  };
}

export type CustomOidcEditor = ReturnType<typeof useCustomOidcEditor>;
