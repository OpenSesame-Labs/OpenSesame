// Test-only model of one synced vault passkey. Chromium's virtual CTAP device
// is scoped to a tab and cannot sync PRF state between disposable contexts.
// Only the vault's single-credential PRF requests are modeled. IAM and SIOP
// signing ceremonies still go through the browser's native virtual device.
import { createHmac, randomBytes } from "node:crypto";

export function syncedPasskey() {
  const id = Array.from(randomBytes(32));
  const material = Array.from(randomBytes(32));
  const install = (context, origin) =>
    context.addInitScript(
      async ({ id, material, origin }) => {
        if (location.origin !== origin || window.top !== window) return;
        const key = crypto.subtle.importKey(
          "raw",
          new Uint8Array(material),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const isHeld = (credential) => {
          const bytes = new Uint8Array(credential.id);
          return (
            bytes.length === id.length && bytes.every((v, i) => v === id[i])
          );
        };
        // Which requests are the vault's own, and what each one asks for.
        const readers = {
          create: ({ user, rp, authenticatorSelection }) => ({
            ours: user.name === "vault-unlock",
            rp: rp.id,
            verification: authenticatorSelection.userVerification,
          }),
          get: ({ allowCredentials, rpId, userVerification }) => ({
            ours: allowCredentials?.some(isHeld),
            rp: rpId,
            verification: userVerification,
          }),
        };
        for (const [method, read] of Object.entries(readers)) {
          const original = navigator.credentials[method].bind(
            navigator.credentials,
          );
          navigator.credentials[method] = async (request) => {
            const options = request?.publicKey;
            const salt = options?.extensions?.prf?.eval?.first;
            if (!salt) return original(request);
            request.signal?.throwIfAborted();
            const { ours, rp, verification } = read(options);
            if (!ours) return original(request);
            if (rp !== location.hostname || verification !== "required")
              throw new DOMException(
                "No matching synced passkey",
                "NotAllowedError",
              );
            const type = `webauthn.${method}`;
            const clientDataJSON = new TextEncoder().encode(
              JSON.stringify({ type, origin }),
            ).buffer;
            const first = await crypto.subtle.sign("HMAC", await key, salt);
            return Object.create(PublicKeyCredential.prototype, {
              rawId: { value: new Uint8Array(id).buffer },
              response: { value: { clientDataJSON } },
              getClientExtensionResults: {
                value: () => ({ prf: { enabled: true, results: { first } } }),
              },
            });
          };
        }
      },
      { id, material, origin },
    );
  /** This passkey's own answer for a sealed file, for a check outside the page. */
  const prf = async (record) => {
    const salt = Buffer.from(record.prfSaltB64, "base64");
    const hmac = createHmac("sha256", Buffer.from(material)).update(salt);
    return new Uint8Array(hmac.digest()).buffer;
  };
  return Object.assign(install, { prf });
}

/** The person dismisses the browser's next passkey sheet. */
export async function dismissNextPasskey(page) {
  await page.evaluate(() => {
    const { get } = navigator.credentials;
    navigator.credentials.get = async () => {
      navigator.credentials.get = get;
      throw new DOMException("Dismissed", "NotAllowedError");
    };
  });
}
