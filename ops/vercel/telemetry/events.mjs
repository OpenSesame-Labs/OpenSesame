import { createHmac } from "node:crypto";
import { validTimelineEvent } from "@opensesame/pages/server/json-boundary.mjs";
import { command, configured, seal } from "./storage.mjs";
import { rpc } from "./supabase.mjs";

const site = "https://opensesame-labs.github.io";
// Expiry is fixed at first receipt. A duplicate cannot refresh the clock.
const insert = `
local n=redis.call('INCR', KEYS[3])
if n==1 then redis.call('EXPIRE', KEYS[3], 60) end
if n>180 then return 429 end
local now=tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-1800000)
if redis.call('EXISTS',KEYS[2])==0 then
 if redis.call('ZCARD',KEYS[1])>=200 then return 429 end
 local sessions=redis.call('INCR',KEYS[4])
 if sessions==1 then redis.call('EXPIRE',KEYS[4],1800) end
 if sessions>10 then return 429 end
 redis.call('ZADD',KEYS[1],now,KEYS[2])
end
if redis.call('HSETNX',KEYS[2],ARGV[2],ARGV[3])==0 then return 409 end
if redis.call('TTL',KEYS[2])<0 then redis.call('EXPIRE',KEYS[2],1800) end
redis.call('EXPIRE',KEYS[1],1800)
return 204`;

export default async function events(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const end = (code) => {
    res.statusCode = code;
    res.end();
  };
  if (req.headers.origin !== site) return end(403);
  res.setHeader("Access-Control-Allow-Origin", site);
  res.setHeader("Access-Control-Allow-Methods", "POST");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return end(204);
  if (req.method !== "POST") return end(405);
  if (req.headers["content-type"] !== "application/json") return end(415);
  const size = Number(req.headers["content-length"]);
  if (!Number.isInteger(size) || size < 1 || size > 512) return end(413);
  const parsed = parseEvent(req);
  if (!parsed) return end(400);
  const { store, event } = parsed;
  if (!configured(store)) return end(503);
  try {
    const now = Date.now();
    const ip =
      req.headers["x-vercel-forwarded-for"] ?? req.headers["x-real-ip"] ?? "";
    const bucket = (duration) =>
      createHmac("sha256", Buffer.from(process.env.EVENT_KEY, "hex"))
        .update(`${Math.floor(now / duration)}|${ip}`)
        .digest("hex");
    const code =
      store === "supabase"
        ? await rpc("write", {
            sid: event.session,
            seq_no: event.sequence,
            payload: seal(event),
            rate: bucket(60000),
            quota: bucket(1800000),
          })
        : await command(
            "EVAL",
            insert,
            4,
            "timelines",
            event.session,
            `rate:${bucket(60000)}`,
            `sessions:${bucket(1800000)}`,
            now,
            event.sequence,
            seal(event),
          );
    return end([204, 409, 429].includes(code) ? code : 503);
  } catch {
    return end(503);
  }
}

function parseEvent(req) {
  let event;
  let store = "upstash";
  try {
    event = req.body;
    if (event && Object.hasOwn(event, "store")) {
      if (
        !["supabase", "upstash"].includes(event.store) ||
        Object.keys(event).length !== 2
      )
        return null;
      store = event.store;
      event = event.event;
    }
    if (!validTimelineEvent(event)) return null;
  } catch {
    return null;
  }
  return { store, event };
}
