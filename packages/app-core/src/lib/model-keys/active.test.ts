import { afterEach, describe, expect, it } from "vitest";
import {
  activeModelKeyBroker,
  bindModelKeyBroker,
  modelKeysVersion,
} from "./active.js";
import { expectRefused, harness, newSigner } from "./harness.test-support.js";

const releases: (() => void)[] = [];

afterEach(() => {
  for (const release of releases.splice(0).reverse()) release();
});

function bind(h: ReturnType<typeof harness>) {
  const release = bindModelKeyBroker(h.broker);
  releases.push(release);
  return release;
}

async function issue(
  h: ReturnType<typeof harness>,
  signer: Awaited<ReturnType<typeof newSigner>>,
) {
  const { token } = await h.root(signer);
  return {
    call: () => h.call(token, signer, { body: h.chat() }),
    exchange: () => h.exchange(token, null, { signer }),
  };
}

describe("the page's broker", () => {
  it("ends the keys of the broker a new one replaces", async () => {
    const a = harness();
    const b = harness();
    const signer = await newSigner();
    const keyA = await issue(a, signer);
    const keyB = await issue(b, signer);
    bind(a);
    await expect(keyA.call()).resolves.toBeDefined();

    bind(b);

    expect(activeModelKeyBroker()).toBe(b.broker);
    expect(a.broker.list()).toEqual([]);
    await expectRefused(keyA.call(), "invalid_token", "key.inactive");
    await expectRefused(keyA.exchange(), "invalid_grant", "subject.unknown");
    // the new broker's own keys are untouched by the replacement
    await expect(keyB.call()).resolves.toBeDefined();
  });

  it("lets a superseded broker's release end its keys without disturbing the current one", async () => {
    const a = harness();
    const b = harness();
    const signer = await newSigner();
    const releaseA = bind(a);
    bind(b);
    const keyA = await issue(a, signer);
    const keyB = await issue(b, signer);
    const before = modelKeysVersion();

    releaseA();

    expect(a.broker.list()).toEqual([]);
    await expectRefused(keyA.call(), "invalid_token", "key.inactive");
    expect(activeModelKeyBroker()).toBe(b.broker);
    expect(b.broker.list()).toHaveLength(1);
    await expect(keyB.call()).resolves.toBeDefined();
    expect(modelKeysVersion()).toBe(before);
  });

  it("is released once by its own release, and a second release changes nothing", async () => {
    const a = harness();
    const b = harness();
    const signer = await newSigner();
    const releaseA = bind(a);
    releaseA();
    expect(activeModelKeyBroker()).toBeNull();
    bind(b);
    const keyB = await issue(b, signer);
    releaseA();
    expect(activeModelKeyBroker()).toBe(b.broker);
    await expect(keyB.call()).resolves.toBeDefined();
  });

  it("keeps the keys of a broker that is bound again as itself", async () => {
    const a = harness();
    const signer = await newSigner();
    const keyA = await issue(a, signer);
    bind(a);
    bind(a);
    await expect(keyA.call()).resolves.toBeDefined();
  });
});
