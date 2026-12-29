import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

type Service = {
  origin: string;
  inbox: string;
  forgot: string;
  site: string;
  standard: { login: string; change: string; account: string };
};

export async function localAuth(id: number, mark?: (event: string) => void) {
  const flask = id >= 212 && id < 220;
  const webmail =
    id >= 228
      ? id % 2 === 1
      : id >= 220
        ? id >= 224
        : flask
          ? id >= 216
          : id >= 206;
  const lab = [
    "delight",
    "laravel",
    "symfonycasts",
    "djoser",
    "rest-registration",
    "rodauth",
    "pocketbase",
  ][Math.floor((id - 234) / 2)];
  const child = spawn(
    process.env.AUTH_PYTHON ?? "python3",
    lab
      ? ["tests/provider_lab.py", lab]
      : id === 228 || id === 229
        ? ["tests/asgi_service.py"]
        : flask
          ? ["tests/flask_service.py", String(id - 212)]
          : ["tests/auth_service.py", String(id - 200)],
    {
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
        ...(lab
          ? {
              AUTH_PHP: process.env.AUTH_PHP,
              AUTH_POCKETBASE: process.env.AUTH_POCKETBASE,
              AUTH_RUBY: process.env.AUTH_RUBY,
              GEM_HOME: process.env.GEM_HOME,
              GEM_PATH: process.env.GEM_PATH,
              RUBYLIB: process.env.RUBYLIB,
              PYTHONPATH: process.env.AUTH_TEST_PACKAGES,
              AUTH_VENDOR: process.env.AUTH_VENDOR,
              PHPRC: process.env.PHPRC,
              LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
            }
          : undefined),
        MAILPIT: process.env.MAILPIT,
        AUTH_COMMIT_DELAY_MS: process.env.AUTH_COMMIT_DELAY_MS,
        NO_PROXY: "127.0.0.1",
      },
    },
  );
  const initial = crypto.randomUUID();
  child.stdin.write(`${initial}\n`);
  const lines = createInterface({ input: child.stdout });
  const [first] = await Promise.race([
    once(lines, "line"),
    once(child, "exit").then(() => {
      throw Error("Local auth failed to start");
    }),
  ]);
  const { origin, inbox, forgot, standard, site }: Service = JSON.parse(first);
  const counts = {
    requests: 0,
    submissions: 0,
    loginViews: 0,
    attempts: 0,
    logins: 0,
    automaticSessions: 0,
    accountViews: 0,
    redemptions: 0,
    emails: 0,
  };
  const stopped = new AbortController();
  child.once("exit", () => stopped.abort());
  const delivery = new EventTarget();
  let delivered = false;
  let changed = false;
  lines.on("line", (line) => {
    const { event } = JSON.parse(line);
    if (event === "delivered") {
      delivered = true;
      delivery.dispatchEvent(new Event("message"));
    }
    if (event === "changed") changed = true;
    else if (Object.hasOwn(counts, event))
      // SAFETY: Object.hasOwn checked the incoming fixture event against the exact keys of counts.
      counts[event as keyof typeof counts]++;
    mark?.(event);
  });
  // Test-only vault app endpoint. A disposable inbox stands in for the
  // connected provider and this test user confirms the single fresh email.
  async function confirm() {
    mark?.("appOpened");
    const signal = AbortSignal.any([
      stopped.signal,
      AbortSignal.timeout(10000),
    ]);
    if (!delivered) await once(delivery, "message", { signal });
    const messages = (
      await (await fetch(`${inbox}/api/v1/messages`, { signal })).json()
    ).messages;
    const [m] = messages;
    if (
      messages.length !== 1 ||
      m.Read ||
      m.To.length !== 1 ||
      m.To[0].Address !== "person@example.test"
    )
      throw Error("Unexpected delivery");
    const key = encodeURIComponent(m.ID);
    const body = webmail
      ? await (await fetch(`${inbox}/view/${key}.txt`, { signal })).text()
      : (
          await (
            await fetch(`${inbox}/api/v1/message/${key}`, { signal })
          ).json()
        ).Text;
    const links = (body.match(/https?:\/\/[^\s<>"]+/g) ?? []).filter(
      (v: string) => new URL(v).origin === origin,
    );
    if (links.length !== 1) throw Error("Expected one link");
    mark?.("inboxRead");
    // SAFETY: The URL regex produces strings and exactly one same-origin match remains.
    return links[0] as string;
  }
  // Observe only after the extension finishes. Never provide mail or a link
  // to the extension. Verify the independently recorded read and invalidation.
  async function audit() {
    const messages = (await (await fetch(`${inbox}/api/v1/messages`)).json())
      .messages;
    const opened = messages.filter((m: { Read: boolean }) => m.Read);
    if (opened.length !== 1 || !changed) return false;
    const [message] = opened;
    if (
      message.To.length !== 1 ||
      message.To[0].Address !== "person@example.test"
    )
      return false;
    counts.emails++;
    const detail = await (
      await fetch(`${inbox}/api/v1/message/${encodeURIComponent(message.ID)}`)
    ).json();
    const links = (detail.Text.match(/https?:\/\/[^\s<>"]+/g) ?? []).filter(
      (url: string) => new URL(url).origin === origin,
    );
    if (links.length !== 1) return false;
    const link = links[0];
    const reply = await fetch(link, { redirect: "manual" });
    const html = await reply.text();
    return invalidated(reply, html);
  }
  function invalidated(reply: Response, html: string) {
    if (site === "better-auth") {
      const callback = new URL(reply.headers.get("location") ?? "/", origin);
      return (
        reply.status === 302 &&
        callback.origin === origin &&
        callback.searchParams.get("error") === "INVALID_TOKEN"
      );
    }
    if (flask) {
      const location = reply.headers.get("location");
      return (
        reply.status === 302 &&
        !!location &&
        new URL(location, origin).href === forgot
      );
    }
    return (
      reply.status === 200 &&
      /invalid link|bad token/i.test(html) &&
      !/type=["']password/i.test(html)
    );
  }
  return {
    origin,
    standard,
    initial,
    needCurrent: false,
    needConfirm: true,
    recover: { forgot, confirm, audit },
    metrics: () => ({
      ...counts,
      changed,
      site,
      mail: webmail ? "text" : "api",
    }),
    close: async () => {
      stopped.abort();
      if (child.exitCode !== null || child.signalCode) return;
      const exited = once(child, "exit");
      child.stdin.end();
      await exited;
    },
  };
}
