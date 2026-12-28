/** When the server allows another request, or null when it did not ask to wait. */
function askedToWaitUntil(reply: Response, now: number): number | null {
  const header = reply.headers?.get("retry-after")?.trim();
  const overloaded = reply.status === 429 || reply.status === 503;
  if (!overloaded && (reply.ok || !header)) return null;
  if (header && /^\d+$/.test(header)) return now + Number(header) * 1000;
  return Date.parse(header ?? "") || 0;
}

/** Keep server deadlines across retries and remounts, without retaining URLs or credentials. */
export function requestLimit() {
  let until = 0;
  let delay = 30_000;
  return async (
    send: () => Promise<Response>,
    completesOperation = true,
  ): Promise<Response> => {
    if (Date.now() < until) throw new Error("Please wait before trying again.");
    const reply = await send();
    const now = Date.now();
    const deadline = askedToWaitUntil(reply, now);
    if (deadline !== null) {
      until = Math.max(until, now + delay, deadline);
      delay = Math.min(delay * 2, 300_000);
      throw new Error("The service asked us to wait. Try again later.");
    }
    if (reply.ok && completesOperation && now >= until) delay = 30_000;
    return reply;
  };
}
