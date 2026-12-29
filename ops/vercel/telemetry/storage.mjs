import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { supabaseReady } from "./supabase.mjs";

export function configured(store = "upstash") {
  if (store === "supabase") return supabaseReady();
  if (store !== "upstash") return false;
  const { STORE_URL, STORE_TOKEN, EVENT_KEY } = process.env;
  return Boolean(
    STORE_URL?.startsWith("https://") &&
      STORE_TOKEN &&
      /^[0-9a-fA-F]{64}$/.test(EVENT_KEY ?? ""),
  );
}

export async function command(...args) {
  if (!configured()) throw Error("Storage is unavailable");
  const r = await fetch(process.env.STORE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.STORE_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(4000),
    redirect: "error",
  });
  if (!r.ok) throw Error("Storage request failed");
  const data = await r.json();
  if (data.error) throw Error("Storage command failed");
  return data.result;
}

// One encrypted value per event. Only the random timeline key and bounded
// sequence index are needed for deduplication, expiry and lookup.
export function seal(event) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.EVENT_KEY, "hex"),
    iv,
  );
  cipher.setAAD(Buffer.from(event.session));
  const body = Buffer.concat([
    cipher.update(JSON.stringify(event)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function open(id, value) {
  const raw = Buffer.from(value, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.EVENT_KEY, "hex"),
    raw.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString(),
  );
}
