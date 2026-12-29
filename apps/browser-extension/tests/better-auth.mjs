// Disposable Node 24 relying party. Better Auth owns the database, session,
// email link, password policy and confirmation. Only application URLs are fixed.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import nodemailer from "nodemailer";

const lines = createInterface({ input: process.stdin });
const input = lines[Symbol.asyncIterator]();
const password = (await input.next()).value;
const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const event = (value) => emit({ event: value });
const email = "person@example.test";
const smtp = nodemailer.createTransport({
  host: "127.0.0.1",
  port: Number(process.argv[2]),
  secure: false,
  ignoreTLS: true,
});
const database = new DatabaseSync(":memory:");
const server = createServer((req, res) =>
  respond(req, res).catch(() => {
    res.writeHead(500).end();
  }),
);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const config = {
  baseURL: origin,
  secret: randomBytes(32).toString("hex"),
  database,
  logger: { disabled: true },
  emailAndPassword: {
    enabled: true,
    async sendResetPassword({ user, url }) {
      await smtp.sendMail({
        from: "support@example.test",
        to: user.email,
        subject: "Reset password",
        text: `Reset your password\n${url}`,
      });
    },
  },
};
await (await getMigrations(config)).runMigrations();
const auth = betterAuth(config);
const owner = await auth.api.signUpEmail({
  body: { email, password, name: "Example" },
});
const hash = () =>
  database
    .prepare("select password from account where userId=?")
    .get(owner.user.id).password;
const original = hash();
const tickets = new Map();
async function renew({ req, res, post, fields, html }) {
  const key = /request=([0-9a-f]+)/.exec(req.headers.cookie ?? "")?.[1];
  const token = tickets.get(key);
  if (!token) return html("Invalid link");
  if (!post)
    return html(
      "<form method=post><label>New password<input required type=password autocomplete=new-password name=pw></label><label>Confirm new password<input required type=password autocomplete=new-password name=again></label><button>Update password</button></form>",
    );
  event("submissions");
  if (fields.get("pw") !== fields.get("again")) return res.writeHead(400).end();
  await auth.api.resetPassword({
    body: { token, newPassword: fields.get("pw") },
  });
  tickets.delete(key);
  if (hash() !== original) event("changed");
  return html("Updated");
}

async function access({ res, post, fields, html, redirect }) {
  if (!post) {
    event("loginViews");
    return html(
      "<form method=post><label>Email<input type=email autocomplete=username name=address required></label><label>Password<input type=password name=pw autocomplete=current-password required></label><button>Log in</button></form>",
    );
  }
  event("attempts");
  const reply = await auth.api.signInEmail({
    body: { email: fields.get("address"), password: fields.get("pw") },
    asResponse: true,
  });
  if (!reply.ok || hash() === original) return res.writeHead(403).end();
  res.setHeader("Set-Cookie", reply.headers.getSetCookie());
  event("logins");
  return redirect("/profile");
}

async function respond(req, res) {
  const url = new URL(req.url, origin);
  if (url.pathname.startsWith("/api/auth/"))
    return toNodeHandler(auth)(req, res);
  const html = (body) =>
    res
      .writeHead(200, {
        "content-type": "text/html",
        "cache-control": "no-store",
      })
      .end(body);
  const redirect = (location) => res.writeHead(303, { location }).end();
  const post = req.method === "POST";
  if (post && req.headers.origin !== origin) return res.writeHead(403).end();
  let body = "";
  for await (const part of req) body += part;
  const fields = new URLSearchParams(body);
  switch (url.pathname) {
    case "/lost":
      if (!post)
        return html(
          "<form method=post><label>Account email<input required type=email name=address></label><button>Send reset link</button></form>",
        );
      event("requests");
      await auth.api.requestPasswordReset({
        body: { email: fields.get("address"), redirectTo: `${origin}/confirm` },
      });
      return html("Check your inbox");
    case "/confirm": {
      const token = url.searchParams.get("token");
      if (!token) return html("Invalid link");
      const key = randomBytes(32).toString("hex");
      tickets.set(key, token);
      res.setHeader(
        "Set-Cookie",
        `request=${key}; Path=/; HttpOnly; SameSite=Lax`,
      );
      event("redemptions");
      return redirect("/renew");
    }
    case "/renew":
      return renew({ req, res, post, fields, html });
    case "/access":
      return access({ res, post, fields, html, redirect });
    case "/profile": {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (session?.user.id !== owner.user.id) return res.writeHead(403).end();
      event("accountViews");
      return html(`<article>${email}</article><button>Log out</button>`);
    }
    default:
      return res.writeHead(404).end();
  }
}
emit({
  origin,
  inbox: process.argv[3],
  site: "better-auth",
  forgot: `${origin}/lost`,
  standard: {
    login: `${origin}/access`,
    change: `${origin}/renew`,
    account: `${origin}/profile`,
  },
});
await input.next();
server.close();
database.close();
