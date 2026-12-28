import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { type Page, expect } from "@playwright/test";

type Service = {
  origin: string;
  inbox: string;
  forgot: string;
  site: string;
  standard: { login: string; change: string; account: string };
};

export async function localAuth(id: number, mark?: (event: string) => void) {
  const flask = id >= 212 && id < 220;
  const webmail = id >= 220 ? id >= 224 : flask ? id >= 216 : id >= 206;
  const child = spawn(
    process.env.AUTH_PYTHON ?? "python3",
    flask
      ? ["tests/flask_service.py", String(id - 212)]
      : ["tests/auth_service.py", String(id - 200)],
    {
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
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
  let changed = false;
  lines.on("line", (line) => {
    const { event } = JSON.parse(line);
    if (event === "changed") changed = true;
    else if (Object.hasOwn(counts, event))
      // SAFETY: Object.hasOwn checked the incoming fixture event against the exact keys of counts.
      counts[event as keyof typeof counts]++;
    mark?.(event);
  });
  async function recover(page: Page, email: string) {
    await page.goto(forgot);
    await page.getByRole("textbox").fill(email);
    await page.getByRole("button").click();
    const messages = async () =>
      (await (await fetch(`${inbox}/api/v1/messages`)).json()).messages;
    await expect.poll(async () => (await messages()).length).toBe(1);
    const [message] = await messages();
    expect(message.To.map((to: { Address: string }) => to.Address)).toEqual([
      email,
    ]);
    counts.emails++;
    mark?.("smtpDelivery");
    const localLinks = (body: string) =>
      (body.match(/https?:\/\/[^\s<>"]+/g) ?? []).filter(
        (link) => new URL(link).origin === origin,
      );
    let links: string[] = [];
    if (webmail) {
      await page.goto(inbox);
      await page
        .getByText(message.Subject, { exact: true })
        .first()
        .click({ timeout: 5000 });
      // Mailpit displays multipart mail as HTML in a separate frame.
      // Collect both visible link destinations and plain text URLs.
      await expect
        .poll(async () => {
          const texts = await Promise.all(
            page.frames().map((frame) =>
              frame
                .evaluate(() =>
                  [
                    document.body?.innerText ?? "",
                    ...Array.from(document.links)
                      .filter((link) => link.getClientRects().length > 0)
                      .map((link) => link.href),
                  ].join("\n"),
                )
                .catch(() => ""),
            ),
          );
          links = [...new Set(localLinks(texts.join("\n")))];
          return links.length;
        })
        .toBe(1);
      mark?.("inboxRead");
    } else {
      const response = await fetch(
        `${inbox}/api/v1/message/${encodeURIComponent(message.ID)}`,
      );
      links = localLinks((await response.json()).Text);
    }
    if (links?.length !== 1 || !links[0])
      throw Error("Expected one local reset URL in SMTP message");
    const link = links[0];
    await page.goto(link).catch(() => {
      throw Error("Reset link failed to open");
    });
    if (page.url() !== standard.change)
      throw Error("Service did not redeem reset link");
    counts.redemptions++;
    mark?.("redemption");
    return async () => {
      // A fresh client without cookies must see the invalid-link page, never
      // a redirect to an authorized form. Do not log or persist the URL.
      const reply = await fetch(link, { redirect: "manual" });
      const html = await reply.text();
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
    };
  }
  return {
    origin,
    standard,
    initial,
    needCurrent: false,
    needConfirm: true,
    recover,
    metrics: () => ({
      ...counts,
      changed,
      site,
      mail: webmail ? "web" : "api",
    }),
    close: async () => {
      if (child.exitCode !== null || child.signalCode) return;
      const exited = once(child, "exit");
      child.stdin.end();
      await exited;
    },
  };
}
