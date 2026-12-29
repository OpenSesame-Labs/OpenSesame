export function supabaseReady() {
  const { RELAY_SUPABASE_URL, RELAY_PUBLISHABLE_KEY, RELAY_TOKEN, EVENT_KEY } =
    process.env;
  return Boolean(
    /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(RELAY_SUPABASE_URL ?? "") &&
      RELAY_PUBLISHABLE_KEY?.startsWith("sb_publishable_") &&
      /^[a-f0-9]{64}$/.test(RELAY_TOKEN ?? "") &&
      /^[a-f0-9]{64}$/.test(EVENT_KEY ?? ""),
  );
}

export async function rpc(operation, params) {
  if (!supabaseReady()) throw Error("Storage unavailable");
  const res = await fetch(
    `${process.env.RELAY_SUPABASE_URL}/rest/v1/rpc/relay_${operation}`,
    {
      method: "POST",
      headers: {
        apikey: process.env.RELAY_PUBLISHABLE_KEY,
        "x-relay-token": process.env.RELAY_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    },
  );
  if (!res.ok) throw Error("Storage request failed");
  return res.json();
}
