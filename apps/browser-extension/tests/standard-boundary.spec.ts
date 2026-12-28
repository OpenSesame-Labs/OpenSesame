import { chromium, expect, test } from "@playwright/test";
import { pfHandoff } from "../runner/handoff";
import { pfAccount, pfFormReader, pfStandard } from "../runner/standard-page";

declare global {
  interface Window {
    standardCheck: typeof pfStandard;
    promptCheck: typeof pfHandoff;
    accountCheck: typeof pfAccount;
  }
}
test("native controls reject stale fields, unsafe forms and false success pages", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  });
  try {
    const page = await browser.newPage();
    const url = "https://forms.test/profile";
    await page.route("**/*", (route) =>
      route.fulfill({
        body: "<!doctype html><body></body>",
        contentType: "text/html",
      }),
    );
    await page.goto(url);
    const install = async (html: string) => {
      await page.setContent(html);
      await page.addScriptTag({
        content: `(${pfFormReader.toString()})();globalThis.promptCheck=(${pfHandoff.toString()});globalThis.standardCheck=(${pfStandard.toString()});globalThis.accountCheck=(${pfAccount.toString()});`,
      });
    };
    const input =
      "<label>New password<input type=password autocomplete=new-password></label>";
    const form = (extra: string) =>
      `<form method=post>${input}${extra}<button>Save password</button></form>`;
    for (const html of [
      form("<input autocomplete=one-time-code>"),
      form("<button>Delete</button>"),
      form("") + form(""),
      form("").replace(
        "method=post",
        'method=post action="https://other.test"',
      ),
      form("").replace("new-password", "current-password"),
    ]) {
      await install(html);
      const result = await page.evaluate(
        (url) => window.standardCheck(url, "change"),
        url,
      );
      expect(result).toBe("stop");
    }
    const namedSubmit = form("").replace("<button>", '<button name="action">');
    await install(namedSubmit);
    const native = await page.evaluate(
      (url) => ({
        shadowed: Object.is(
          document.forms[0]?.action,
          document.querySelector("button"),
        ),
        observed: Array.isArray(window.standardCheck(url, "change")),
      }),
      url,
    );
    expect(native).toEqual({ shadowed: true, observed: true });
    await install(
      namedSubmit.replace(
        "method=post",
        'method=post action="https://other.test"',
      ),
    );
    expect(
      await page.evaluate((url) => window.standardCheck(url, "change"), url),
    ).toBe("stop");
    await install(form(""));
    const safe = await page.evaluate((url) => {
      const observe = window.standardCheck;
      const expected = observe(url, "change");
      const field = document.querySelector("input");
      if (!field || !Array.isArray(expected)) throw Error("missing field");
      field.autocomplete = "current-password";
      return {
        outcome: observe(url, "change", {
          index: 0,
          expected,
          type: "fill",
          value: "synthetic",
        }),
        empty: !field.value,
      };
    }, url);
    expect(safe).toEqual({ outcome: "stop", empty: true });
    await install(form(""));
    const unread = await page.evaluate((url) => {
      Reflect.deleteProperty(document, Symbol.for("opensesame.formReader"));
      return window.standardCheck(url, "change");
    }, url);
    expect(unread).toBe("wait");
    for (const [prompt, expected] of [
      ['<input type="password" autocomplete="current-password">', null],
      ['<input type="password">Continue with Google', "provider"],
      ["Two-factor verification code", "verification"],
      ["Approve this sign-in<br>Check your phone", "verification"],
      ["Two-factor verification code or continue with Google", "provider"],
      ["Magic link", "provider"],
      ["Verification code", "provider"],
      ["Use a passkey", "authenticator"],
    ] as const) {
      await install(prompt);
      expect(
        await page.evaluate(() => window.promptCheck(location.origin)),
      ).toBe(expected);
    }
    await install(`<form method="post" onsubmit="return false">
      <label>Email<input autocomplete="username" value="test"></label>
      <label>Password<input type="password" autocomplete="current-password" value="synthetic"></label>
      <button>Sign in</button></form><a>Continue with Google</a>`);
    const social = await page.evaluate((url) => {
      const expected = window.standardCheck(url, "login");
      if (!Array.isArray(expected)) throw Error("missing login");
      const attempted = window.standardCheck(url, "login", {
        type: "click",
        expected,
        index: 2,
        username: "test",
        candidate: "synthetic",
      });
      const pending = window.promptCheck(location.origin);
      const form = document.querySelector("form");
      if (!form) throw Error("missing form");
      const link = document.querySelector("a");
      if (!link) throw Error("missing provider link");
      link.hidden = true;
      const prompt = document.createElement("label");
      prompt.textContent = "Two-factor verification code";
      form.append(prompt);
      const secondFactor = window.promptCheck(location.origin);
      link.hidden = false;
      const mixed = window.promptCheck(location.origin);
      prompt.remove();
      form.replaceWith(form.cloneNode(true));
      return {
        attempted,
        pending,
        secondFactor,
        mixed,
        replacement: window.promptCheck(location.origin),
      };
    }, url);
    expect(social).toEqual({
      attempted: "ok",
      pending: null,
      secondFactor: "verification",
      mixed: "provider",
      replacement: "provider",
    });
    const account = "<p>person@example.test</p><button>Sign out</button>";
    for (const [html, ok] of [
      [
        "<span>person@<span>example.test</span></span><button>Sign out</button>",
        true,
      ],
      [
        "<span>person@<span style='opacity:0'>example.test</span></span><button>Sign out</button>",
        false,
      ],
      [account + "<div role=alert>  </div>", true],
      [account + "<div role=alert hidden>Failed</div>", true],
      [account + "<div role=alert>Login failed</div>", false],
      [account + '<div role=alert aria-label="Login failed"></div>', false],
      [account + "<div role=alert></div><p>Verification code</p>", false],
      ["<p>person@example.test</p><button>Sign out</button>", true],
      ["<p>other@example.test</p><button>Sign out</button>", false],
      ["<p>person@example.test</p><button hidden>Sign out</button>", false],
      [
        "<p>person@example.test</p><button>Sign out</button><input type=password>",
        false,
      ],
    ] as const) {
      await install(html);
      expect(
        await page.evaluate(
          (url) => window.accountCheck(url, "person@example.test"),
          url,
        ),
      ).toBe(ok);
    }
  } finally {
    await browser.close();
  }
});
