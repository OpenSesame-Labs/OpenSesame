import {
  isString,
  timelineLifetime,
  validTimelineEvent,
} from "@opensesame/pages/server/json-boundary.mjs";
import { command, configured, open } from "./storage.mjs";
import { rpc } from "./supabase.mjs";

function windowFor({ minutes = "30", limit = "200" } = {}) {
  if (
    !["5", "15", "30"].includes(minutes) ||
    !["25", "100", "200"].includes(limit)
  )
    return null;
  return {
    minutes: Number(minutes),
    cutoff: Date.now() - Math.min(timelineLifetime, Number(minutes) * 60000),
    limit: Number(limit),
  };
}

// Deploy only to the separate Vercel Authentication project (protection: all).
export default async function replays(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const reply = (status, value) => res.status(status).json(value);
  if (req.method === "GET" && req.query?.providers === "1")
    return reply(200, ["supabase", "upstash"].filter(configured));
  const store = storeFor(req.query);
  if (!["supabase", "upstash"].includes(store)) return reply(400, []);
  if (!configured(store)) {
    res.setHeader("X-Relay-Storage", "unconfigured");
    return reply(503, { error: "Storage is not configured." });
  }
  try {
    if (req.method === "GET") {
      const selection = windowFor(req.query);
      if (!selection) return reply(400, []);
      const { cutoff, limit } = selection;
      if (store === "supabase")
        return reply(
          200,
          await rpc("list", {
            window_minutes: selection.minutes,
            max_rows: limit,
          }),
        );
      const rows = (
        await command(
          "ZREVRANGEBYSCORE",
          "timelines",
          "+inf",
          `(${cutoff}`,
          "WITHSCORES",
          "LIMIT",
          0,
          limit,
        )
      ).flat();
      const result = [];
      for (let i = 0; i < rows.length; i += 2)
        result.push({ id: rows[i], start: Number(rows[i + 1]) });
      return reply(200, result);
    }
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/json"
    )
      return reply(405, []);
    const id = req.body?.id;
    if (!isString(id) || !/^[a-f0-9-]{36}$/.test(id)) return reply(400, []);
    const values =
      store === "supabase"
        ? await rpc("read", { sid: id })
        : await command("HVALS", id);
    const events = values
      .map((v) => open(id, v))
      .filter((e) => validTimelineEvent(e) && e.session === id);
    return reply(
      200,
      events.sort((a, b) => a.elapsed - b.elapsed || a.sequence - b.sequence),
    );
  } catch {
    return reply(503, { error: "Replay unavailable." });
  }
}

function storeFor({ store = "upstash" } = {}) {
  return store;
}
