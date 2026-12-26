import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("./webkit-passkey-mocks.mjs", import.meta.url),
  "utf8",
);

function installMocks() {
  const realm = vm.createContext();
  realm.globalThis = realm;
  realm.crypto = crypto;
  realm.Uint8Array = Uint8Array;
  realm.ArrayBuffer = ArrayBuffer;
  realm.TextEncoder = TextEncoder;
  realm.DOMException = DOMException;
  realm.Object = Object;
  realm.Promise = Promise;
  realm.btoa = btoa;
  realm.location = { hostname: "localhost", origin: "http://localhost" };
  const stored = new Map();
  realm.sessionStorage = {
    getItem(key) {
      return stored.has(key) ? stored.get(key) : null;
    },
    setItem(key, value) {
      stored.set(key, String(value));
    },
  };
  realm.navigator = {};
  const script = source.replace(
    "export function webkitPasskeyMocks()",
    "globalThis.webkitPasskeyMocks = function webkitPasskeyMocks()",
  );
  vm.runInContext(`"use strict";\n${script}`, realm);
  realm.webkitPasskeyMocks();
  return realm.navigator;
}

function b64url(value) {
  const view =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  let bin = "";
  for (let index = 0; index < view.length; index += 1) {
    bin += String.fromCharCode(view[index]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function prfBytes(salt, rawId) {
  const saltBytes = new Uint8Array(salt);
  const idBytes = new Uint8Array(
    rawId instanceof ArrayBuffer
      ? rawId
      : rawId.buffer.slice(
          rawId.byteOffset,
          rawId.byteOffset + rawId.byteLength,
        ),
  );
  const mixed = new Uint8Array(saltBytes.byteLength + idBytes.byteLength);
  mixed.set(saltBytes, 0);
  mixed.set(idBytes, saltBytes.byteLength);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", mixed));
}

describe("webkit passkey mocks", () => {
  it("reports prf.enabled on create and prefers the credential salt", async () => {
    const nav = installMocks();
    const saltDefault = new Uint8Array([1, 2, 3, 5]);
    const created = await nav.credentials.create({
      publicKey: {
        challenge: new Uint8Array([7, 7, 7, 7]),
        rp: { id: "localhost", name: "OpenSesame" },
        extensions: { prf: { eval: { first: saltDefault } } },
      },
    });
    const createdPrf = created.getClientExtensionResults().prf;
    assert.equal(createdPrf.enabled, true);
    assert.deepEqual(
      new Uint8Array(createdPrf.results.first),
      await prfBytes(saltDefault, created.rawId),
    );

    const saltNamed = new Uint8Array([9, 8, 7, 6]);
    const saltOther = new Uint8Array([4, 4, 4, 4]);
    const key = b64url(created.rawId);
    const otherKey = b64url(new Uint8Array([5, 5, 5, 5]));
    const got = await nav.credentials.get({
      publicKey: {
        challenge: new Uint8Array([8, 8, 8, 8]),
        rpId: "localhost",
        allowCredentials: [{ type: "public-key", id: created.rawId }],
        extensions: {
          prf: {
            eval: { first: saltDefault },
            evalByCredential: {
              [otherKey]: { first: saltOther },
              [key]: { first: saltNamed },
            },
          },
        },
      },
    });
    assert.deepEqual(
      new Uint8Array(got.getClientExtensionResults().prf.results.first),
      await prfBytes(saltNamed, got.rawId),
    );
  });

  it("falls back to eval.first when this credential has no salt", async () => {
    const nav = installMocks();
    const saltDefault = new Uint8Array([2, 2, 2, 2]);
    const saltOther = new Uint8Array([6, 6, 6, 6]);
    const created = await nav.credentials.create({
      publicKey: {
        challenge: new Uint8Array([1]),
        rp: { id: "localhost" },
        extensions: { prf: { eval: { first: saltDefault } } },
      },
    });
    const got = await nav.credentials.get({
      publicKey: {
        challenge: new Uint8Array([1]),
        rpId: "localhost",
        allowCredentials: [{ type: "public-key", id: created.rawId }],
        extensions: {
          prf: {
            eval: { first: saltDefault },
            evalByCredential: {
              [b64url(new Uint8Array([9, 9, 9, 9]))]: { first: saltOther },
            },
          },
        },
      },
    });
    assert.deepEqual(
      new Uint8Array(got.getClientExtensionResults().prf.results.first),
      await prfBytes(saltDefault, got.rawId),
    );
  });

  it("does not borrow another credential's salt when this rawId has none", async () => {
    const nav = installMocks();
    const saltOther = new Uint8Array([6, 6, 6, 6]);
    const created = await nav.credentials.create({
      publicKey: {
        challenge: new Uint8Array([1]),
        rp: { id: "localhost" },
      },
    });
    const got = await nav.credentials.get({
      publicKey: {
        challenge: new Uint8Array([1]),
        rpId: "localhost",
        allowCredentials: [{ type: "public-key", id: created.rawId }],
        extensions: {
          prf: {
            evalByCredential: {
              [b64url(new Uint8Array([9, 9, 9, 9]))]: { first: saltOther },
            },
          },
        },
      },
    });
    const actual = new Uint8Array(
      got.getClientExtensionResults().prf.results.first,
    );
    assert.equal(actual.byteLength, 32);
    assert.notDeepEqual(actual, await prfBytes(saltOther, got.rawId));
  });
});
