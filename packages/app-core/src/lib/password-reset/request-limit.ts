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
    const header = reply.headers?.get("retry-after")?.trim();
    if (reply.status === 429 || reply.status === 503 || (!reply.ok && header)) {
      const now = Date.now();
      const deadline =
        header && /^\d+$/.test(header)
          ? now + Number(header) * 1000
          : Date.parse(header ?? "");
      until = Math.max(
        until,
        now + delay,
        Number.isFinite(deadline) ? deadline : 0,
      );
      delay = Math.min(delay * 2, 300_000);
      throw new Error("The service asked us to wait. Try again later.");
    }
    if (reply.ok && completesOperation && Date.now() >= until) delay = 30_000;
    return reply;
  };
}
