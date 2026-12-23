/** Shared last-mile guard for text crossing into model-visible tool output. */

import { REDACTED, scrubText } from "@opensesame/log-scrub";

export { REDACTED };

const transientSecrets = new Map<string, number>();

function pruneSecrets(now: number): void {
  for (const [value, expiry] of transientSecrets) {
    if (expiry <= now) transientSecrets.delete(value);
  }
}

/** Register known short-lived authority for last-mile scrubbing; no readback API. */
export function registerAgentSecret(value: string, expiresAt: number): void {
  const now = Date.now();
  pruneSecrets(now);
  if (
    value.length < 8 ||
    value.length > 4096 ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + 300_000 ||
    (transientSecrets.size >= 64 && !transientSecrets.has(value))
  ) {
    throw new Error("agent secret redaction budget exceeded");
  }
  transientSecrets.set(value, expiresAt);
}

const SECRET_MARKERS = [
  "secret://",
  "bearer operator:",
  "agent-capability:",
  "launch_handle",
  "launchhandle",
  "client_secret",
  "clientsecret",
  "refresh_token",
  "refreshtoken",
  "access_token",
  "accesstoken",
  "private_key",
  "privatekey",
  '"authorization"',
  '"cookie"',
  "-----begin",
  "ghp_",
] as const;

/**
 * A credential a substring cannot name. A model key is `osk_` and exactly 43
 * base64url characters (ADR 0192); `osk_` alone sits inside `kiosk_mode`, so it
 * is matched by its shape, on the text as written (the body is case-sensitive).
 * The same pattern as the `model-key` rule in `spec/log-scrub/log-scrub.json`.
 */
export const SECRET_PATTERN = /osk_[A-Za-z0-9_-]{43}/;

function localSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  pruneSecrets(Date.now());
  const configured = [
    env.OPENSESAME_OPERATOR_TOKEN,
    env.OPENSESAME_ACCESS_TOKEN,
    env.OPENSESAME_IDENTITY_TOKEN,
    env.OPENSESAME_CLAIM_PEPPER,
    env.OPENSESAME_AGENT_LAUNCH_HANDLE,
  ].map((value) => value?.trim() ?? "");
  const bare = configured.flatMap((value) =>
    value.startsWith("opaque-session:") ? [value.slice(15)] : [],
  );
  return [...configured, ...bare, ...transientSecrets.keys()]
    .filter((value) => value.length >= 8)
    .sort((a, b) => b.length - a.length);
}

export function scrubLocalSecrets(
  text: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  let out = text;
  for (const secret of localSecrets(env)) {
    out = out.split(secret).join(REDACTED);
  }
  return out;
}

export function looksLikeCredential(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    SECRET_MARKERS.some((marker) => lower.includes(marker)) ||
    SECRET_PATTERN.test(text)
  );
}

export class AgentPayloadRefused extends Error {
  constructor() {
    super("secret_in_agent_payload");
  }
}

export function forAgent(
  text: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  // Registered secrets by value, then the refusal contract for credential
  // markers (loud, never quietly scrubbed), then anything else shaped like a
  // secret (ADR 0157): a bearer, a JWT or a `#token=` URL has no registry entry.
  const scrubbed = scrubLocalSecrets(text, env);
  if (looksLikeCredential(scrubbed)) throw new AgentPayloadRefused();
  return scrubText(scrubbed);
}
