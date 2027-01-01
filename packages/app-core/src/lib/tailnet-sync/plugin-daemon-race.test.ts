import { deferred } from "../__tests__/deferred.js";
/**
 * Calls that outlive the pairing or the vault they began under must not
 * reach past it: a held DELETE never drops a newer pairing, and a held code
 * exchange never seals its key into another vault's tomb.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EgressPort } from "../capabilities/runtime-contract.js";
import { kvDelete } from "../kv.js";
import { localNetworkFetchSeams } from "../local-network-fetch.js";
import { sealTestVault } from "../vault/passkey.test-support.js";
import { vaultStore } from "../vault/store.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  lockTomb,
  tombFileKey,
  unlockTomb,
  vfsFlush,
  vfsSeams,
} from "../vfs.js";
import { pluginDaemonSeams, tailnetPluginDaemon } from "./plugin-daemon.js";
import {
  bindPluginPairing,
  currentPluginPairing,
  dropPluginPairing,
  keepPluginPairing,
  pluginPairingPossible,
  pluginPairingRevision,
  subscribePluginPairing,
} from "./plugin-daemon-store.js";
import * as pairingStorage from "./plugin-pairing.js";
import {
  PLUGIN_DAEMON_CONFIG_PATH,
  type PluginDaemonPairing,
  formatPluginPairingCode,
  readPluginDaemonConfig,
} from "./plugin-pairing.js";

const PAGES = "https://opensesame-labs.github.io";
const KEY_X = "UGx1Z2luLWRhZW1vbi1rZXktbm90LWEtcmVhbC0wMSE";
const KEY_Y = "UGx1Z2luLWRhZW1vbi1rZXktbm90LWEtcmVhbC0wMiE";
const KEY_Z = "UGx1Z2luLWRhZW1vbi1rZXktbm90LWEtcmVhbC0wMyE";
const CODE = "UGx1Z2luLXBhaXJpbmctY29kZS1ub3QtcmVhbC0wMSE";
const pairingFor = (token: string): PluginDaemonPairing => ({
  url: "https://desk.tail4c2e.ts.net",
  token,
  origin: PAGES,
  label: "Desk",
});
const PASTED = formatPluginPairingCode({
  url: "https://desk.tail4c2e.ts.net",
  code: CODE,
  origin: PAGES,
  label: "Desk",
});
const OTHER_TOMB = "project-4f2a";
const signal = new AbortController().signal;

/** An egress whose answers the test releases by hand. */
function heldEgress() {
  const started = deferred();
  const waiting: Array<(response: Response) => void> = [];
  const egress: EgressPort = {
    fetch: () =>
      new Promise<Response>((resolve) => {
        waiting.push(resolve);
        started.resolve();
      }),
  };
  return {
    daemon: tailnetPluginDaemon(egress, "agents.surrogate-credentials"),
    waiting,
    started: started.promise,
  };
}

const issued = (token: string) =>
  new Response(JSON.stringify({ id: "4f2a", origin: PAGES, token }), {
    status: 201,
  });

let stop: (() => void) | undefined;

beforeEach(async () => {
  await vfsFlush();
  for (const path of [
    HEADER_PATH,
    BODY_PATH,
    INDEX_PATH,
    MIGRATION_MARKER_PATH,
    PLUGIN_DAEMON_CONFIG_PATH,
  ])
    kvDelete(tombFileKey(PERSONAL_TOMB, path));
  vaultStore.loadActiveProjectScope();
});
async function openPairing() {
  vi.spyOn(localNetworkFetchSeams, "eligible").mockReturnValue(true);
  vi.spyOn(pluginDaemonSeams, "pageOrigin").mockReturnValue(PAGES);
  await sealTestVault(vaultStore);
  stop = subscribePluginPairing(() => {});
}

afterEach(() => {
  stop?.();
  stop = undefined;
  if (vaultStore.isUnlocked()) vaultStore.lock();
  vi.restoreAllMocks();
});

describe("forgetting while the pairing moves", () => {
  beforeEach(openPairing);
  it("leaves a pairing made while the DELETE was out in force, in memory and in the vault", async () => {
    await keepPluginPairing(pairingFor(KEY_X));
    const { daemon, waiting, started } = heldEgress();
    const forgetting = daemon.forget?.(signal);
    await started;
    expect(waiting).toHaveLength(1);
    await keepPluginPairing(pairingFor(KEY_Y));
    waiting[0]?.(new Response(null, { status: 204 }));
    await forgetting;
    expect(currentPluginPairing()).toEqual(pairingFor(KEY_Y));
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toEqual(
      pairingFor(KEY_Y),
    );
  });

  it("still forgets the pairing it was issued for", async () => {
    await keepPluginPairing(pairingFor(KEY_X));
    const { daemon, waiting, started } = heldEgress();
    const forgetting = daemon.forget?.(signal);
    await started;
    waiting[0]?.(new Response(null, { status: 204 }));
    await forgetting;
    expect(currentPluginPairing()).toBeNull();
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toBeNull();
  });
});

describe("pairing while the vault or the pairing moves", () => {
  beforeEach(openPairing);
  it("seals nothing into another vault's tomb when the vault switched during the exchange", async () => {
    const { daemon, waiting, started } = heldEgress();
    const home = vaultStore.activeTomb();
    const pairing = daemon.pair?.(PASTED, signal);
    const refused = expect(pairing).rejects.toMatchObject({ code: "locked" });
    await started;
    unlockTomb(
      OTHER_TOMB,
      await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]),
    );
    vi.spyOn(vaultStore, "activeTomb").mockReturnValue(OTHER_TOMB);
    waiting[0]?.(issued(KEY_Z));
    await refused;
    expect(await readPluginDaemonConfig(OTHER_TOMB)).toBeNull();
    vi.mocked(vaultStore.activeTomb).mockRestore();
    lockTomb(OTHER_TOMB);
    expect(currentPluginPairing()).toBeNull();
    expect(await readPluginDaemonConfig(home)).toBeNull();
  });

  it("refuses, and replaces nothing, when the pairing moved during the exchange", async () => {
    const { daemon, waiting, started } = heldEgress();
    const pairing = daemon.pair?.(PASTED, signal);
    const refused = expect(pairing).rejects.toMatchObject({
      code: "target-changed",
    });
    await started;
    await keepPluginPairing(pairingFor(KEY_Y));
    waiting[0]?.(issued(KEY_Z));
    await refused;
    expect(currentPluginPairing()).toEqual(pairingFor(KEY_Y));
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toEqual(
      pairingFor(KEY_Y),
    );
  });

  it("seals the key when nothing moved", async () => {
    const { daemon, waiting, started } = heldEgress();
    const pairing = daemon.pair?.(PASTED, signal);
    await started;
    waiting[0]?.(issued(KEY_Z));
    await pairing;
    expect(currentPluginPairing()).toEqual(pairingFor(KEY_Z));
  });
});

const PAIRED = pairingFor(KEY_X);
/** Resolves once the store has told its listeners something. */
function nextChange(): Promise<void> {
  return new Promise((resolve) => {
    const stop = subscribePluginPairing(() => {
      stop();
      resolve();
    });
  });
}

describe("the plugin-daemon pairing", () => {
  it("keeps the pairing empty when the stored configuration cannot be read", async () => {
    await sealTestVault(vaultStore);
    const config = tombFileKey(
      vaultStore.activeTomb(),
      PLUGIN_DAEMON_CONFIG_PATH,
    );
    const read = vfsSeams.readRaw;
    vi.spyOn(vfsSeams, "readRaw").mockImplementation((key) => {
      if (key === config) throw new Error("pairing storage unavailable");
      return read(key);
    });
    const load = vi.spyOn(pairingStorage, "readPluginDaemonConfig");
    const told = vi.fn();
    stop = subscribePluginPairing(told);
    await expect(load.mock.results[0]?.value).rejects.toThrow(
      "pairing storage unavailable",
    );
    expect(currentPluginPairing()).toBeNull();
    expect(told).not.toHaveBeenCalled();
  });

  it("is impossible, and nothing is kept, with no vault open", async () => {
    stop = subscribePluginPairing(() => {});
    expect(pluginPairingPossible()).toBe(false);
    expect(currentPluginPairing()).toBeNull();
    await expect(keepPluginPairing(PAIRED)).rejects.toThrow();
  });

  it("is sealed in the open vault, gone when it locks, and back when it opens", async () => {
    await sealTestVault(vaultStore);
    const told = vi.fn();
    stop = subscribePluginPairing(told);
    expect(pluginPairingPossible()).toBe(true);
    await keepPluginPairing(PAIRED);
    expect(currentPluginPairing()).toEqual(PAIRED);
    expect(told).toHaveBeenCalled();
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toEqual(
      PAIRED,
    );
    vaultStore.lock();
    expect(currentPluginPairing()).toBeNull();
    const reopened = nextChange();
    await vaultStore.unlockWithPasskey();
    await reopened;
    expect(currentPluginPairing()).toEqual(PAIRED);
  });

  it("forgets the pairing in the vault as well as in memory", async () => {
    await sealTestVault(vaultStore);
    stop = subscribePluginPairing(() => {});
    await keepPluginPairing(PAIRED);
    await dropPluginPairing(pluginPairingRevision());
    expect(currentPluginPairing()).toBeNull();
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toBeNull();
  });

  it("moves its revision whenever the pairing does, and keeps no key in it", async () => {
    await sealTestVault(vaultStore);
    stop = subscribePluginPairing(() => {});
    const seen = [pluginPairingRevision()];
    await keepPluginPairing(PAIRED);
    seen.push(pluginPairingRevision());
    // The same daemon, paired again with a rotated key.
    await keepPluginPairing({ ...PAIRED, token: `${PAIRED.token.slice(1)}A` });
    seen.push(pluginPairingRevision());
    await dropPluginPairing(pluginPairingRevision());
    seen.push(pluginPairingRevision());
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.every((n) => Number.isInteger(n))).toBe(true);
  });

  it("drops only the pairing it was told about, and keeps only where the call began", async () => {
    await sealTestVault(vaultStore);
    stop = subscribePluginPairing(() => {});
    const began = bindPluginPairing();
    await keepPluginPairing(PAIRED, began);
    const stale = pluginPairingRevision() - 1;
    await dropPluginPairing(stale);
    expect(currentPluginPairing()).toEqual(PAIRED);
    expect(await readPluginDaemonConfig(vaultStore.activeTomb())).toEqual(
      PAIRED,
    );
    await expect(keepPluginPairing(PAIRED, began)).rejects.toMatchObject({
      code: "target-changed",
    });
    await expect(
      keepPluginPairing(PAIRED, { ...began, tomb: "project-4f2a" }),
    ).rejects.toMatchObject({ code: "locked" });
  });

  it("is never kept for a guest", async () => {
    await vaultStore.createGuest();
    stop = subscribePluginPairing(() => {});
    expect(pluginPairingPossible()).toBe(false);
    await expect(keepPluginPairing(PAIRED)).rejects.toThrow();
    expect(currentPluginPairing()).toBeNull();
  });
});
