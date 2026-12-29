import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
/** @vitest-environment jsdom */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

const fed = vi.hoisted(() => ({
  beginSignIn: vi.fn(),
  clearSession: vi.fn(),
  loadSession: vi.fn(),
}));

import { federationSeams } from "@opensesame/app-core/lib/federation.js";

const originalFederationSeams = { ...federationSeams };
Object.assign(federationSeams, {
  defaultUpstream: () => ({ displayName: "MockHub", accountKind: "GitHub" }),
  displayName: () => "Alice",
  beginSignIn: fed.beginSignIn,
  clearSession: fed.clearSession,
  loadSession: fed.loadSession,
});
afterAll(() => Object.assign(federationSeams, originalFederationSeams));

import { siteBrokerSeams } from "@opensesame/app-core/lib/site-broker.js";

const originalSiteBrokerSeams = { ...siteBrokerSeams };
Object.assign(siteBrokerSeams, {
  deliverToRp: vi.fn(originalSiteBrokerSeams.deliverToRp),
});
afterAll(() => Object.assign(siteBrokerSeams, originalSiteBrokerSeams));

import { FederationError } from "@opensesame/app-core/lib/federation.js";
import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { scopedKey } from "@opensesame/app-core/lib/projects.js";
import {
  loadSettings,
  saveSettings,
} from "@opensesame/app-core/lib/settings.js";
import { chosenUpstream } from "@opensesame/app-core/lib/setup.js";
import {
  CONSENTS_KEY,
  POLICY_KEY,
  addDomainRule,
  approveConsent,
  consentFor,
} from "@opensesame/app-core/lib/site-broker.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { inTray } from "../components/tray.test-support.js";
import { BrokerAuthorize } from "./BrokerAuthorize.js";

const mockedDeliver = vi.mocked(siteBrokerSeams.deliverToRp);

const ORIGIN = "http://localhost:5173";
const STATE = "state-with-plenty-of-entropy-123456";

const IDENTITY = {
  issuer: "https://idp.example",
  upstreamId: "up_1",
  idToken: "id.token.here",
  pairwiseSub: "sub_1",
  audience: "aud_1",
  jwksUri: "https://idp.example/jwks.json",
  expiresAt: Date.now() + 3_600_000,
  name: "Alice",
};

function renderBroker(search = "") {
  return render(
    <MemoryRouter initialEntries={[`/broker/authorize${search}`]}>
      <BrokerAuthorize />
    </MemoryRouter>,
  );
}

function validSearch(scope = "openid profile"): string {
  const params = new URLSearchParams({
    client_id: `origin:${ORIGIN}`,
    origin: ORIGIN,
    state: STATE,
    scope,
    profile: "pages_passthrough_loopback",
  });
  return `?${params.toString()}`;
}

describe("BrokerAuthorize", () => {
  beforeEach(() => {
    kvDelete(scopedKey(CONSENTS_KEY));
    kvDelete(scopedKey(POLICY_KEY));
    fed.beginSignIn.mockReset();
    fed.clearSession.mockReset();
    fed.loadSession.mockReset();
    mockedDeliver.mockReset();
    mockedDeliver.mockReturnValue("none");
  });

  afterEach(() => {
    cleanup();
  });

  it("rejects requests missing the required parameters", async () => {
    renderBroker("?client_id=origin:x");
    await waitFor(() =>
      expect(inTray("Nothing was shared. Go back to the site")).toBe(true),
    );
    expect(listNotices().map((n) => n.title)).toContain("Invalid request");
    expect(screen.getByText(/Nothing was shared/)).toBeTruthy();
  });

  it("rejects a client_id that does not match the origin", async () => {
    const params = new URLSearchParams({
      client_id: "origin:https://other.example.com",
      profile: "pages_passthrough_loopback",
      origin: ORIGIN,
      state: STATE,
    });
    renderBroker(`?${params.toString()}`);
    await waitFor(() => expect(inTray("Nothing was shared")).toBe(true));
    expect(inTray("origin_mismatch")).toBe(false);
  });

  it("blocks origins denied by the domain policy and informs the site", async () => {
    addDomainRule("localhost:5173", "blacklist");
    renderBroker(validSearch());
    await waitFor(() => expect(inTray("Your rules block sign-in")).toBe(true));
    expect(listNotices().map((n) => n.title)).toContain("Site blocked");
    expect(screen.getByText(/Your rules block sign-in/)).toBeTruthy();
    expect(mockedDeliver).toHaveBeenCalledTimes(1);
    const [message, targetOrigin] = mockedDeliver.mock.calls[0] ?? [];
    expect(message).toMatchObject({
      type: "opensesame:signin",
      error: "registration_required",
      state: STATE,
    });
    expect(targetOrigin).toBe(ORIGIN);
  });

  it("asks for sign-in when there is no federation session", async () => {
    fed.loadSession.mockReturnValue(null);
    renderBroker(validSearch());
    expect(await screen.findByText("Sign in first")).toBeTruthy();
    expect(screen.getByText(ORIGIN)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Continue with GitHub" }),
    ).toBeTruthy();
  });

  it("begins upstream sign-in, adding the openid scope when absent", async () => {
    fed.loadSession.mockReturnValue(null);
    fed.beginSignIn.mockReturnValue(new Promise(() => {}));
    renderBroker(validSearch("profile"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with GitHub" }),
    );
    await screen.findByText("Opening sign-in…");
    expect(fed.beginSignIn).toHaveBeenCalledTimes(1);
    const [upstream, options] = fed.beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toEqual({ displayName: "MockHub", accountKind: "GitHub" });
    expect(options.scope).toBe("openid profile");
    expect(options.returnTo).toContain("/broker/authorize?");
    expect(options.returnTo).toContain(encodeURIComponent(ORIGIN));
  });

  it("keeps to the broker its sites accept, whatever provider the vault uses", async () => {
    const before = loadSettings();
    onTestFinished(() => saveSettings(before));
    const issuer = "https://id.example.com";
    const own = {
      providerId: "own",
      label: "Mine",
      issuer,
      clientId: "client",
    };
    saveSettings({
      ...before,
      signIn: { builtin: false, providers: [own] },
    });
    expect(chosenUpstream()?.issuer).toBe(issuer);
    fed.loadSession.mockReturnValue(null);
    fed.beginSignIn.mockResolvedValue(undefined);
    renderBroker(validSearch());
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with GitHub" }),
    );
    expect(fed.beginSignIn.mock.calls[0]?.[0]).toEqual({
      displayName: "MockHub",
      accountKind: "GitHub",
    });
  });

  it("reports a failed upstream redirect", async () => {
    fed.loadSession.mockReturnValue(null);
    fed.beginSignIn.mockRejectedValue(
      new FederationError("discovery_failed", "Could not reach the IdP."),
    );
    renderBroker(validSearch());
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with GitHub" }),
    );
    expect(await screen.findByText(/Couldn’t open sign-in/)).toBeTruthy();
    expect(inTray("Couldn’t open sign-in")).toBe(true);
    expect(inTray("IdP")).toBe(false);
    expect(listNotices().map((n) => n.title)).toContain("Sign-in failed");
  });

  it("shows the consent card for a new origin and releases on approval", async () => {
    fed.loadSession.mockReturnValue(IDENTITY);
    mockedDeliver.mockReturnValue("postMessage");
    renderBroker(validSearch());

    expect(await screen.findByText("Allow this site?")).toBeTruthy();
    expect(screen.getByText("Alice")).toBeTruthy();
    expect(screen.getByText(ORIGIN)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(
      await screen.findByText("Sent to the site. You can close this window."),
    ).toBeTruthy();

    // The consent is remembered and the assertion went only to the RP origin.
    expect(consentFor(ORIGIN)).not.toBeNull();
    const [message, targetOrigin] = mockedDeliver.mock.calls[0] ?? [];
    expect(message).toMatchObject({
      type: "opensesame:signin",
      state: STATE,
      id_token: "id.token.here",
    });
    expect(targetOrigin).toBe(ORIGIN);
  });

  it("keeps a seat for the help key in the header, away from the consent card (ADR 0166)", async () => {
    fed.loadSession.mockReturnValue(IDENTITY);
    const { container } = renderBroker(validSearch());
    await screen.findByText("Allow this site?");
    const seat = container.querySelector(".broker__head .gate-seat");
    expect(seat).not.toBeNull();
    expect(container.querySelector(".broker__card")?.contains(seat)).toBe(
      false,
    );
    // The card is what the tutorial points at; it is the screen's one control.
    expect(resolveGuideTargetElement("broker.consent")).toBe(
      container.querySelector(".broker__main"),
    );
  });

  it("denies the origin and tells the user the window can close", async () => {
    fed.loadSession.mockReturnValue(IDENTITY);
    renderBroker(validSearch());
    fireEvent.click(await screen.findByRole("button", { name: "Don’t allow" }));
    expect(
      await screen.findByText("Denied. You can close this window."),
    ).toBeTruthy();
    const [message] = mockedDeliver.mock.calls[0] ?? [];
    expect(message).toMatchObject({
      type: "opensesame:signin",
      error: "consent_denied",
      state: STATE,
    });
    expect(consentFor(ORIGIN)).toBeNull();
  });

  it("lets the user switch accounts from the consent card", async () => {
    fed.loadSession.mockReturnValue(IDENTITY);
    renderBroker(validSearch());
    fireEvent.click(
      await screen.findByRole("button", { name: "Use a different account" }),
    );
    expect(fed.clearSession).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Sign in first")).toBeTruthy();
  });

  it("auto-releases without a consent prompt when a covering consent exists", async () => {
    approveConsent(ORIGIN, "openid profile");
    fed.loadSession.mockReturnValue(IDENTITY);
    mockedDeliver.mockReturnValue("postMessage");
    renderBroker(validSearch());
    expect(
      await screen.findByText("Sent to the site. You can close this window."),
    ).toBeTruthy();
    expect(screen.queryByText("Allow this site?")).toBeNull();
  });

  it("names all the assertion carries, not only what the site asked for", async () => {
    const claims = btoa(JSON.stringify({ sub: "1", email: "a@b.example" }));
    const rich = {
      ...IDENTITY,
      idToken: `e30.${claims.replace(/=/g, "")}.c2ln`,
    };
    // Agreed to when the sign-in carried nothing but who it was.
    approveConsent(ORIGIN, "openid");
    fed.loadSession.mockReturnValue(rich);
    renderBroker(validSearch("openid"));
    expect(await screen.findByText("your email address")).toBeTruthy();
    expect(mockedDeliver).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(consentFor(ORIGIN)?.scopes).toEqual(["openid", "email"]);
  });

  it("says so when the site window is unreachable", async () => {
    fed.loadSession.mockReturnValue(IDENTITY);
    mockedDeliver.mockReturnValue("none");
    renderBroker(validSearch());
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    expect(
      await screen.findByText(/Could not reach the site window/),
    ).toBeTruthy();
  });

  it("releases only once even if the phase re-renders", async () => {
    approveConsent(ORIGIN, "openid profile");
    fed.loadSession.mockReturnValue(IDENTITY);
    mockedDeliver.mockReturnValue("postMessage");
    renderBroker(validSearch());
    await screen.findByText("Sent to the site. You can close this window.");
    await waitFor(() => expect(mockedDeliver).toHaveBeenCalledTimes(1));
  });
});
