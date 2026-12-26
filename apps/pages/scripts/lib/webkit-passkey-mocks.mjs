/**
 * Playwright WebKit has no CDP virtual authenticator. Install before navigation
 * via `context.addInitScript(webkitPasskeyMocks)` — same contract as
 * `verify-install-profiles-webkit.mjs` on PR #3121.
 */
export function webkitPasskeyMocks() {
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

  function decodeB64url(text) {
    try {
      const normalized = text.replace(/-/g, "+").replace(/_/g, "/");
      const pad =
        normalized.length % 4 === 0
          ? ""
          : "=".repeat(4 - (normalized.length % 4));
      const bin = atob(normalized + pad);
      const out = new Uint8Array(bin.length);
      for (let index = 0; index < bin.length; index += 1) {
        out[index] = bin.charCodeAt(index);
      }
      return out;
    } catch {
      return null;
    }
  }

  function bytesEqual(left, right) {
    if (left.byteLength !== right.byteLength) return false;
    for (let index = 0; index < left.byteLength; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }

  function saltForCredential(byCredential, credentialId) {
    if (
      !byCredential ||
      typeof byCredential !== "object" ||
      credentialId == null
    ) {
      return null;
    }
    if (typeof credentialId === "string" && byCredential[credentialId]?.first) {
      return byCredential[credentialId].first;
    }
    const idBytes = viewOf(credentialId);
    if (idBytes.byteLength === 0) return null;
    const encoded = b64url(idBytes);
    if (byCredential[encoded]?.first) return byCredential[encoded].first;
    for (const [key, row] of Object.entries(byCredential)) {
      if (!row?.first) continue;
      const decoded = decodeB64url(key);
      if (decoded && bytesEqual(decoded, idBytes)) return row.first;
    }
    return null;
  }

  function prfSalt(options, credentialId) {
    const prf = options?.publicKey?.extensions?.prf;
    if (!prf || typeof prf !== "object") return null;
    const selected = saltForCredential(prf.evalByCredential, credentialId);
    if (selected) return selected;
    if (prf.eval?.first) return prf.eval.first;
    return null;
  }

  async function prfResult(rawId, salt) {
    if (!salt) return crypto.getRandomValues(new Uint8Array(32)).buffer;
    const idBytes = viewOf(rawId);
    const saltBytes = viewOf(salt);
    const combined = new Uint8Array(idBytes.byteLength + saltBytes.byteLength);
    combined.set(idBytes, 0);
    combined.set(saltBytes, idBytes.byteLength);
    return crypto.subtle.digest("SHA-256", combined);
  }

  function blankCredential() {
    const made = Object.create(api.prototype);
    if (made instanceof api) return made;
    return Object.create(MockPublicKeyCredential.prototype);
  }

  async function authenticatorData(rpId) {
    const host = rpId || location.hostname;
    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(host)),
    );
    const data = new Uint8Array(37);
    data.set(hash, 0);
    data[32] = 0x05;
    return data.buffer;
  }

  function makeCredential(rawId, extensions, type, challenge, authData) {
    const credential = blankCredential();
    const challengeBytes = challenge
      ? viewOf(challenge)
      : crypto.getRandomValues(new Uint8Array(32));
    credential.id = b64url(rawId);
    credential.rawId = rawId instanceof ArrayBuffer ? rawId : copyBuffer(rawId);
    credential.type = "public-key";
    credential.response = {
      clientDataJSON: utf8Buffer(
        JSON.stringify({
          type,
          challenge: b64url(challengeBytes),
          origin: location.origin,
          crossOrigin: false,
        }),
      ),
      authenticatorData: authData,
      attestationObject: new Uint8Array(8).buffer,
      getAuthenticatorData() {
        return authData;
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
    const rawId = crypto.getRandomValues(new Uint8Array(32)).buffer;
    const salt = prfSalt(options, rawId);
    const prfOut = await prfResult(rawId, salt);
    const credential = makeCredential(
      rawId,
      { prf: { results: { first: prfOut } } },
      "webauthn.create",
      options?.publicKey?.challenge,
      await authenticatorData(options?.publicKey?.rp?.id),
    );
    globalThis.__lastPasskeyRawId = credential.rawId;
    return credential;
  }

  async function get(options) {
    if (currentPasskeyMode() === "cancel") {
      throw new DOMException("cancelled", "NotAllowedError");
    }
    const allowed = options?.publicKey?.allowCredentials?.[0]?.id;
    const rawId = allowed
      ? copyBuffer(allowed)
      : (globalThis.__lastPasskeyRawId ??
        crypto.getRandomValues(new Uint8Array(32)).buffer);
    const salt = prfSalt(options, rawId);
    const prfOut = await prfResult(rawId, salt);
    return makeCredential(
      rawId,
      { prf: { results: { first: prfOut } } },
      "webauthn.get",
      options?.publicKey?.challenge,
      await authenticatorData(options?.publicKey?.rpId),
    );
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