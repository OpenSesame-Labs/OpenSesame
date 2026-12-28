import { createServer } from "node:http";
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
  const design = designFor(id);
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
 <header>${design.name}</header><main>${html}</main></html>`;
  const server = createServer(async (req, res) => {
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
          "<h1>Account overview</h1><p>person@example.test</p><a href='/logout'>Sign out</a>",
        ),
      );
    }
    const login = url === routes.login;
    if (!login && url !== routes.change) return res.writeHead(404).end();
    mark?.((post ? "POST" : "GET") + (login ? "/login" : "/change"));
    if (login ? !!cookie : cookie !== `proof=${proof}` || current !== initial)
      return deny();
    if (!post) return res.end(doc(design.form(login, names, nonce)));
    if (data.get("nonce") !== nonce) return deny();
    if (!login) {
      submissions++;
      const candidate = data.get(names.primary);
      if (
        !candidate ||
        candidate.length < 12 ||
        candidate === initial ||
        candidate !== data.get(names.confirmation)
      )
        return deny();
      current = candidate;
      res.setHeader("Set-Cookie", "proof=; HttpOnly; Path=/; Max-Age=0");
      return res.end(doc("Password changed"));
    }
    attempts++;
    if (
      current === initial ||
      data.get(names.identifier) !== "person@example.test" ||
      data.get(names.secret) !== current
    )
      return deny();
    logins++;
    res.setHeader(
      "Set-Cookie",
      `member=${auth}; HttpOnly; Path=/; SameSite=Lax`,
    );
    return redirect(routes.account);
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
    needConfirm: true,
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
    }),
  };
}
