import { publicKeyCredentialApi } from "../ports.js";
/** How much WebAuthn this browser can actually finish. */

export type WebAuthnSupport = "ok" | "partial" | "missing";

async function detectWebAuthnDefault(
  cred: Pick<
    typeof PublicKeyCredential,
    "isUserVerifyingPlatformAuthenticatorAvailable"
  > | null = publicKeyCredentialApi() ?? null,
): Promise<WebAuthnSupport> {
  if (!cred) return "missing";
  try {
    const platform =
      await cred.isUserVerifyingPlatformAuthenticatorAvailable?.();
    return platform ? "ok" : "partial";
  } catch {
    return "partial";
  }
}

const WEBAUTHN_FALLBACK_DEFAULT =
  "This browser can’t complete the passkey prompt. Try a sign-in code, email or approval on your phone.";

export const webauthnSeams = {
  detectWebAuthn: detectWebAuthnDefault,
  WEBAUTHN_FALLBACK: WEBAUTHN_FALLBACK_DEFAULT,
};

export async function detectWebAuthn(
  cred?: Parameters<typeof detectWebAuthnDefault>[0],
): Promise<WebAuthnSupport> {
  return cred === undefined
    ? webauthnSeams.detectWebAuthn()
    : webauthnSeams.detectWebAuthn(cred);
}

export const WEBAUTHN_FALLBACK = WEBAUTHN_FALLBACK_DEFAULT;
