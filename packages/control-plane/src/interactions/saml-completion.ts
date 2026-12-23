import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  type JsonObject,
  type JsonValue,
  isJsonObject,
  isNumber,
  isString,
} from "@opensesame/os-domain";
import type { AppContext } from "../context.js";
import type { SamlAssertionResult } from "./saml.js";

export type SamlCompletion = {
  interactionUid: string;
  result: SamlAssertionResult;
};

/**
 * Completion codes: the SP-initiated hand-back from the ACS to the interaction.
 *
 * The code is a short-lived, AES-GCM-sealed envelope rather than an entry in a
 * process-local map. A response verified on one replica is therefore resumable
 * on another, and a restart between the ACS redirect and the GET it provokes
 * does not strand the browser. The sealed payload names the interaction and the
 * assertion this process just verified; it carries no standing authority of its
 * own, and single use is claimed in the durable SAML replay ledger so a copied
 * completion URL cannot be spent twice.
 */
const COMPLETION_CODE_TTL_MS = 2 * 60 * 1000;
const IV_BYTES = 12;
/** GCM also accepts shorter tags, which are easier to forge. Only this one is. */
const TAG_BYTES = 16;

function completionCodeKey(ctx: AppContext): Buffer {
  return createHash("sha256")
    .update("opensesame:saml-completion:v1\0")
    .update(ctx.config.claimPepper)
    .digest();
}

/** Test hook retained for suites that reset module state between cases. */
export function resetSamlCompletionCodes(): void {
  // Completion codes are stateless; single use lives in the durable replay
  // ledger, which the suite resets through its own SAML store.
}

export function issueCompletionCode(
  ctx: AppContext,
  completion: SamlCompletion,
  now: number,
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", completionCodeKey(ctx), iv, {
    authTagLength: TAG_BYTES,
  });
  const plaintext = Buffer.from(
    JSON.stringify({
      exp: now + COMPLETION_CODE_TTL_MS,
      interactionUid: completion.interactionUid,
      result: completion.result,
    }),
    "utf8",
  );
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function completionFromPayload(record: JsonObject): SamlCompletion | undefined {
  const interactionUid = record.interactionUid;
  const result = record.result;
  if (!isString(interactionUid) || !isJsonObject(result)) return undefined;
  const subject = result.subject;
  const nameIdFormat = result.nameIdFormat;
  const organizationId = result.organizationId;
  if (
    !isString(subject) ||
    !isString(nameIdFormat) ||
    !isString(organizationId)
  ) {
    return undefined;
  }
  const email = isString(result.email) ? result.email : undefined;
  const name = isString(result.name) ? result.name : undefined;
  return {
    interactionUid,
    result: {
      subject,
      nameIdFormat,
      organizationId,
      ...(email !== undefined ? { email } : undefined),
      ...(name !== undefined ? { name } : undefined),
    },
  };
}

/**
 * The bytes of a base64url part, or nothing when the text is not exactly how
 * those bytes are written. The replay ledger is keyed by the code's text, so a
 * second spelling of one code would otherwise be a second code.
 */
function canonicalBytes(part: string | undefined): Buffer | undefined {
  if (!part) return undefined;
  const bytes = Buffer.from(part, "base64url");
  return bytes.toString("base64url") === part ? bytes : undefined;
}

/** The three sealed parts, or nothing when the code is not as issued. */
function completionParts(code: string) {
  if (code.length > 8192) return undefined;
  const [version, ivRaw, tagRaw, sealedRaw, ...extra] = code.split(".");
  if (version !== "v1" || extra.length > 0) return undefined;
  const iv = canonicalBytes(ivRaw);
  const tag = canonicalBytes(tagRaw);
  const sealed = canonicalBytes(sealedRaw);
  if (iv?.length !== IV_BYTES || tag?.length !== TAG_BYTES || !sealed) {
    return undefined;
  }
  return { iv, tag, sealed };
}

function openCompletionCode(
  ctx: AppContext,
  code: string,
): JsonValue | undefined {
  const parts = completionParts(code);
  if (!parts) return undefined;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      completionCodeKey(ctx),
      parts.iv,
      { authTagLength: TAG_BYTES },
    );
    decipher.setAuthTag(parts.tag);
    return JSON.parse(
      Buffer.concat([decipher.update(parts.sealed), decipher.final()]).toString(
        "utf8",
      ),
    );
  } catch {
    return undefined;
  }
}

/** Single-use: the durable replay claim is what consumes the code. */
export async function takeSamlCompletion(
  ctx: AppContext,
  code: string | undefined,
  now: number,
): Promise<SamlCompletion | undefined> {
  if (!code) return undefined;
  const payload = openCompletionCode(ctx, code);
  if (!isJsonObject(payload)) return undefined;
  const exp = payload.exp;
  if (!isNumber(exp) || exp <= now || exp > now + COMPLETION_CODE_TTL_MS) {
    return undefined;
  }
  const completion = completionFromPayload(payload);
  if (!completion) return undefined;
  const replayKey = `otc:${createHash("sha256").update(code).digest("hex")}`;
  if (await ctx.stores.saml.replay.seen(replayKey, new Date(exp))) {
    return undefined;
  }
  return completion;
}
