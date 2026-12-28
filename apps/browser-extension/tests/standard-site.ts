import {
  type IncomingMessage,
  type ServerResponse,
  createServer,
} from "node:http";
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
  const bridge = `/${random()}`;
  const verify = `/${random()}`;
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
  const deny = (res: ServerResponse) =>
    res.writeHead(403).end(doc("Unable to complete request"));
  const redirect = (location: string, res: ServerResponse) =>
    res.writeHead(303, { location }).end();
  const barred = (login: boolean, cookie: string) =>
    login ? !!cookie : cookie !== `proof=${proof}` || current !== initial;
  // Rotate the login cookie when issuing any authenticated session.
  function rotate(res: ServerResponse) {
    const set = res.setHeader.bind(res);
    res.setHeader = (header, value) =>
      header === "Set-Cookie"
        ? set(header, [
            ...(Array.isArray(value) ? value : [String(value)]),
            "login=; Path=/; HttpOnly; Max-Age=0",
          ])
        : set(header, value);
  }
  function freshLogin(cookie: string, res: ServerResponse) {
    if (cookie) return deny(res);
    loginViews++;
    session = random();
    res.setHeader(
      "Set-Cookie",
      `login=${session}; Path=/; HttpOnly; SameSite=Strict`,
    );
    return res.end(doc(design.form(true, names, session)));
  }
  function freshSignIn(
    cookie: string,
    data: URLSearchParams,
    res: ServerResponse,
  ) {
    if (
      !session ||
      cookie !== `login=${session}` ||
      data.get("nonce") !== session
    )
      return deny(res);
    session = "";
    return signIn(data, res);
  }
  // Answers the request, inbox and one-use link pages; false for any other.
  function recover(
    url: string | undefined,
    post: boolean,
    data: URLSearchParams,
    res: ServerResponse,
  ) {
    if (url === "/forgot") {
      if (!post)
        res.end(
          doc(
            `<h1>Recover access</h1><form method=post><label>Registered email<input name="${names.identifier}" type=email required></label><button>Request recovery</button></form>`,
          ),
        );
      else if (requests || data.get(names.identifier) !== "person@example.test")
        deny(res);
      else {
        requests++;
        mark?.("request");
        res.end(doc("Check your inbox"));
      }
      return true;
    }
    if (requests !== 1 || redemptions) return false;
    if (url === "/mailbox") {
      res.end(
        doc(
          `<article>Requested a password reset? <a href="/redeem/${ticket}">Restore access</a></article>`,
        ),
      );
      return true;
    }
    if (url !== `/redeem/${ticket}`) return false;
    redemptions++;
    mark?.("redemption");
    res.setHeader(
      "Set-Cookie",
      `proof=${proof}; HttpOnly; Path=/; SameSite=Lax`,
    );
    res.end(doc("Recovery approved"));
    return true;
  }
  function account(cookie: string, res: ServerResponse) {
    if (!logins || cookie !== `member=${auth}`) return deny(res);
    accountViews++;
    mark?.("account");
    return res.end(
      doc(
        variant?.account() ??
          "<h1>Account overview</h1><p>person@example.test</p><a href='/logout'>Sign out</a>",
      ),
    );
  }
  function change(data: URLSearchParams, res: ServerResponse) {
    submissions++;
    const candidate = data.get(names.primary);
    if (
      !candidate ||
      candidate.length < 12 ||
      candidate === initial ||
      (!variant?.single && candidate !== data.get(names.confirmation))
    )
      return deny(res);
    current = candidate;
    res.setHeader("Set-Cookie", "proof=; HttpOnly; Path=/; Max-Age=0");
    return res.end(
      variant?.ajax
        ? JSON.stringify({ updated: true })
        : doc("Password changed"),
    );
  }
  const member = `member=${auth}; HttpOnly; Path=/; SameSite=Lax`;
  const spent = (name: string) => `${name}=; HttpOnly; Path=/; Max-Age=0`;
  function issue(res: ServerResponse) {
    logins++;
    res.setHeader(
      "Set-Cookie",
      variant?.push ? [spent("second"), member] : member,
    );
    return variant?.ajax
      ? res.end(JSON.stringify({ next: routes.account }))
      : redirect(routes.account, res);
  }
  function complete(res: ServerResponse) {
    if (!variant?.exchange) return issue(res);
    pending = true;
    res.setHeader("Set-Cookie", [
      spent("second"),
      `exchange=${nonce}; HttpOnly; Path=/; SameSite=Strict`,
    ]);
    return redirect(bridge, res);
  }
  function exchange(cookie: string, res: ServerResponse) {
    if (!pending || exchanged || cookie !== `exchange=${nonce}`)
      return deny(res);
    exchanged = true;
    mark?.("exchange");
    logins++;
    res.setHeader("Set-Cookie", [spent("exchange"), member]);
    return redirect(routes.account, res);
  }
  function approved(cookie: string, res: ServerResponse) {
    if (!approval || logins || cookie !== `second=${nonce}`) return deny(res);
    mark?.("approval");
    res.setHeader("Set-Cookie", spent("second"));
    return complete(res);
  }
  function challenge(res: ServerResponse) {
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
  function signIn(data: URLSearchParams, res: ServerResponse) {
    attempts++;
    if (
      current === initial ||
      data.get(names.identifier) !== "person@example.test" ||
      data.get(names.secret) !== current
    )
      return deny(res);
    return variant?.push ? challenge(res) : complete(res);
  }
  function forms(
    req: IncomingMessage,
    data: URLSearchParams,
    res: ServerResponse,
  ) {
    const post = req.method === "POST";
    const cookie = req.headers.cookie ?? "";
    const login = req.url === routes.login;
    if (!login && req.url !== routes.change) return res.writeHead(404).end();
    mark?.((post ? "POST" : "GET") + (login ? "/login" : "/change"));
    if (extra && login)
      return post ? freshSignIn(cookie, data, res) : freshLogin(cookie, res);
    if (barred(login, cookie)) return deny(res);
    if (!post) return res.end(doc(design.form(login, names, nonce)));
    if (data.get("nonce") !== nonce) return deny(res);
    return login ? signIn(data, res) : change(data, res);
  }
  const server = createServer(async (req, res) => {
    if (extra && req.headers.cookie?.startsWith("login=")) rotate(res);
    const url = req.url;
    const post = req.method === "POST";
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = new URLSearchParams(body);
    const cookie = req.headers.cookie ?? "";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (recover(url, post, data, res)) return;
    if (url === routes.account) return account(cookie, res);
    if (url === bridge) return exchange(cookie, res);
    if (url === verify) return approved(cookie, res);
    return forms(req, data, res);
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
