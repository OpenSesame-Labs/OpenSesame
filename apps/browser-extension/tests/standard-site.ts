import { createServer } from "node:http";
import { architecture } from "./architecture";
import { heldOut } from "./held-out";
import { listen } from "./reset-site";
import { designFor } from "./standard-designs";

export async function standardSite(id: number, mark?: (event: string) => void) {
  const random = () => crypto.randomUUID();
  const initial = random();
  const ticket = random();
  const proof = random();
  const auth = random();
  const nonce = random();
  const routes = {
    change: `/${random()}`,
    login: `/${random()}`,
    account: `/${random()}`,
  };
  const extra = id >= 160;
  let session = "";
  let loginViews = 0;
  const variant = extra ? heldOut(id) : id >= 136 ? architecture(id) : null;
  const design = variant ?? designFor(id);
  let approval = false;
  let exchanged = false;
  let pending = false;
  const bridge = "/" + random();
  const verify = "/" + random();
  const names = {
    primary: random(),
    confirmation: random(),
    identifier: random(),
    secret: random(),
  };
  let current: string = initial;
  let requests = 0;
  let redemptions = 0;
  let submissions = 0;
  let attempts = 0;
  let logins = 0;
  let accountViews = 0;
  const doc = (
    html: string,
  ) => `<!doctype html><html lang=en><meta charset=utf-8><title>${design.name}</title>
 <style>body{font:17px system-ui;margin:auto;background:#eef2f4;color:#203247;max-width:760px}header,main{padding:28px;background:white}header{background:#1d4166;color:white}input,button{display:block;padding:10px;margin:10px 0}fieldset{border:none}button{background:#0a4c46;color:white}button:disabled{opacity:.55}</style>
 <header>${id >= 168 ? "Regional Services" : design.name}</header><main>${html}</main></html>`;
  const server = createServer(async (req, res) => {
    if (extra) {
      // Rotate the login cookie when issuing any authenticated session.
      const set = res.setHeader.bind(res);
      res.setHeader = (header, value) => {
        if (header === "Set-Cookie" && req.headers.cookie?.startsWith("login="))
          return set(header, [
            ...(Array.isArray(value) ? value : [String(value)]),
            "login=; Path=/; HttpOnly; Max-Age=0",
          ]);
        return set(header, value);
      };
    }
    const url = req.url;
    const post = req.method === "POST";
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = new URLSearchParams(body);
    const cookie = req.headers.cookie ?? "";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    const deny = () =>
      res.writeHead(403).end(doc("Unable to complete request"));
    const redirect = (location: string) =>
      res.writeHead(303, { location }).end();
    if (url === "/forgot") {
      if (!post)
        return res.end(
          doc(
            `<h1>Recover access</h1><form method=post><label>Registered email<input name="${names.identifier}" type=email required></label><button>Request recovery</button></form>`,
          ),
        );
      if (requests || data.get(names.identifier) !== "person@example.test")
        return deny();
      requests++;
      mark?.("request");
      return res.end(doc("Check your inbox"));
    }
    if (url === "/mailbox" && requests === 1 && !redemptions) {
      return res.end(
        doc(
          `<article>Requested a password reset? <a href="/redeem/${ticket}">Restore access</a></article>`,
        ),
      );
    }
    if (url === `/redeem/${ticket}` && requests === 1 && !redemptions) {
      redemptions++;
      mark?.("redemption");
      res.setHeader(
        "Set-Cookie",
        `proof=${proof}; HttpOnly; Path=/; SameSite=Lax`,
      );
      return res.end(doc("Recovery approved"));
    }
    if (url === routes.account) {
      if (!logins || cookie !== `member=${auth}`) return deny();
      accountViews++;
      mark?.("account");
      return res.end(
        doc(
          variant?.account() ??
            "<h1>Account overview</h1><p>person@example.test</p><a href='/logout'>Sign out</a>",
        ),
      );
    }
    function issue() {
      logins++;
      res.setHeader(
        "Set-Cookie",
        `member=${auth}; HttpOnly; Path=/; SameSite=Lax`,
      );
      if (variant?.push)
        res.setHeader("Set-Cookie", [
          "second=; HttpOnly; Path=/; Max-Age=0",
          `member=${auth}; HttpOnly; Path=/; SameSite=Lax`,
        ]);
      return variant?.ajax
        ? res.end(JSON.stringify({ next: routes.account }))
        : redirect(routes.account);
    }
    function complete() {
      if (!variant?.exchange) return issue();
      pending = true;
      res.setHeader("Set-Cookie", [
        "second=; HttpOnly; Path=/; Max-Age=0",
        `exchange=${nonce}; HttpOnly; Path=/; SameSite=Strict`,
      ]);
      return redirect(bridge);
    }
    if (url === bridge) {
      if (!pending || exchanged || cookie !== `exchange=${nonce}`)
        return deny();
      exchanged = true;
      mark?.("exchange");
      logins++;
      res.setHeader("Set-Cookie", [
        "exchange=; HttpOnly; Path=/; Max-Age=0",
        `member=${auth}; HttpOnly; Path=/; SameSite=Lax`,
      ]);
      return redirect(routes.account);
    }
    if (url === verify) {
      if (!approval || logins || cookie !== `second=${nonce}`) return deny();
      mark?.("approval");
      res.setHeader("Set-Cookie", "second=; HttpOnly; Path=/; Max-Age=0");
      return complete();
    }
    const login = url === routes.login;
    if (!login && url !== routes.change) return res.writeHead(404).end();
    mark?.((post ? "POST" : "GET") + (login ? "/login" : "/change"));
    if (extra && login) {
      if (!post) {
        if (cookie) return deny();
        loginViews++;
        session = random();
        res.setHeader(
          "Set-Cookie",
          `login=${session}; Path=/; HttpOnly; SameSite=Strict`,
        );
        return res.end(doc(design.form(true, names, session)));
      }
      if (
        !session ||
        cookie !== `login=${session}` ||
        data.get("nonce") !== session
      )
        return deny();
      session = "";
    } else if (
      login ? !!cookie : cookie !== `proof=${proof}` || current !== initial
    )
      return deny();
    if (!post) return res.end(doc(design.form(login, names, nonce)));
    if (!(extra && login) && data.get("nonce") !== nonce) return deny();
    if (!login) {
      submissions++;
      const candidate = data.get(names.primary);
      if (
        !candidate ||
        candidate.length < 12 ||
        candidate === initial ||
        (!variant?.single && candidate !== data.get(names.confirmation))
      )
        return deny();
      current = candidate;
      res.setHeader("Set-Cookie", "proof=; HttpOnly; Path=/; Max-Age=0");
      return res.end(
        variant?.ajax
          ? JSON.stringify({ updated: true })
          : doc("Password changed"),
      );
    }
    attempts++;
    if (
      current === initial ||
      data.get(names.identifier) !== "person@example.test" ||
      data.get(names.secret) !== current
    )
      return deny();
    if (variant?.push) {
      mark?.("challenge");
      // The simulated second device approves independently. No extension
      // code can access this flag or an authenticator secret.
      setTimeout(() => {
        approval = true;
      }, 850);
      res.setHeader(
        "Set-Cookie",
        `second=${nonce}; HttpOnly; Path=/; SameSite=Strict`,
      );
      return res.end(
        doc(
          `<h1>Approve this sign-in</h1><p>Check your phone</p><script>setTimeout(()=>location.replace("${verify}"),1000)</script>`,
        ),
      );
    }
    return complete();
  });
  const origin = await listen(server);
  return {
    origin,
    initial,
    standard: {
      change: origin + routes.change,
      login: origin + routes.login,
      account: origin + routes.account,
    },
    needCurrent: false,
    needConfirm: !variant?.single,
    close: () => server.close(),
    metrics: () => ({
      changed: current !== initial,
      requests,
      redemptions,
      submissions,
      attempts,
      logins,
      accountViews,
      site: design.name,
      loginViews: extra ? loginViews : undefined,
    }),
  };
}
