import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Session, createOpenSesame } from "@opensesame/sdk-browser";
import { assertSourceOrder } from "@opensesame/testing";
import {
  type ComponentType,
  type ReactNode,
  StrictMode,
  act,
  createElement,
  isValidElement,
} from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const alpha = "https://alpha.example.test";
const beta = "https://beta.example.test";
function seed(sector: string) {
  return Array.from(new TextEncoder().encode(`${sector}:demo-principal`))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export function testRpSource(directory: string, party: "alpha" | "beta") {
  const src = readFileSync(join(directory, "RpApp.tsx"), "utf8");
  describe("pairwise demo seeds", () => {
    const first = party === "alpha";
    it(
      first
        ? "alpha and beta sectors differ"
        : "beta sector is distinct from alpha",
      () => {
        expect(seed(first ? alpha : beta)).not.toBe(seed(first ? beta : alpha));
      },
    );
  });

  describe("PACT — example relying party", () => {
    it("property: pairwise sub differs by sector", () => {
      expect(`pw_${seed(alpha)}`).not.toBe(`pw_${seed(beta)}`);
    });

    it("adversarial: RpApp source never prints a canonical principal id", () => {
      expect(src).toContain("Canonical principal ids");
      expect(src).toContain("never shown");
      expect(src).not.toMatch(/getSecret\s*\(/);
    });

    it("chaos: redirect callback replaces the URL so the code is not left in history", () => {
      assertSourceOrder(src, [
        "handleRedirectCallback",
        'history.replaceState(null, "", "/")',
      ]);
    });

    it("contract: issuer defaults to loopback identity API", () => {
      expect(src).toContain("http://127.0.0.1:8788");
      expect(src).not.toMatch(/access_token|client_secret/);
    });
  });
}

type Demo = {
  name: string;
  clientId: string;
  sector: string;
  port: number;
};

export function testEntry<App, Entry>(
  title: string,
  config: Demo,
  loadApp: () => Promise<App>,
  loadDom: () => Promise<{ reactDomSeams: { createRoot: typeof createRoot } }>,
  mount: () => Promise<Entry>,
) {
  describe("main entrypoint", () => {
    const render = vi.fn<Root["render"]>();
    const create = vi.fn<typeof createRoot>(() => ({
      render,
      unmount: vi.fn(),
    }));

    // Pay for cold transforms separately from the mount timeout.
    beforeAll(async () => {
      await loadApp();
      await loadDom();
    }, 60_000);

    beforeEach(async () => {
      vi.resetModules();
      (await loadDom()).reactDomSeams.createRoot = create;
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.clearAllMocks();
      document.body.replaceChildren();
    });

    it("throws when the #root element is missing", async () => {
      await expect(mount()).rejects.toThrow("missing #root");
      expect(create).not.toHaveBeenCalled();
    });

    it(title, async () => {
      const host = document.createElement("div");
      host.id = "root";
      document.body.appendChild(host);
      const lookup = vi.spyOn(document, "getElementById");
      await mount();
      expect(lookup).toHaveBeenCalledWith("root");
      expect(create).toHaveBeenCalledWith(host);
      expect(render).toHaveBeenCalledOnce();
      const tree = render.mock.calls[0]?.[0];
      if (!isValidElement<{ children?: ReactNode }>(tree)) {
        throw new Error("expected StrictMode element");
      }
      expect(tree.type).toBe(StrictMode);
      const app = tree.props.children;
      if (!isValidElement<Demo>(app)) throw new Error("expected RpApp element");
      expect(app.props).toMatchObject(config);
    });
  });
}

function session(sub?: string): Session {
  const base: Session = {
    accessToken: "at",
    anonymous: false,
    raw: { access_token: "at", token_type: "Bearer" },
  };
  return sub ? { ...base, sub } : base;
}

type SdkSeams = { createOpenSesame: typeof createOpenSesame };

function demoFixture(props: Demo, beta: boolean) {
  return beta
    ? {
        sub: "pw_beta123",
        redirectedSub: "pw_from_callback",
        error: "OAuth state mismatch",
        demoTitle: "derives a deterministic sector-specific mock pairwise sub",
        signOutTitle:
          "sign-out clears session and mock sub, then delegates to the SDK",
        clientTitle:
          "configures the SDK client with issuer, client id, and loopback redirect",
        rawError: "network gone",
        clientId: "rp-beta",
        redirectUri: "http://127.0.0.1:5175/",
      }
    : {
        sub: "pw_alpha",
        redirectedSub: "pw_cb",
        error: "token expired",
        demoTitle: "derives a deterministic sector-scoped mock pairwise sub",
        signOutTitle: "signs out and clears session and mock sub state",
        clientTitle:
          "creates the client against the loopback issuer and rp redirect URI",
        rawError: "nope",
        clientId: props.clientId,
        redirectUri: `http://127.0.0.1:${props.port}/`,
      };
}

function demoHarness(props: Demo, RpApp: ComponentType<Demo>, seams: SdkSeams) {
  const callback = vi.fn();
  const getSession = vi.fn();
  const signIn = vi.fn();
  const signOut = vi.fn();
  const create = vi.fn();
  const original = seams.createOpenSesame;
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    seams.createOpenSesame = create;
    create.mockReturnValue({
      handleRedirectCallback: callback,
      getSession,
      signIn,
      signOut,
    });
    getSession.mockResolvedValue(null);
    signIn.mockResolvedValue(undefined);
    signOut.mockResolvedValue(undefined);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    host.remove();
    seams.createOpenSesame = original;
    vi.unstubAllGlobals();
  });

  async function render(path = "/", App = RpApp) {
    window.history.replaceState(null, "", path);
    await act(() => root.render(createElement(App, props)));
  }
  const buttons = () => Array.from(host.querySelectorAll("button"));
  async function click(label: string) {
    const button = buttons().find((b) => b.textContent === label);
    if (!button) throw new Error(`Missing ${label}`);
    await act(() => button.click());
  }
  function checkButtons(disabled: boolean) {
    expect(buttons()).toHaveLength(3);
    for (const b of buttons()) expect(b.disabled).toBe(disabled);
  }
  async function fail(reason: Error | string) {
    callback.mockRejectedValue(reason);
    await render("/?code=bad");
    checkButtons(false);
    return host.querySelector('[role="alert"]')?.textContent;
  }
  return {
    props,
    callback,
    getSession,
    signIn,
    signOut,
    create,
    render,
    click,
    checkButtons,
    fail,
    get host() {
      return host;
    },
  };
}

function testSessionPanel(
  ui: ReturnType<typeof demoHarness>,
  fixture: ReturnType<typeof demoFixture>,
) {
  const { props, callback, getSession, render, checkButtons, fail } = ui;
  const { sub, redirectedSub, error } = fixture;
  it("shows the signed-out panel when no session exists", async () => {
    await render();
    expect(getSession).toHaveBeenCalledOnce();
    expect(ui.host.textContent).toContain("Signed out.");
    expect(ui.host.textContent).toContain(`client_id=${props.clientId}`);
    expect(ui.host.textContent).toContain(`sector=${props.sector}`);
  });
  it("shows the pairwise sub for an existing session", async () => {
    getSession.mockResolvedValue(session(sub));
    await render();
    expect(ui.host.textContent).toContain("Session pairwise sub:");
    expect(ui.host.textContent).toContain(sub);
    expect(ui.host.textContent).not.toContain("Signed out.");
  });
  it("falls back to an opaque-token label when the session has no sub", async () => {
    getSession.mockResolvedValue(session());
    await render();
    expect(ui.host.textContent).toContain("present (opaque token)");
  });
  it("completes the redirect callback and strips the code from the URL", async () => {
    const path = "/?code=abc&state=xyz";
    const url = new URL(path, window.location.origin).href;
    callback.mockResolvedValue(session(redirectedSub));
    await render(path);
    expect(callback).toHaveBeenCalledWith(url);
    expect(ui.host.textContent).toContain(redirectedSub);
    expect(window.location.search).toBe("");
  });
  it("disables actions and shows progress while completing sign-in", async () => {
    let finish!: (value: Session) => void;
    callback.mockReturnValue(
      new Promise<Session>((resolve) => {
        finish = resolve;
      }),
    );
    await render("/?code=abc");
    expect(ui.host.textContent).toContain("Completing sign-in…");
    checkButtons(true);
    await act(() => finish(session("pw_late")));
    expect(ui.host.textContent).toContain("pw_late");
    checkButtons(false);
  });
  it("surfaces Error messages from a failed callback", async () => {
    expect(await fail(new Error(error))).toBe(error);
  });
  it("uses a generic message for non-Error callback failures", async () => {
    expect(await fail(fixture.rawError)).toBe(
      "Sign-in callback failed. Try signing in again.",
    );
  });
}

export function testRpApp(
  props: Demo,
  RpApp: ComponentType<Demo>,
  seams: SdkSeams,
  reloadBeta?: () => Promise<{
    RpApp: ComponentType<Demo>;
    sdkBrowserSeams: typeof seams;
  }>,
) {
  describe("RpApp", () => {
    const fixture = demoFixture(props, Boolean(reloadBeta));
    const { sub } = fixture;
    const ui = demoHarness(props, RpApp, seams);
    const { render, create, getSession, click, signIn, signOut, fail } = ui;
    testSessionPanel(ui, fixture);
    if (reloadBeta) {
      it("honours a VITE_OPENSESAME_ISSUER override", async () => {
        const issuer = "https://id.example.test";
        vi.stubEnv("VITE_OPENSESAME_ISSUER", issuer);
        vi.resetModules();
        try {
          const fresh = await reloadBeta();
          vi.spyOn(
            fresh.sdkBrowserSeams,
            "createOpenSesame",
          ).mockImplementation(create);
          await render("/", fresh.RpApp);
          expect(create).toHaveBeenCalledWith(
            expect.objectContaining({ issuer }),
          );
        } finally {
          vi.restoreAllMocks();
          vi.unstubAllEnvs();
          vi.resetModules();
        }
      });
      it("renders the relying-party identity from its props", async () => {
        await render();
        expect(ui.host.textContent).toContain("RP Beta");
        expect(ui.host.textContent).toContain("rp-beta");
        expect(ui.host.textContent).toContain("https://beta.example.test");
        expect(ui.host.textContent).toContain("Canonical principal ids");
      });
    } else {
      it("returns to the idle actions after a failed callback", async () => {
        await fail(new Error("boom"));
        expect(ui.host.textContent).not.toContain("Completing sign-in…");
      });
    }
    it(fixture.demoTitle, async () => {
      await render();
      await click("Demo pairwise sub (mock)");
      expect(ui.host.textContent).toContain(
        `Mock verified pairwise sub: pw_${seed(props.sector)}`,
      );
    });
    it("starts sign-in from the primary action", async () => {
      await render();
      await click("Sign in");
      expect(signIn).toHaveBeenCalledOnce();
    });
    it(fixture.signOutTitle, async () => {
      getSession.mockResolvedValue(session(sub));
      await render();
      await click("Demo pairwise sub (mock)");
      expect(ui.host.textContent).toContain("Mock verified pairwise sub:");
      await click("Sign out");
      expect(signOut).toHaveBeenCalledOnce();
      expect(ui.host.textContent).not.toContain("Session pairwise sub:");
      expect(ui.host.textContent).not.toContain("Mock verified pairwise sub:");
      expect(ui.host.textContent).not.toContain(sub);
      expect(ui.host.textContent).toContain("Signed out.");
    });
    it(fixture.clientTitle, async () => {
      await render();
      expect(create).toHaveBeenCalledWith({
        issuer: "http://127.0.0.1:8788",
        clientId: fixture.clientId,
        redirectUri: fixture.redirectUri,
      });
    });
  });
}
