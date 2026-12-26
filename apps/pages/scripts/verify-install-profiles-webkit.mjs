#!/usr/bin/env node
/**
 * WebKit install-profile screenshots for passkey-only first-run create (#3121).
 *
 *   node apps/pages/scripts/verify-install-profiles-webkit.mjs
 *   VERIFY_SKIP_BUILD=1 INSTALL_PHASE=after node ... --only default
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { devices, webkit } from "@playwright/test";
import { memoryOpfs } from "./lib/memory-opfs-init.mjs";
import { serve } from "./lib/push-worker-harness.mjs";
import {
  appPaths,
  buildDist,
  resolveWalks,
  WALK_NAMES,
} from "./lib/verification-checklist-profiles.mjs";
import {
  applySetupChoice,
  captureChoices,
  dismissGateOffers,
} from "./lib/verification-checklist-setup.mjs";
import { mark } from "./lib/verification-checklist-shot.mjs";
import { remindMeLater } from "./lib/front-door.mjs";
import { waitOpen } from "./lib/pages-journey.mjs";
import { seedPasswordVault } from "./lib/seeded-vault.mjs";
import "@opensesame/app-core/lib/vault/password-seal-test-install.js";

const STORE =
  process.env.PASSKEY_INSTALL_SHOTS ??
  "/cursor/stores/bot/sweep/passkey-seal/screenshots";
const PHASE = process.env.INSTALL_PHASE ?? "both";
const DIST_CACHE =
  process.env.INSTALL_DIST_ROOT ??
  path.resolve(import.meta.dirname, "..", "..", "..", "work", "install-profile-dist");

const DEVICE_CONTEXTS = [
  { tag: "iphone", context: devices["iPhone 13"] },
  { tag: "ipad", context: devices["iPad (gen 7)"] },
];

const RETRY = "Passkey was cancelled or timed out. Try again.";
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const DEV_URL = process.env.INSTALL_DEV_URL;

/** Passkey-only create can open on the door or the create page heading. */
async function openCreateDoor(page, shot, record, href) {
  await page.goto(href, { waitUntil: "domcontentloaded" });
  const door = page.getByRole("button", { name: "Create my vault", exact: true });
  const createPage = page.getByRole("heading", {
    level: 1,
    name: "Create your vault",
  });
  await dismissGateOffers(page);
  await door.or(createPage).first().waitFor({ state: "visible", timeout: 120_000 });
  await shot("front-door");
  const skip = await page
    .getByRole("button", { name: "Try it without saving" })
    .count();
  const guestButton = await page
    .getByRole("button", { name: "Continue as guest", exact: true })
    .count();
  mark(record, "U3-door-skip", skip === 1, `skip buttons: ${skip}`);
  mark(
    record,
    "U3-no-continue-as-guest-on-door",
    guestButton === 0,
    `Continue as guest: ${guestButton}`,
  );
}

function selectedNames(argv) {
  const at = argv.indexOf("--only");
  if (at === -1) return undefined;
  const raw = argv[at + 1];
  if (!raw) throw new Error("--only needs a comma-separated profile list");
  return raw
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

function phases() {
  if (PHASE === "both") return ["before", "after"];
  return [PHASE];
}

/**
 * A passkey that satisfies the create ceremony and the physical assertion
 * reader: PRF `results.first`, clientDataJSON, and authenticatorData whose
 * first 32 bytes are SHA-256(rpId) with UP|UV set. `new PublicKeyCredential()`
 * is not used — the platform constructor throws, and a branded native object
 * would not bind to the constructor the page captured.
 */
function webkitPasskeyMocks() {
  function MockPublicKeyCredential() {}
  MockPublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () =>
    Promise.resolve(true);
  MockPublicKeyCredential.isConditionalMediationAvailable = () =>
    Promise.resolve(false);
  MockPublicKeyCredential.getClientCapabilities = () =>
    Promise.resolve({ "extension:prf": true, prf: true });
  const installApi = (target) => {
    try {
      Object.defineProperty(target, "PublicKeyCredential", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: MockPublicKeyCredential,
      });
      return globalThis.PublicKeyCredential === MockPublicKeyCredential;
    } catch {
      return false;
    }
  };
  if (!installApi(globalThis)) installApi(Window.prototype);
  const api =
    globalThis.PublicKeyCredential === MockPublicKeyCredential
      ? MockPublicKeyCredential
      : globalThis.PublicKeyCredential;
  globalThis.__passkeyApi =
    api === MockPublicKeyCredential ? "mock" : "native";

  function viewOf(value) {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return new Uint8Array();
  }

  function copyBuffer(value) {
    const view = viewOf(value);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  }

  function b64url(value) {
    const view = viewOf(value);
    let bin = "";
    for (let index = 0; index < view.length; index += 1) {
      bin += String.fromCharCode(view[index]);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function utf8Buffer(text) {
    const encoded = new TextEncoder().encode(text);
    return encoded.buffer.byteLength === encoded.byteLength
      ? encoded.buffer
      : encoded.slice().buffer;
  }

  function prfSalt(options) {
    const prf = options?.publicKey?.extensions?.prf;
    if (prf?.eval?.first) return prf.eval.first;
    const byCredential = prf?.evalByCredential;
    if (byCredential && typeof byCredential === "object") {
      const values = Object.values(byCredential);
      if (values[0]?.first) return values[0].first;
    }
    return null;
  }

  function blankCredential() {
    const made = Object.create(api.prototype);
    if (made instanceof api) return made;
    return Object.create(MockPublicKeyCredential.prototype);
  }

  const STORAGE_KEY = "__webkitPasskeyMaterial";
  let storedKey = null;
  let storedPublicKey = null;
  let signCounter = 0;

  function b64urlToBytes(value) {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const bin = atob(padded + pad);
    const out = new Uint8Array(bin.length);
    for (let index = 0; index < bin.length; index += 1) {
      out[index] = bin.charCodeAt(index);
    }
    return out;
  }

  async function restorePasskeyMaterial() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      storedKey = {
        privateKey: await crypto.subtle.importKey(
          "jwk",
          saved.privateJwk,
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["sign"],
        ),
        publicKey: await crypto.subtle.importKey(
          "jwk",
          saved.publicJwk,
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["verify"],
        ),
      };
      storedPublicKey = await crypto.subtle.exportKey(
        "spki",
        storedKey.publicKey,
      );
      signCounter = saved.signCounter ?? 0;
      globalThis.__lastPasskeyRawId = b64urlToBytes(saved.rawId).buffer;
    } catch {
      storedKey = null;
    }
  }

  async function persistPasskeyMaterial(rawId, privateJwk, publicJwk) {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        privateJwk,
        publicJwk,
        rawId: b64url(rawId),
        signCounter,
      }),
    );
  }

  function persistSignCounter() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      saved.signCounter = signCounter;
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* ignore */
    }
  }

  async function rpIdHash(rpId) {
    const host = rpId || location.hostname;
    return new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(host)),
    );
  }

  async function assertionAuthData(rpId) {
    const hash = await rpIdHash(rpId);
    const data = new Uint8Array(37);
    data.set(hash, 0);
    data[32] = 0x05;
    signCounter += 1;
    new DataView(data.buffer).setUint32(33, signCounter, false);
    return data.buffer;
  }

  async function attestationAuthData(rpId, rawId) {
    const hash = await rpIdHash(rpId);
    const idView = viewOf(rawId);
    const jwk = await crypto.subtle.exportKey("jwk", storedKey.publicKey);
    const cose = concatBytes(
      Uint8Array.of(0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32),
      b64urlToBytes(jwk.x),
      Uint8Array.of(0x22, 0x58, 32),
      b64urlToBytes(jwk.y),
    );
    const data = new Uint8Array(37 + 16 + 2 + idView.length + cose.length);
    data.set(hash, 0);
    data[32] = 0x45;
    const aaguidOff = 37;
    data.set(new Uint8Array(16), aaguidOff);
    new DataView(data.buffer).setUint16(aaguidOff + 16, idView.length, false);
    data.set(idView, aaguidOff + 18);
    data.set(cose, aaguidOff + 18 + idView.length);
    return data.buffer;
  }

  function concatBytes(...parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  function cborBytes(data) {
    return concatBytes(Uint8Array.of(0x58, data.length), data);
  }

  function cborShortText(value) {
    const text = new TextEncoder().encode(value);
    return concatBytes(Uint8Array.of(0x60 + text.length), text);
  }

  function noneAttestation(authData) {
    const auth = viewOf(authData);
    return concatBytes(
      Uint8Array.of(0xa3),
      cborShortText("fmt"),
      cborShortText("none"),
      cborShortText("attStmt"),
      Uint8Array.of(0xa0),
      cborShortText("authData"),
      Uint8Array.of(0x58, auth.length),
      auth,
    ).buffer;
  }

  function derInt(value) {
    let start = 0;
    while (start < value.length - 1 && value[start] === 0) start += 1;
    let int = value.subarray(start);
    if ((int[0] ?? 0) & 0x80) {
      const padded = new Uint8Array(int.length + 1);
      padded.set(int, 1);
      int = padded;
    }
    return concatBytes(Uint8Array.of(0x02, int.length), int);
  }

  /** IEEE P1363 r||s to ASN.1 DER, matching app-core `p1363ToDer`. */
  function p1363ToDer(raw) {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const body = concatBytes(
      derInt(bytes.subarray(0, 32)),
      derInt(bytes.subarray(32, 64)),
    );
    return concatBytes(Uint8Array.of(0x30, body.length), body);
  }

  async function signAssertion(authData, clientDataJSON) {
    const auth = viewOf(authData);
    const clientHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", viewOf(clientDataJSON)),
    );
    const message = new Uint8Array(auth.length + 32);
    message.set(auth, 0);
    message.set(clientHash, auth.length);
    const raw = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        storedKey.privateKey,
        message,
      ),
    );
    return p1363ToDer(raw).buffer;
  }

  function makeCredential(rawId, extensions, type, challenge, authData, extra) {
    const credential = blankCredential();
    const challengeBytes = challenge
      ? viewOf(challenge)
      : crypto.getRandomValues(new Uint8Array(32));
    credential.id = b64url(rawId);
    credential.rawId = rawId instanceof ArrayBuffer ? rawId : copyBuffer(rawId);
    credential.type = "public-key";
    const clientDataJSON = utf8Buffer(
      JSON.stringify({
        type,
        challenge: b64url(challengeBytes),
        origin: location.origin,
        crossOrigin: false,
      }),
    );
    credential.response = {
      clientDataJSON,
      authenticatorData: authData,
      attestationObject:
        type === "webauthn.create"
          ? noneAttestation(authData)
          : new Uint8Array(0).buffer,
      signature: extra?.signature,
      getAuthenticatorData() {
        return authData;
      },
      getPublicKey() {
        return extra?.publicKey ?? null;
      },
      getPublicKeyAlgorithm() {
        return extra?.algorithm ?? -7;
      },
    };
    credential.getClientExtensionResults = () => extensions;
    globalThis.__passkeyBind =
      credential instanceof (globalThis.PublicKeyCredential ?? api);
    return credential;
  }

  function currentPasskeyMode() {
    try {
      const stored = sessionStorage.getItem("__passkeyMode");
      if (stored) return stored;
    } catch {
      /* sessionStorage can throw in a private document */
    }
    return globalThis.__passkeyMode || "success";
  }
  globalThis.__passkeyMode = currentPasskeyMode();

  async function create(options) {
    if (currentPasskeyMode() === "cancel") {
      throw new DOMException("cancelled", "NotAllowedError");
    }
    const salt = prfSalt(options);
    const prfOut = salt
      ? await crypto.subtle.digest("SHA-256", salt)
      : crypto.getRandomValues(new Uint8Array(32)).buffer;
    storedKey = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    storedPublicKey = await crypto.subtle.exportKey("spki", storedKey.publicKey);
    const privateJwk = await crypto.subtle.exportKey("jwk", storedKey.privateKey);
    const publicJwk = await crypto.subtle.exportKey("jwk", storedKey.publicKey);
    const rawId = crypto.getRandomValues(new Uint8Array(32)).buffer;
    const authData = await attestationAuthData(
      options?.publicKey?.rp?.id,
      rawId,
    );
    const credential = makeCredential(
      rawId,
      { prf: { enabled: true, results: { first: prfOut } } },
      "webauthn.create",
      options?.publicKey?.challenge,
      authData,
      { publicKey: storedPublicKey, algorithm: -7 },
    );
    globalThis.__lastPasskeyRawId = credential.rawId;
    signCounter = 0;
    await persistPasskeyMaterial(rawId, privateJwk, publicJwk);
    return credential;
  }

  async function get(options) {
    await restorePasskeyMaterial();
    if (currentPasskeyMode() === "cancel") {
      throw new DOMException("cancelled", "NotAllowedError");
    }
    const salt = prfSalt(options);
    const prfOut = salt
      ? await crypto.subtle.digest("SHA-256", salt)
      : crypto.getRandomValues(new Uint8Array(32)).buffer;
    const allowed = options?.publicKey?.allowCredentials?.[0]?.id;
    const rawId = allowed
      ? copyBuffer(allowed)
      : (globalThis.__lastPasskeyRawId ??
        crypto.getRandomValues(new Uint8Array(32)).buffer);
    if (!storedKey) {
      throw new DOMException("no credential", "NotAllowedError");
    }
    const authData = await assertionAuthData(options?.publicKey?.rpId);
    const clientData = utf8Buffer(
      JSON.stringify({
        type: "webauthn.get",
        challenge: b64url(
          options?.publicKey?.challenge
            ? viewOf(options.publicKey.challenge)
            : crypto.getRandomValues(new Uint8Array(32)),
        ),
        origin: location.origin,
        crossOrigin: false,
      }),
    );
    const signature = await signAssertion(authData, clientData);
    const credential = makeCredential(
      rawId,
      { prf: { enabled: true, results: { first: prfOut } } },
      "webauthn.get",
      options?.publicKey?.challenge,
      authData,
      { signature, publicKey: storedPublicKey, algorithm: -7 },
    );
    persistSignCounter();
    return credential;
  }

  const container = { create, get };
  const define = (target) =>
    Object.defineProperty(target, "credentials", {
      configurable: true,
      enumerable: true,
      get: () => container,
    });
  try {
    define(navigator);
  } catch {
    try {
      define(Navigator.prototype);
    } catch {
      navigator.credentials = container;
    }
  }
}

async function assertNoPassword(page, label) {
  for (const name of [
    "Password",
    "Device PIN",
    "Type it again",
    "Master password",
  ]) {
    assert.equal(
      await page.getByLabel(name, { exact: true }).count(),
      0,
      `${label}: no "${name}" label`,
    );
  }
  for (const [name, exact] of [
    ["Use a password instead", false],
    ["Use a passkey or PIN instead", true],
  ]) {
    assert.equal(
      await page.getByRole("button", { name, exact }).count(),
      0,
      `${label}: no "${name}" button`,
    );
  }
  assert.equal(
    await page.getByRole("tab", { name: "PIN", exact: true }).count(),
    0,
    `${label}: no PIN tab`,
  );
  assert.equal(
    await page.locator('input[type="password"]').count(),
    0,
    `${label}: no password inputs`,
  );
}

/** Screenshot plus the visible text `captureChoices` and `confirmMinimal` assert on. */
async function shot(page, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
  return page.evaluate(() => document.body.innerText);
}

/** Front door or first-run unlock — passkey-only seal uses a different label. */
async function createVaultButton(page) {
  const door = page.getByRole("button", { name: "Create my vault", exact: true });
  const unlock = page.getByRole("button", {
    name: /Create vault with passkey/i,
  });
  await door.or(unlock).first().waitFor({ state: "visible", timeout: 60_000 });
  return (await door.isVisible().catch(() => false)) ? door : unlock;
}

function emptyRecord() {
  return { checks: [] };
}

/** Fail the walk when any `mark()` check is not ok. */
function assertRecord(record) {
  const failed = record.checks.filter((check) => !check.ok);
  if (failed.length === 0) return;
  const lines = failed.map(
    (check) => `${check.id}: ${check.detail || "not ok"}`,
  );
  throw new Error(`mark() checks failed:\n${lines.join("\n")}`);
}

async function walkProfileBefore({ browser, distDir, phase, walk, device }) {
  const outDir = path.join(STORE, phase, walk.name, device.tag);
  let url = DEV_URL;
  let server = null;
  if (!url) {
    const index = path.join(distDir, "index.html");
    assert.ok(fs.existsSync(index), `missing build ${index}`);
    server = await serve(distDir, base, null);
    url = `http://localhost:${server.address().port}${base}`;
  }
  const context = await browser.newContext({
    ...device.context,
    serviceWorkers: "block",
  });
  await context.addInitScript(memoryOpfs);
  const page = await context.newPage();
  try {
    const record = emptyRecord();
    await openCreateDoor(page, (step) => shot(page, outDir, step), record, url);
    await captureChoices(page, (step) => shot(page, outDir, step), record);
    await applySetupChoice(
      page,
      (step) => shot(page, outDir, step),
      record,
      walk.setupChoice,
    );
    await shot(page, outDir, "create-door-before-policy");
    assertRecord(record);
    console.log(`PASS ${phase}/${walk.name}/${device.tag} (picker only)`);
  } finally {
    await context.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  }
}

async function walkProfile({ browser, distDir, phase, walk, device }) {
  const outDir = path.join(STORE, phase, walk.name, device.tag);
  let url = DEV_URL;
  let server = null;
  if (!url) {
    const index = path.join(distDir, "index.html");
    assert.ok(fs.existsSync(index), `missing build ${index}`);
    server = await serve(distDir, base, null);
    url = `http://localhost:${server.address().port}${base}`;
  }
  const context = await browser.newContext({
    ...device.context,
    serviceWorkers: "block",
  });
  await context.addInitScript(memoryOpfs);
  await context.addInitScript(webkitPasskeyMocks);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const record = emptyRecord();
  try {
    await openCreateDoor(page, (step) => shot(page, outDir, step), record, url);
    await captureChoices(page, (step) => shot(page, outDir, step), record);
    await applySetupChoice(
      page,
      (step) => shot(page, outDir, step),
      record,
      walk.setupChoice,
    );
    const createBtn = await createVaultButton(page);
    await shot(page, outDir, "create-door");

    await page.evaluate(() => {
      globalThis.__passkeyMode = "success";
    });
    await (device.context.hasTouch ? createBtn.tap() : createBtn.click());
    try {
      await waitOpen(page);
    } catch (error) {
      const inline = await page
        .locator(".door__problem")
        .allInnerTexts()
        .catch(() => []);
      const notice = await page
        .locator(".notice-corner")
        .innerText()
        .catch(() => "");
      const opfs = await page
        .evaluate(() => ({
          mode: globalThis.__opfsMode ?? null,
          native: globalThis.__opfsNativeError ?? null,
          api: globalThis.__passkeyApi ?? null,
          bind: globalThis.__passkeyBind ?? null,
        }))
        .catch(() => null);
      throw new Error(
        `${error.message}\ninline: ${inline.join(" | ") || "(none)"}\nnotice: ${notice || "(none)"}\nopfs: ${JSON.stringify(opfs)}\npage: ${pageErrors.join(" | ") || "(none)"}\nconsole: ${consoleErrors.slice(-8).join(" | ") || "(none)"}`,
      );
    }
    const storageNoise = consoleErrors.filter((line) =>
      /opfs|origin file|physical storage|getDirectory|Original durable/i.test(
        line,
      ),
    );
    if (pageErrors.length > 0 || storageNoise.length > 0) {
      throw new Error(
        `create reached Lock vault with storage errors\npage: ${pageErrors.join(" | ") || "(none)"}\nconsole: ${storageNoise.join(" | ") || "(none)"}`,
      );
    }
    assert.equal(
      await page.locator(".door__problem").count(),
      0,
      "create does not leave an inline door problem",
    );
    await remindMeLater(page);
    await shot(page, outDir, "create-success");
    await assertNoPassword(page, "after success");

    const cancelContext = await browser.newContext({
      ...device.context,
      serviceWorkers: "block",
    });
    await cancelContext.addInitScript(memoryOpfs);
    await cancelContext.addInitScript(webkitPasskeyMocks);
    const cancelPage = await cancelContext.newPage();
    await openCreateDoor(cancelPage, async () => "", record, url);
    await dismissGateOffers(cancelPage);
    await cancelPage.getByRole("button", { name: "Choose features first" }).click();
    await applySetupChoice(cancelPage, async () => "", record, walk.setupChoice);
    await cancelPage.evaluate(() => {
      sessionStorage.setItem("__passkeyMode", "cancel");
      globalThis.__passkeyMode = "cancel";
    });
    const retryBtn = await createVaultButton(cancelPage);
    await (device.context.hasTouch ? retryBtn.tap() : retryBtn.click());
    try {
      await cancelPage
        .locator('.notice-corner [data-notice-id="create-vault"]', {
          hasText: RETRY,
        })
        .waitFor({ timeout: 40_000 });
    } catch (error) {
      const detail = await cancelPage
        .evaluate(() => ({
          mode: globalThis.__passkeyMode ?? null,
          api: globalThis.__passkeyApi ?? null,
          title: document.querySelector("h1")?.textContent ?? "",
          notices: document.querySelector(".notice-corner")?.textContent ?? "",
          body: document.body.innerText.slice(0, 1200),
        }))
        .catch(() => null);
      throw new Error(
        `${error.message}\ncancel-page: ${JSON.stringify(detail)}`,
      );
    }
    assert.equal(
      await cancelPage.locator(".door__problem", { hasText: RETRY }).count(),
      0,
      "cancel is not written on the door form",
    );
    await assertNoPassword(cancelPage, "after cancel");
    await shot(cancelPage, outDir, "cancel-retry-only");
    assertRecord(record);
    await cancelContext.close();

    const legacyContext = await browser.newContext({
      ...device.context,
      serviceWorkers: "block",
    });
    await legacyContext.addInitScript(memoryOpfs);
    await legacyContext.addInitScript(webkitPasskeyMocks);
    const origin = new URL(url).origin;
    await seedPasswordVault(legacyContext, origin);
    const legacyPage = await legacyContext.newPage();
    await legacyPage.goto(url, { waitUntil: "load" });
    await legacyPage
      .getByText(/^Sealed with a password or PIN\./)
      .waitFor({ timeout: 60_000 });
    const replace = legacyPage.getByRole("button", {
      name: "Replace vault with passkey",
    });
    await replace.waitFor({ timeout: 60_000 });
    await legacyPage
      .locator(".unlock__hero .cipher-wordmark--settled")
      .waitFor({ state: "visible", timeout: 15_000 });
    await replace.click();
    await legacyPage
      .getByRole("button", { name: /Create vault with passkey/i })
      .waitFor({ state: "visible", timeout: 60_000 });
    await assertNoPassword(legacyPage, "legacy recreate after replace");
    await shot(legacyPage, outDir, "legacy-password-recreate");
    await legacyContext.close();
    console.log(`PASS ${phase}/${walk.name}/${device.tag}`);
  } finally {
    await context.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  }
}

function buildKeyDistDir(phase, buildKey) {
  return path.join(DIST_CACHE, phase, buildKey);
}

function ensureBeforeRepo(appRoot) {
  const beforeRoot = path.join(DIST_CACHE, "before", "_repo");
  if (!fs.existsSync(path.join(beforeRoot, ".git"))) {
    execFileSync("git", ["worktree", "add", "--detach", beforeRoot, "origin/main"], {
      cwd: appRoot,
      stdio: "inherit",
    });
  } else {
    execFileSync("git", ["fetch", "origin", "main"], { cwd: beforeRoot, stdio: "inherit" });
    execFileSync("git", ["checkout", "--detach", "origin/main"], {
      cwd: beforeRoot,
      stdio: "inherit",
    });
  }
  return beforeRoot;
}

function beforeAppPaths(beforeRoot) {
  return {
    appRoot: path.join(beforeRoot, "apps/pages"),
    scriptsDir: path.join(beforeRoot, "apps/pages/scripts"),
    profilesDir: path.join(beforeRoot, "apps/pages/capability-profiles"),
  };
}

function ensureBuild(phase, walk, paths) {
  const distDir = buildKeyDistDir(phase, walk.buildKey);
  if (
    process.env.VERIFY_SKIP_BUILD === "1" &&
    fs.existsSync(path.join(distDir, "index.html"))
  ) {
    console.error(`[install-webkit] reuse ${distDir}`);
    return distDir;
  }
  fs.mkdirSync(distDir, { recursive: true });
  let buildPaths = paths;
  if (phase === "before") {
    execFileSync("git", ["fetch", "origin", "main"], {
      cwd: paths.appRoot,
      stdio: "inherit",
    });
    buildPaths = beforeAppPaths(ensureBeforeRepo(paths.appRoot));
  }
  buildDist({
    appRoot: buildPaths.appRoot,
    scriptsDir: buildPaths.scriptsDir,
    outDir: distDir,
    capabilityProfile: walk.capabilityProfile,
  });
  return distDir;
}

async function main() {
  const paths = appPaths();
  const names = selectedNames(process.argv) ?? WALK_NAMES;
  const walks = resolveWalks(paths.profilesDir, names);
  const browser = await webkit.launch();
  try {
    for (const phase of phases()) {
      for (const walk of walks) {
        const distDir = DEV_URL ? null : ensureBuild(phase, walk, paths);
        for (const device of DEVICE_CONTEXTS) {
          if (phase === "before") {
            await walkProfileBefore({ browser, distDir, phase, walk, device });
          } else {
            await walkProfile({ browser, distDir, phase, walk, device });
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});