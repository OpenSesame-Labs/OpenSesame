import { chromium, expect, test } from "@playwright/test";
import { pfAccount, pfFormReader, pfStandard } from "../runner/standard-page";

declare global {
  interface Window {
    standardCheck: typeof pfStandard;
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
        content: `(${pfFormReader.toString()})();globalThis.standardCheck=(${pfStandard.toString()});globalThis.accountCheck=(${pfAccount.toString()});`,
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
      window.opensesameForm = undefined;
      return window.standardCheck(url, "change");
    }, url);
    expect(unread).toBe("wait");
    const account = "<p>person@example.test</p><button>Sign out</button>";
    for (const [html, ok] of [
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
