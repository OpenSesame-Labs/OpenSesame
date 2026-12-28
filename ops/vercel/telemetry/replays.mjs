import {
  timelineLifetime,
  validTimelineEvent,
} from "../../../apps/pages/server/json-boundary.mjs";
import { command, configured, open } from "./storage.mjs";

// Deploy only to the separate Vercel Authentication project (protection: all).
export default async function replays(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const reply = (status, value) => res.status(status).json(value);
  if (!configured()) return reply(503, { error: "Storage is not configured." });
  try {
    if (req.method === "GET") {
      const rows = (
        await command(
          "ZREVRANGEBYSCORE",
          "timelines",
          "+inf",
          `(${Date.now() - timelineLifetime}`,
          "WITHSCORES",
          "LIMIT",
          0,
          200,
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
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
      return reply(400, []);
    const values = await command("HVALS", id);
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
