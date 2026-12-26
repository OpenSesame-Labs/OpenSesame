/**
 * Playwright WebKit has no CDP virtual authenticator. Install before navigation
 * via `context.addInitScript(webkitPasskeyMocks)` — same contract as
 * `verify-install-profiles-webkit.mjs` on PR #3121.
 */
export function webkitPasskeyMocks() {
  // biome-ignore lint/correctness/noComponentHookFactories: a WebIDL credential constructor stub, not a React component.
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
  globalThis.__passkeyApi = api === MockPublicKeyCredential ? "mock" : "native";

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
    return btoa(bin)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }

  function utf8Buffer(text) {
    const encoded = new TextEncoder().encode(text);
    return encoded.buffer.byteLength === encoded.byteLength
      ? encoded.buffer
      : encoded.slice().buffer;
  }

  function prfSalt(options, rawId) {
    const prf = options?.publicKey?.extensions?.prf;
    const byCredential = prf?.evalByCredential;
    // A default eval salt must not hide the salt named for this credential.
    if (byCredential && typeof byCredential === "object" && rawId) {
      const named = byCredential[b64url(rawId)];
      if (named?.first) return named.first;
    }
    if (prf?.eval?.first) return prf.eval.first;
    // This credential has no salt. Another entry in evalByCredential belongs
    // to a different passkey; borrowing it would unwrap the wrong vault.
    // Null makes prfOutput return a random PRF.
    return null;
  }

  // PRF is per credential. SHA-256(salt) alone would unwrap a different
  // passkey that was given the same salt.
  async function prfOutput(salt, rawId) {
    if (!salt) return crypto.getRandomValues(new Uint8Array(32)).buffer;
    const saltBytes = viewOf(salt);
    const idBytes = viewOf(rawId);
    const mixed = new Uint8Array(saltBytes.byteLength + idBytes.byteLength);
    mixed.set(saltBytes, 0);
    mixed.set(idBytes, saltBytes.byteLength);
    return crypto.subtle.digest("SHA-256", mixed);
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
    const prfOut = await prfOutput(salt, rawId);
    const credential = makeCredential(
      rawId,
      { prf: { enabled: true, results: { first: prfOut } } },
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
    const prfOut = await prfOutput(salt, rawId);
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
