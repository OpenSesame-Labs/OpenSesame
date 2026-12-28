import { type Server, createServer } from "node:http";

export async function listen(server: Server) {
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!(address instanceof Object) || address.address !== "127.0.0.1")
    throw new Error("Missing fixture port");
  return `http://127.0.0.1:${address.port}`;
}

// Six site templates x six layouts. The server, not the model, judges
// credentials. Cases vary required fields, accessible names and controls.
export const count = 36;
export async function resetSite(id: number, mark?: (event: string) => void) {
  const layout = id % 6;
  const family = Math.floor(id / 6);
  const initial = crypto.randomUUID();
  let current: string = initial;
  let submissions = 0;
  let logins = 0;
  let attempts = 0;
  const needCurrent = family !== 2 && family !== 4;
  const needConfirm = family !== 1 && family !== 4;
  const choose = (...a: string[]) => a[family] ?? "";
  const input = (name: string, label: string, type = "password") => {
    const attrs = `name="${name}" type="${type}" required autocomplete="${
      name === "current"
        ? "current-password"
        : name === "email"
          ? "username"
          : "new-password"
    }"`;
    return layout % 3 === 0
      ? `<label>${label}<input ${attrs}></label>`
      : layout % 3 === 1
        ? `<input ${attrs} aria-label="${label}">`
        : `<input ${attrs} placeholder="${label}">`;
  };
  const form = (fields: string[], title: string, submit: string) => {
    if (layout % 2) fields.reverse();
    const button = `<button id="save" type="submit">${submit}</button>`;
    const extra = [
      "",
      '<button type="button">Cancel</button>',
      '<button type="button">Show password</button>',
      '<button type="button">Help</button>',
      '<button type="button" disabled>Delete account</button>',
      '<input type="password" hidden name="unused"><button type="button">Discard changes</button>',
    ][layout];
    return `<!DOCTYPE html><html lang="en"><body><main><h1>${title}</h1><form method="post"><input type="hidden" name="nonce" value="${nonce}">${extra}${layout === 3 ? button : ""}${fields.join("")}${layout === 3 ? "" : button}</form></main></body></html>`;
  };
  const nonce = crypto.randomUUID();
  const site = createServer(async (req, res) => {
    if (req.url === "/change" || req.url === "/login")
      mark?.(`${req.method}${req.url}`);
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = new URLSearchParams(body);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (layout === 4) await new Promise((resolve) => setTimeout(resolve, 150));
    if (req.method === "POST" && data.get("nonce") !== nonce)
      return res.writeHead(400).end();
    if (req.url === "/change") {
      if (req.method === "GET") {
        const fields = [
          input(
            "new",
            choose(
              "New password",
              "Choose a new password",
              "Create new password",
              "New password",
              "Your new password",
              "Choose password",
            ),
          ),
        ];
        if (needCurrent)
          fields.unshift(
            input(
              "current",
              choose(
                "Current password",
                "Old password",
                "",
                "Existing password",
                "",
                "Your current password",
              ),
            ),
          );
        if (needConfirm)
          fields.push(
            input(
              "confirm",
              choose(
                "Confirm new password",
                "",
                "Repeat password",
                "Retype new password",
                "",
                "Password confirmation",
              ),
            ),
          );
        return res.end(
          form(
            fields,
            "Account security",
            choose(
              "Update password",
              "Save changes",
              "Reset password",
              "Change password",
              "Set new password",
              "Save new password",
            ),
          ),
        );
      }
      submissions++;
      const next = data.get("new");
      if (
        next &&
        next.length >= 12 &&
        (!needCurrent || data.get("current") === current) &&
        (!needConfirm || data.get("confirm") === next)
      )
        current = next;
      return res.end("Done");
    }
    if (req.url === "/login") {
      if (req.method === "GET")
        return res.end(
          form(
            [
              input(
                "email",
                choose(
                  "Email",
                  "Email address",
                  "Username",
                  "Account email",
                  "User name",
                  "Your email",
                ),
                family % 2 ? "text" : "email",
              ),
              input("password", family % 2 ? "Your password" : "Password"),
            ],
            "Welcome back",
            choose(
              "Sign in",
              "Log in",
              "Login",
              "Sign-in",
              "Sign me in",
              "Sign in",
            ),
          ),
        );
      attempts++;
      if (
        data.get("email") === "person@example.test" &&
        current !== initial &&
        data.get("password") === current
      ) {
        logins++;
        return res.end('<main id="welcome">Signed in</main>');
      }
      return res.end('<main id="denied">Denied</main>');
    }
    res.writeHead(404).end();
  });
  const origin = await listen(site);
  return {
    origin,
    initial,
    needConfirm,
    needCurrent,
    close: () => site.close(),
    metrics: () => ({
      changed: current !== initial,
      submissions,
      attempts,
      logins,
    }),
  };
}
