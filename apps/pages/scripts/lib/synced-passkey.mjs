// Test-only model of a synced vault authenticator. Chromium's virtual CTAP device
// is scoped to a tab and cannot sync PRF state between disposable contexts.
// Only the vault's single-credential PRF requests are modeled. IAM and SIOP
// signing ceremonies still go through the browser's native virtual device.
import { randomBytes } from "node:crypto";

export function syncedPasskey() {
  const prefix = Array.from(randomBytes(16));
  const material = Array.from(randomBytes(32));
  return (context, origin) =>
    context.addInitScript(
      async ({ prefix, material, origin }) => {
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
          return bytes.length === 32 && prefix.every((v, i) => bytes[i] === v);
        };
        // Which requests are the vault's own, and what each one asks for.
        const readers = {
          create: ({ user, rp, authenticatorSelection }) => ({
            id:
              user.name === "vault-unlock"
                ? new Uint8Array([
                    ...prefix,
                    ...crypto.getRandomValues(new Uint8Array(16)),
                  ])
                : undefined,
            rp: rp.id,
            verification: authenticatorSelection.userVerification,
          }),
          get: ({ allowCredentials, rpId, userVerification }) => ({
            id: allowCredentials?.find(isHeld)?.id,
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
            const { id: raw, rp, verification } = read(options);
            if (!raw) return original(request);
            const id = new Uint8Array(raw);
            if (rp !== location.hostname || verification !== "required")
              throw new DOMException(
                "No matching synced passkey",
                "NotAllowedError",
              );
            const type = `webauthn.${method}`;
            const clientDataJSON = new TextEncoder().encode(
              JSON.stringify({ type, origin }),
            ).buffer;
            const first = await crypto.subtle.sign(
              "HMAC",
              await key,
              new Uint8Array([...id, ...new Uint8Array(salt)]),
            );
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
      { prefix, material, origin },
    );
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
