/**
 * View-model logic for `VaultKeyProtectionCeremonies` (ADR 0133 §8): the pure part of that
 * screen — no React, no DOM — so any shell can drive the same behaviour.
 */
import type { VaultHeader } from "@opensesame/vault-core";
import { setStatusNotice } from "../../lib/notices.js";
import { ProtectionError } from "../../lib/vault/protection/errors.js";
import { selectProtectionView } from "../../lib/vault/protection/protection-view.js";
import {
  type SecondStepId,
  listSecondSteps,
} from "../../lib/vault/unlock-methods.js";

const SECOND_STEP_LABEL = {
  totp: "Authenticator app",
  email: "Email code",
  sms: "Text message",
} satisfies Record<SecondStepId, string>;

/** The store requires the legacy password wrap to be removed before passkey rotation. */
export function rotationKeeps(
  header: VaultHeader | null,
  passkeyOk: boolean,
): "passkey" | null {
  return passkeyOk && !(header?.wrap && header.kdf) ? "passkey" : null;
}

/**
 * Rotation replaces the passkey. Name every other method and second step
 * that will be lost with the old vault key.
 */
export function rotationLosses(
  header: VaultHeader | null,
  keeps: "passkey" = "passkey",
): string[] {
  const keptKind = { passkey: "webauthn-prf" } as const;
  const lost = new Set<string>();
  for (const row of selectProtectionView({ header }).methods) {
    if (row.kind !== keptKind[keeps]) lost.add(row.mechanismLabel);
  }
  for (const step of listSecondSteps(header)) {
    lost.add(SECOND_STEP_LABEL[step]);
  }
  if (header?.unlocks?.recovery) lost.add("Recovery codes");
  return [...lost];
}

export function status(
  tone: "info" | "warn" | "err",
  title: string,
  body: string,
): void {
  setStatusNotice({ id: "vault-key-protection", tone, title, body });
}

/** What failed, for the person who typed or tapped a key. */
export function protectionFailure(caught: Error): string {
  return caught instanceof ProtectionError &&
    caught.code === "capsule_auth_failed"
    ? "That key does not open this vault. Check it and try again."
    : caught.message;
}

export async function runCaught(
  work: () => Promise<void>,
  fallback: string,
): Promise<void> {
  try {
    await work();
  } catch (caught) {
    if (caught instanceof ProtectionError || caught instanceof Error) {
      status("err", "Keys to this vault", protectionFailure(caught));
      return;
    }
    status("err", "Keys to this vault", fallback);
  }
}
