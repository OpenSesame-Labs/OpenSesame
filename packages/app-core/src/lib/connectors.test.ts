import { describe, expect, it } from "vitest";
import { defaultCapabilityConnectors } from "./capabilities.js";
import type { MonitorSnapshot, TargetState } from "./connectivity-monitor.js";
import {
  type ConnectorStatus,
  briefOrigin,
  buildConnectors,
  classifyIdentityConnector,
  classifyKeysConnector,
  isOfflineSet,
  needsAttention,
  repoHint,
} from "./connectors.js";
import { type PlaneStatus, classifyIdentity } from "./planes.js";
import type { PagesSettings } from "./settings.js";
import { settingsSeams } from "./settings.js";

Object.assign(settingsSeams, {
  loadSettings: () => ({}),
  subscribeSettings: () => () => {},
  settingsEpoch: () => 0,
});

function plane(over: Partial<PlaneStatus> = {}): PlaneStatus {
  return {
    identity: "connected",
    identityBase: "http://127.0.0.1:18788",
    ...over,
  };
}

function target(over: Partial<TargetState> = {}): TargetState {
  return {
    health: "reachable",
    failure: null,
    lastCheckedAt: 1_000,
    checking: false,
    rttMs: 12,
    ...over,
  };
}

function settings(over: Partial<PagesSettings> = {}): PagesSettings {
  return {
    hostApi: "",
    identityApi: "",
    daemonApi: "",
    capabilityConnectors: {
      ...defaultCapabilityConnectors(),
    },
    ...over,
  };
}

function snapshot(over: Partial<MonitorSnapshot> = {}): MonitorSnapshot {
  return {
    offline: false,
    identity: target(),
    nextCheckAt: null,
    ...over,
  };
}

describe("plane status", () => {
  it("does not treat a missing session as Identity down when the API answers", () => {
    expect(classifyIdentity(false, "reachable")).toBe("none");
    expect(classifyIdentity(true, "unreachable")).toBe("connected");
    expect(classifyIdentity(false, "unreachable")).toBe("down");
  });
});

describe("identity connector", () => {
  it("is live on this device with no remote URL", () => {
    const row = classifyIdentityConnector(
      plane({ identityBase: "device" }),
      target(),
      false,
      "",
    );
    expect(row.tone).toBe("live");
    expect(row.detail).toBe("This device");
  });

  it("is live on a remote base with a session", () => {
    const row = classifyIdentityConnector(
      plane({
        identity: "connected",
        identityBase: "https://id.example",
      }),
      target(),
      false,
      "https://id.example",
    );
    expect(row.tone).toBe("live");
    expect(row.detail).toBe("id.example");
  });

  it("asks for a session when the remote base answers without one", () => {
    const row = classifyIdentityConnector(
      plane({ identity: "none", identityBase: "https://id.example" }),
      target(),
      false,
      "https://id.example",
    );
    expect(row.tone).toBe("attn");
  });

  it("is offline when the radio is off", () => {
    const row = classifyIdentityConnector(
      plane({ identityBase: "device" }),
      target(),
      true,
      "",
    );
    expect(row.tone).toBe("offline");
  });
});

describe("keys connector", () => {
  it("is live on the built-in WebCrypto default", () => {
    const row = classifyKeysConnector(settings());
    expect(row.id).toBe("keys");
    expect(row.tone).toBe("live");
  });

  it("stays live over a preference an earlier version left behind", () => {
    const left = settings();
    left.capabilityConnectors.encryption = { providerId: "aws-kms" };
    const row = classifyKeysConnector(left);
    expect(row.tone).toBe("live");
    expect(row.detail).not.toMatch(/not authorized/);
  });
});

describe("buildConnectors", () => {
  it("builds identity and keys, in bar order", () => {
    const built = buildConnectors(plane(), snapshot(), settings());
    expect(built.map((row) => row.id)).toEqual(["identity", "keys"]);
  });

  it("marks everything offline when the radio is off", () => {
    const built = buildConnectors(
      plane(),
      snapshot({ offline: true }),
      settings(),
    );
    expect(built.find((row) => row.id === "identity")?.tone).toBe("offline");
  });
});

describe("offline set", () => {
  it("is true when any connector reports offline", () => {
    const rows: ConnectorStatus[] = buildConnectors(
      plane(),
      snapshot({ offline: true }),
      settings(),
    );
    expect(isOfflineSet(rows)).toBe(true);
    expect(isOfflineSet(buildConnectors(plane(), snapshot(), settings()))).toBe(
      false,
    );
  });
});

describe("re-exports", () => {
  it("keeps the origin helpers on the bar module", () => {
    // The os-domain contract: drop the scheme, keep the path a person typed.
    expect(briefOrigin("https://id.example/path")).toBe("id.example/path");
    expect(briefOrigin("https://id.example/")).toBe("id.example");
    expect(repoHint("https://github.com/octo/vault.git")).toBe("octo/vault");
  });
});

/**
 * What the connectivity chip counts, and what it deliberately does not.
 */

const base = {
  failure: null,
  lastCheckedAt: null,
  checking: false,
  rttMs: null,
} as const;

describe("needsAttention", () => {
  it("never counts an endpoint nobody configured", () => {
    // Every plane is optional (ADR 0090), so an address nobody typed is not a
    // fault. `off` is the tone for "not configured"; only `attn` is a fault.
    const list: ConnectorStatus[] = [
      {
        id: "identity",
        name: "Identity",
        tone: "off",
        detail: "",
        ...base,
      },
    ];
    expect(needsAttention(list)).toBe(0);
  });

  it("leaves a binding's own attention to the binding", () => {
    // The key vault waiting on nothing still never lands in this count:
    // only a configured endpoint that stopped answering does.
    const list: ConnectorStatus[] = [
      { id: "keys", name: "Key vault", tone: "attn", detail: "", ...base },
    ];
    expect(needsAttention(list)).toBe(0);
  });

  it("counts a configured Identity endpoint that stopped answering", () => {
    const list: ConnectorStatus[] = [
      {
        id: "identity",
        name: "Identity",
        tone: "attn",
        detail: "",
        ...base,
      },
    ];
    expect(needsAttention(list)).toBe(1);
  });
});
