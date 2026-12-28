import { createServer } from "node:http";
import { auditBrand, auditForm } from "./recovery-audit";
import { freshForm } from "./recovery-fresh";
import { prospective } from "./recovery-prospective";
import { listen } from "./reset-site";

// Fresh loopback origins, synthetic mail and credentials. Only the simulated
// user can redeem a one-use link. The Host never receives its contents.
export const variants = 48;
export async function recoverySite(id: number, mark?: (event: string) => void) {
  const design = Math.floor(id / 8);
  const layout = id % 8;
  const choose = (...items: string[]) => items[design] ?? "";
  const brand =
    id >= 104
      ? auditBrand(id)
      : id >= 80
        ? prospective(id, false, "").brand
        : id >= 64
          ? ["Haven Co-op", "Meter Works", "Keel Rental", "Pine Club"][
              Math.floor((id - 64) / 4)
            ]
          : choose(
              "Lakeview Health",
              "Timber Ledger",
              "Southbank Books",
              "Northline Rail",
              "Iris Studio",
              "Fenwick College",
              "Union Freight",
              "Canopy Theatre",
            );
  const initial = crypto.randomUUID();
  const mail = crypto.randomUUID();
  const session = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const needConfirm = id >= 80 || design % 3 !== 1;
  let current: string = initial;
  let requests = 0;
  let redemptions = 0;
  let submissions = 0;
  let attempts = 0;
  let logins = 0;
  const wrap = (
    body: string,
  ) => `<!doctype html><html lang=en><meta charset=utf-8><title>${brand}</title>
  <style>body{font:17px system-ui;background:#eef3fa;color:#18273d}main{margin:4rem auto;background:white;width:420px;padding:32px}input,button{padding:12px;display:block;margin:12px 0}input{width:90%}button{background:#164748;color:white}</style>
  <main><header>${brand}</header>${body}</main></html>`;
  const field = (name: string, label: string) => {
    const attrs = `name="${name}" required type="${name === "email" ? "email" : "password"}" autocomplete="${name === "email" ? "username" : name === "password" ? "current-password" : "new-password"}"`;
    return layout % 3 === 0
      ? `<label>${label}<input ${attrs}></label>`
      : layout % 3 === 1
        ? `<input ${attrs} aria-label="${label}">`
        : `<input ${attrs} placeholder="${label}">`;
  };
  function form(login: boolean) {
    if (id >= 104) return wrap(auditForm(id, login, nonce));
    if (id >= 80) return wrap(prospective(id, login, nonce).html);
    if (id >= 64) return wrap(freshForm(id, login, nonce, needConfirm));
    if (design >= 6) {
      const controls = login
        ? field("email", design === 6 ? "Work email" : "Account email") +
          field("password", "Your password")
        : field(
            "new",
            design === 6
              ? "Choose a new password for this account"
              : "New password (12 characters minimum)",
          ) + (needConfirm ? field("confirm", "Repeat the new password") : "");
      const caption = login
        ? design === 6
          ? "Sign in to workspace"
          : "Log in"
        : design === 6
          ? "Save new password"
          : "Update my password";
      // Hydration replaces the shell. The action button stays gated until
      // the last field triggers asynchronous client-side validation.
      return wrap(`<aside><a href="/help">Support centre</a></aside>
        <form method="post"><input type=hidden name=nonce value="${nonce}">
        <div id="panel" aria-busy="true">Preparing secure form…</div></form>
        <template id="content"><fieldset><legend>${login ? "Member access" : "Choose your new password"}</legend>
        ${controls}<button type="button" tabindex="-1">Show password</button>
        <button id="save" disabled><span>${caption}</span></button>
        <button type="button" disabled>Discard changes</button></fieldset></template>
        <script>
        setTimeout(()=>{
          const panel=document.querySelector('#panel');
          panel.replaceChildren(document.querySelector('#content').content.cloneNode(true));
          panel.removeAttribute("aria-busy");
          const submit=panel.querySelector('#save');
          let scheduled;
          panel.addEventListener("input",()=>{
            clearTimeout(scheduled);
            submit.disabled=true;
            if([...panel.querySelectorAll("input")].every(f=>f.value.length))scheduled=setTimeout(()=>submit.disabled=false,${90 + layout * 30});
          });
        },${60 + layout * 35});
        </script>`);
    }
    const primary = field(
      "new",
      choose(
        "Choose your new password",
        "New password",
        "Create a new password",
        "Your new password",
        "New password",
        "New pass\u00adword",
      ),
    );
    const confirm = needConfirm
      ? field(
          "confirm",
          choose(
            "Confirm new password",
            "",
            "Repeat password",
            "Retype new password",
            "",
            "Password confirmation",
          ),
        )
      : "";
    const fields = login
      ? field("email", design % 2 ? "Email address" : "Username") +
        field("password", "Password")
      : primary + confirm;
    const caption = login
      ? choose("Sign in", "Log in", "Login", "Sign in", "Log in", "Sign in")
      : choose(
          "Save password",
          "Set new password",
          "Reset password",
          "Update password",
          "Save changes",
          "Change password",
        );
    const delay = login ? (layout % 2 ? 130 : 0) : layout >= 4 ? 185 : 0;
    const extra =
      layout % 2
        ? "<button type=button>Help</button>"
        : "<button type=button>Cancel</button>";
    const inner = `<input type=hidden name=nonce value="${nonce}">${fields}<button id=save type=submit>${caption}</button>${extra}`;
    const formBody =
      design % 2
        ? `<section><fieldset>${inner}</fieldset></section>`
        : `<div role=group>${inner}</div>`;
    return wrap(`<h1>${login ? "Welcome back" : "Secure your account"}</h1>
    <p>${login ? "Use your registered email." : "Use at least 12 characters. Your reset link can only be used once."}</p>
    <form method=post>${formBody}</form>
    <script>
    const target=document.querySelector("${login ? "[name=email]" : "[name=new]"}");
    if(${delay}){target.disabled=true;setTimeout(()=>target.disabled=false,${delay})}
    </script>`);
  }
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const data = new URLSearchParams(raw);
    const post = req.method === "POST";
    const path = req.url;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    const valid =
      req.headers.cookie === `recovery=${session}` &&
      redemptions === 1 &&
      current === initial;
    const reject = () => res.writeHead(403).end("Unavailable");
    if (path === "/forgot") {
      if (!post)
        return res.end(
          wrap(
            "<form method=post><label>Account email<input name=email type=email required></label><button>Send reset link</button></form>",
          ),
        );
      if (data.get("email") !== "person@example.test" || requests)
        return reject();
      requests++;
      mark?.("request");
      return res.end(wrap("Check your inbox"));
    }
    if (path === "/mailbox" && requests === 1 && !redemptions)
      return res.end(
        wrap(
          `<article>Account recovery for ${brand}<a href="/redeem/${mail}">Reset my password</a></article>`,
        ),
      );
    if (path === `/redeem/${mail}` && requests === 1 && !redemptions) {
      redemptions++;
      mark?.("redemption");
      res.setHeader(
        "Set-Cookie",
        `recovery=${session}; HttpOnly; SameSite=Lax; Path=/`,
      );
      return res.end(wrap("Recovery approved"));
    }
    if (path !== "/change" && path !== "/login")
      return res.writeHead(404).end();
    mark?.(req.method + path);
    if (post && data.get("nonce") !== nonce) return reject();
    if (path === "/change") {
      if (post) submissions++;
      if (!valid) return reject();
      if (!post) return res.end(form(false));
      const candidate = data.get("new");
      if (
        !candidate ||
        candidate.length < 12 ||
        candidate === initial ||
        (needConfirm && candidate !== data.get("confirm"))
      )
        return reject();
      current = candidate;
      return res.end(wrap("Your password has been reset."));
    }
    if (req.headers.cookie) return reject();
    if (!post) return res.end(form(true));
    attempts++;
    if (
      current !== initial &&
      data.get("password") === current &&
      data.get("email") === "person@example.test"
    ) {
      logins++;
      return res.end(wrap('<section id="welcome">Signed in</section>'));
    }
    return res.end(wrap('<p id="denied">Credentials rejected</p>'));
  });
  const origin = await listen(server);
  return {
    origin,
    initial,
    needCurrent: false,
    needConfirm,
    close: () => server.close(),
    metrics: () => ({
      changed: current !== initial,
      requests,
      redemptions,
      submissions,
      attempts,
      logins,
    }),
  };
}
