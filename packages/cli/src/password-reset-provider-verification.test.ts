import {
  type AllocatedSandbox,
  type SandboxAllocationRequest,
  WasmRelayProvider,
} from "@opensesame/agent-sandboxes";
import type {
  BrowserDriver,
  Observation,
} from "@opensesame/cua-password-reset";
import { describe, expect, it, vi } from "vitest";
import {
  ORIGIN as LOCAL_ORIGIN,
  bundledConfig,
  fakeDriver,
  localSandbox,
  resetContext,
  resetRecipe,
} from "./password-reset-local-fixtures.js";
import {
  type LocalRuntimeOptions,
  createLocalPasswordResetEffects,
} from "./password-reset-local-runtime.js";
import { createLocalLoginVerifier } from "./password-reset-local-verification.js";
import type { ResetRuntimeContext } from "./password-reset-runtime.js";

const ORIGIN = "https://account.example.test";

function context(): ResetRuntimeContext {
  const config = bundledConfig();
  const recipe = resetRecipe(ORIGIN);
  return resetContext(
    {
      ...config,
      origin: ORIGIN,
      itemId: "item",
      runtime: { ...config.runtime, provider: "wasm-relay" },
    },
    { ...recipe, steps: recipe.steps.slice(0, 1) },
    {
      runId: "run",
      methodId: "test",
      pepper: "pepper",
      authorization: ["Bearer", "test"].join(" "),
      clientId: "test",
    },
  );
}

function driver(
  initiallyAuthenticated: boolean,
  acceptedPassword: string,
): BrowserDriver {
  let authenticated = initiallyAuthenticated;
  let page = `${ORIGIN}/reset`;
  let submittedPassword = "";
  return {
    open: vi.fn(async (url) => {
      page = url;
    }),
    pageUrl: vi.fn(async () => page),
    snapshot: vi.fn(async () => ({
      id: "snapshot",
      origin: ORIGIN,
      fields:
        page.endsWith("/account") && authenticated
          ? [{ ref: "logout", kind: "button" as const, label: "Sign out" }]
          : [
              { ref: "email", kind: "email" as const, label: "Email" },
              { ref: "password", kind: "password" as const, label: "Password" },
              { ref: "submit", kind: "button" as const, label: "Sign in" },
            ],
    })),
    fill: vi.fn(async () => {}),
    fillSecret: vi.fn(async (_ref, value) => {
      submittedPassword = value;
    }),
    click: vi.fn(async () => {
      if (authenticated || submittedPassword === acceptedPassword) {
        authenticated = true;
        page = `${ORIGIN}/account`;
      }
    }),
    close: vi.fn(async () => {}),
  };
}

type Allocation = Pick<AllocatedSandbox, "browser"> &
  Partial<Pick<AllocatedSandbox, "allowedDomains" | "close" | "session">>;

async function verificationRuntime(
  test: ResetRuntimeContext,
  fixture: (first: boolean) => Allocation,
) {
  const requests: SandboxAllocationRequest[] = [];
  const messages: string[] = [];
  const runtime = await createLocalPasswordResetEffects(test, {
    createProvider: (id) => ({
      id,
      allocate: async (request) => {
        requests.push(request);
        return {
          provider: "wasm-relay",
          session: request.session ?? "",
          allowedDomains: ["account.example.test"],
          close: vi.fn(async () => {}),
          ...fixture(requests.length === 1),
        };
      },
    }),
    notify: (message) => messages.push(message),
  });
  return { runtime, requests, messages };
}

const failsOnce = (reason: string) =>
  vi.fn(async () => {}).mockRejectedValueOnce(new Error(reason));

const effect = { effectId: "verification", attempt: 1 };
const takeover = { handoff: async () => {}, resume: async () => {} };

describe("remote password verification isolation", () => {
  it("uses a different actual WASM relay cookie-jar session", async () => {
    const test = context();
    const sessions: string[] = [];
    const signedIn = new Set(["cua-run"]);
    const form =
      '<form action="/login" method="post"><input type="email" name="email"><input type="password" name="password"><button type="submit">Sign in</button></form>';
    const provider = new WasmRelayProvider({
      virtualFetch: async (request) => {
        sessions.push(request.sessionId);
        if (request.method === "POST" && signedIn.has(request.sessionId))
          return {
            status: 200,
            url: `${ORIGIN}/account`,
            headers: {},
            bodyText: "<button>Sign out</button>",
          };
        return {
          status: 200,
          url: `${ORIGIN}/login`,
          headers: {},
          bodyText: form,
        };
      },
    });
    const runtime = await createLocalPasswordResetEffects(test, {
      createProvider: () => provider,
    });
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("unknown");
    expect(sessions.length).toBeGreaterThan(0);
    expect(
      sessions.every((id) => id.startsWith("cua-verify-") && id !== "cua-run"),
    ).toBe(true);
  });

  it("does not accept a bad candidate just because the reset session is signed in", async () => {
    const test = context();
    const alreadySignedIn = driver(true, "different-password");
    // Reusing the reset browser is a real false-positive control.
    const unsafe = createLocalLoginVerifier(
      test,
      {
        verificationSandbox: {
          browser: alreadySignedIn,
          session: "reset",
          close: async () => {},
        },
      },
      takeover,
    );
    expect(await unsafe.verifyLogin()).toBe(true);

    const verification = driver(false, "different-password");
    const { runtime, requests } = await verificationRuntime(test, (first) => ({
      browser: first ? alreadySignedIn : verification,
    }));
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("unknown");
    expect(requests).toHaveLength(2);
    expect(requests[0]?.session).toBe("cua-run");
    expect(requests[1]?.session).toMatch(/^cua-verify-/u);
    expect(requests[1]?.session).not.toBe(requests[0]?.session);
  });

  it("accepts a correct password in an independent verification session", async () => {
    const test = context();
    let acceptedPassword = "";
    await test.candidate.withPassword(async (value) => {
      acceptedPassword = value;
    });
    const { runtime, requests } = await verificationRuntime(test, (first) => ({
      browser: driver(first, acceptedPassword),
    }));
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("verified");
    expect(requests).toHaveLength(2);
  });

  for (const [title, permanent] of [
    ["surfaces cleanup failure and retries the same allocation", false],
    ["continues to surface a permanent cleanup failure", true],
  ] as const) {
    it(title, async () => {
      const test = context();
      const close = failsOnce("secret detail");
      if (permanent) close.mockRejectedValue(new Error("secret detail"));
      const { runtime, messages } = await verificationRuntime(test, () => ({
        browser: driver(false, ""),
        allowedDomains: [],
        close,
      }));
      const promote = () => runtime.promoteCandidate(test.run, effect);
      await expect(promote()).rejects.toThrow("Sandbox cleanup failed");
      expect(messages.join(" ")).not.toContain("secret detail");
      if (permanent)
        await expect(promote()).rejects.toThrow("Sandbox cleanup failed");
      else await expect(promote()).resolves.toBeUndefined();
      expect(close).toHaveBeenCalledTimes(2);
    });
  }

  it("refuses a provider that reuses the reset session", async () => {
    const test = context();
    const reused = driver(true, "wrong");
    const resetClose = failsOnce("secret");
    const duplicateClose = failsOnce("secret");
    const { runtime, messages, requests } = await verificationRuntime(
      test,
      (first) => ({
        session: "shared",
        browser: reused,
        allowedDomains: [],
        close: first ? resetClose : duplicateClose,
      }),
    );
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("unknown");
    expect(messages.join(" ")).toContain("verification was refused");
    expect(reused.fillSecret).not.toHaveBeenCalled();
    expect(resetClose).not.toHaveBeenCalled();
    expect(duplicateClose).not.toHaveBeenCalled();
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("unknown");
    expect(requests).toHaveLength(2);
    await expect(runtime.promoteCandidate(test.run, effect)).rejects.toThrow(
      "Sandbox cleanup failed",
    );
    expect(resetClose).toHaveBeenCalledTimes(1);
    expect(duplicateClose).not.toHaveBeenCalled();
    await expect(runtime.promoteCandidate(test.run, effect)).rejects.toThrow(
      "Sandbox cleanup failed",
    );
    expect(resetClose).toHaveBeenCalledTimes(2);
    expect(duplicateClose).toHaveBeenCalledTimes(1);
    await expect(
      runtime.promoteCandidate(test.run, effect),
    ).resolves.toBeUndefined();
    expect(resetClose).toHaveBeenCalledTimes(2);
    expect(duplicateClose).toHaveBeenCalledTimes(2);
    expect(messages.join(" ")).not.toContain("secret");
  });

  it("retains a failed verification close for a later cleanup retry", async () => {
    const test = context();
    const verificationClose = vi
      .fn()
      .mockRejectedValueOnce(new Error("private detail"))
      .mockResolvedValue(undefined);
    const { runtime, messages } = await verificationRuntime(test, (first) => ({
      browser: driver(false, "bad"),
      allowedDomains: [],
      close: first ? async () => {} : verificationClose,
    }));
    expect(await runtime.verifyCandidate(test.run, effect)).toBe("unknown");
    expect(messages.join(" ")).toContain("Sandbox cleanup failed");
    expect(messages.join(" ")).not.toContain("private detail");
    await expect(
      runtime.promoteCandidate(test.run, effect),
    ).resolves.toBeUndefined();
    expect(verificationClose).toHaveBeenCalledTimes(2);
  });
});

describe("local login verification", () => {
  async function verify(
    loginPath: string,
    browser: BrowserDriver,
    options?: LocalRuntimeOptions,
  ) {
    const current = resetContext(bundledConfig(), {
      ...resetRecipe(LOCAL_ORIGIN, loginPath),
      steps: [{ id: "verify", primitive: "verify-login" }],
    });
    const reset = fakeDriver();
    const effects = await createLocalPasswordResetEffects(current, {
      ...options,
      sandbox: localSandbox(reset, "reset-session"),
      verificationSandbox: localSandbox(browser, "verify-session"),
    });
    expect(
      await effects.verifyCandidate(current.run, { effectId: "v", attempt: 1 }),
    ).toBe("verified");
    expect(reset.open).not.toHaveBeenCalled();
  }

  type PageFields = Record<string, Observation["fields"]>;
  function pages(initial: string, fields: PageFields) {
    const browser = fakeDriver();
    let path = initial;
    const show = (next: string) => {
      path = next;
    };
    browser.open = vi.fn(async (url: string) => show(new URL(url).pathname));
    browser.pageUrl = vi.fn(async () => new URL(path, LOCAL_ORIGIN).href);
    browser.snapshot = vi.fn(async () => ({
      id: crypto.randomUUID(),
      origin: LOCAL_ORIGIN,
      fields: fields[path] ?? [],
    }));
    return { browser, show };
  }

  it("uses the approved login path and email field among unrelated controls", async () => {
    const { browser, show } = pages("/signin", {
      "/signin": [
        { ref: "e1", kind: "email", label: "Email" },
        { ref: "e2", kind: "text", label: "Site search" },
        { ref: "e3", kind: "password", label: "Password" },
        { ref: "e4", kind: "button", label: "Sign in" },
        { ref: "e5", kind: "link", label: "Forgot password" },
      ],
      "/account": [{ ref: "e6", kind: "link", label: "Sign out" }],
    });
    browser.open = vi.fn(async (url: string) => {
      expect(new URL(url).pathname).toBe("/signin");
    });
    browser.click = vi.fn(async () => show("/account"));
    await verify("/signin", browser);
    expect(browser.fill).toHaveBeenCalledWith("e1", "person@example.test");
  });

  it("uses verification-specific instructions while completing a challenge", async () => {
    const { browser, show } = pages("/login", {
      "/login": [
        { ref: "e1", kind: "email", label: "Email" },
        { ref: "e2", kind: "password", label: "Password" },
        { ref: "e3", kind: "button", label: "Sign in" },
      ],
      "/challenge": [{ ref: "e4", kind: "otp", label: "Authenticator code" }],
      "/account": [{ ref: "e5", kind: "link", label: "Sign out" }],
    });
    browser.click = vi.fn(async () => show("/challenge"));
    const notify = vi.fn();
    await verify("/login", browser, {
      notify,
      readSecretLine: async () => {
        show("/account");
        return "";
      },
    });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]?.[0]).toContain("verification browser");
    expect(notify.mock.calls[0]?.[0]).not.toContain("reset-session");
    expect(notify.mock.calls[0]?.[0]).not.toContain("run resume");
  });
});
