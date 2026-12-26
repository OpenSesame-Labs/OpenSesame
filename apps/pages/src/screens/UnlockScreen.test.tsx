import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { PrfCeremonyError } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import { webauthnHostSeams } from "@opensesame/app-core/lib/vault/webauthn-host.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnlockScreen, unlockScreenDependencies } from "./UnlockScreen.js";
import { noButton } from "./unlock-guest.test-support.js";
import {
  ANSWERED,
  FEDERATED_BUTTON,
  UPSTREAM,
  beginSignIn,
  catalogSettled,
  continueAsGuest,
  endSession,
  goFirstRunSignIn,
  installPasskeyCreateStub,
  identifierInput,
  listFederatedProviders,
  lookupOrgByDomain,
  lookupOrgTenant,
  openSignIn,
  passkeySettled,
  requestEmailMagicLink,
  resetUnlockHarness,
  sessionHolder,
  setupHolder,
  submitButton,
  submitIdentifier,
  upstreamHolder,
  userMenuTrigger,
  recoveryProtectorHeader,
  v,
} from "./unlock-screen-harness.js";

beforeEach(resetUnlockHarness);

/** First run, on the sign-in panel a configured provider adds. */
function renderSignIn(): void {
  render(<UnlockScreen />);
  goFirstRunSignIn();
}

describe("UnlockScreen — first run", () => {
  beforeEach(() => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["password"];
    v.preferred = "password";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.create.mockResolvedValue(undefined);
    v.store.createWithPasskey.mockResolvedValue(undefined);
    v.store.createWithPin.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("seals with a passkey without asking for a master password", () => {
    render(<UnlockScreen />);
    expect(
      screen.getByRole("heading", { name: "Create your vault" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create my vault" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Seal with a passkey" }),
    ).toBeNull();
    expect(screen.queryByLabelText(/Master password/)).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
    expect(v.store.create).not.toHaveBeenCalled();
  });

  it("draws no PIN seal when WebAuthn cannot run", () => {
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByLabelText(/^Password$/)).toBeNull();
  });

  it("does not offer a password beside the passkey create", () => {
    render(<UnlockScreen />);
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Type it again")).toBeNull();
    expect(screen.queryByLabelText(/Master password/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Use a password instead" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
  });

  it("never offers a master password or PIN to seal a new vault", () => {
    render(<UnlockScreen />);
    expect(
      screen.getByRole("heading", { name: "Create your vault" }),
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByLabelText(/^Password$/)).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
  });

  it("offers one no-account road, the local seal, on first run", () => {
    renderSignIn();
    expect(
      screen.getByRole("button", { name: "Use without an account" }),
    ).toBeTruthy();
    noButton(/continue as guest/i);
    noButton("Skip to the guest vault");
  });

  it("keeps one guest road on the create page, and none beside an existing vault", () => {
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", {
        name: "Try it without saving",
      }),
    ).toHaveLength(1);
    cleanup();
    v.state.status = "locked";
    render(<UnlockScreen />);
    openSignIn();
    expect(
      screen.queryByRole("button", {
        name: "Try it without saving",
      }),
    ).toBeNull();
  });

  it("offers federated sign-in before it asks for a password (ADR 0033 §4)", () => {
    renderSignIn();
    // Identity first: sign-in is the whole first screen — no master-password
    // field, no seal form, until "Use without an account" is chosen.
    expect(screen.getByRole("button", { name: FEDERATED_BUTTON })).toBeTruthy();
    expect(screen.queryByLabelText(/Master password/)).toBeNull();
  });

  it("starts sign-in at the default upstream and returns to the app root", () => {
    renderSignIn();
    fireEvent.click(screen.getByRole("button", { name: FEDERATED_BUTTON }));
    expect(beginSignIn).toHaveBeenCalledWith(UPSTREAM, {});
    expect(continueAsGuest).not.toHaveBeenCalled();
    expect(v.store.create).not.toHaveBeenCalled();
  });

  it("surfaces a failed sign-in and re-enables the card", async () => {
    beginSignIn.mockRejectedValue(new Error("broker unreachable"));
    renderSignIn();
    const federated = screen.getByRole("button", { name: FEDERATED_BUTTON });
    fireEvent.click(federated);
    await expectInTray("broker unreachable");
    await waitFor(() => expect(federated.hasAttribute("disabled")).toBe(false));
  });

  it("falls back to the single default sign-in when no catalog is published", async () => {
    renderSignIn();
    await catalogSettled();
    expect(listFederatedProviders).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: FEDERATED_BUTTON })).toBeTruthy();
  });

  it("renders one button per published provider", async () => {
    listFederatedProviders.mockResolvedValue([
      { id: "google", label: "Google", kind: "oidc", browserCapable: false },
      { id: "github", label: "GitHub", kind: "oauth2", browserCapable: false },
      { id: "acme", label: "Acme SSO", kind: "oidc", browserCapable: false },
    ]);
    renderSignIn();
    expect(
      await screen.findByRole("button", { name: "Continue with GitHub" }),
    ).toBeTruthy();
    for (const label of ["Google", "GitHub", "Acme SSO"]) {
      expect(
        screen.getAllByRole("button", { name: `Continue with ${label}` }),
      ).toHaveLength(1);
    }
  });

  it("starts a brokered provider against the Identity API with a provider hint", async () => {
    listFederatedProviders.mockResolvedValue([
      { id: "google", label: "Google", kind: "oidc", browserCapable: false },
    ]);
    renderSignIn();
    await screen.findByRole("button", { name: "Continue with Google" });
    await catalogSettled();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    expect(beginSignIn).toHaveBeenCalledWith(
      {
        id: "broker:google",
        issuer: "http://127.0.0.1:18788",
        displayName: "Google",
        accountKind: "Google",
      },
      { providerHint: "google" },
    );
  });

  it("keeps a browser-capable provider on the direct upstream leg", async () => {
    listFederatedProviders.mockResolvedValue([
      {
        id: "shoo",
        label: "Google",
        kind: "oidc",
        browserCapable: true,
      },
    ]);
    renderSignIn();
    await catalogSettled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with Google" }),
    );
    // The compiled trust list decides this, not the catalog: no hint, no broker.
    expect(beginSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "shoo",
        issuer: "https://shoo.dev",
        authorizationEndpoint: "https://shoo.dev/authorize",
        tokenEndpoint: "https://shoo.dev/token",
      }),
      {},
    );
  });

  it("never offers the loopback test account, even when the catalog publishes it", async () => {
    listFederatedProviders.mockResolvedValue([
      {
        id: "mock",
        label: "a local test account",
        kind: "oidc",
        browserCapable: true,
      },
      { id: "google", label: "Google", kind: "oidc", browserCapable: false },
    ]);
    renderSignIn();
    expect(
      await screen.findByRole("button", { name: "Continue with Google" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /test account/i })).toBeNull();
  });

  it("shows no fallback button when the only default upstream is the dev mock", () => {
    upstreamHolder.current = {
      id: "mock",
      displayName: "Local mock IdP",
      issuer: "http://127.0.0.1:9090",
      accountKind: "a test account",
    };
    renderSignIn();
    expect(screen.queryByRole("button", { name: /test account/i })).toBeNull();
    // The bar still offers the real roads: BYO IdP and the overflow menu.
    expect(
      screen.getByRole("button", { name: "Continue with your IdP" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "More sign-in options" }),
    ).toBeTruthy();
  });

  it("starts an OIDC organization method in this browser", async () => {
    lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [
        { kind: "sso", label: "SSO", issuer: "https://idp.acme.example" },
      ],
    });
    renderSignIn();
    submitIdentifier("acme");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with SSO" }),
    );
    expect(lookupOrgTenant).toHaveBeenCalledWith("acme");
    const [upstream, options] = beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toMatchObject({ issuer: "https://idp.acme.example" });
    expect(options).toEqual({
      orgSlug: "acme",
      orgMethod: "sso",
    });
  });

  it("routes an organization method with no browser issuer through the broker", async () => {
    lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      // Native SAML: the server holds the metadata and there is no issuer to
      // redirect to. This must produce a working button, not a broken one.
      authMethods: [{ kind: "saml", label: "SAML", native: true }],
    });
    renderSignIn();
    submitIdentifier("acme");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with SAML" }),
    );
    const [upstream, options] = beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toMatchObject({
      id: "broker:org:acme",
      issuer: "http://127.0.0.1:18788",
    });
    // No org assertion comes back from a brokered leg, so no join is promised —
    // and no returnTo: the return screen lands on the app root by default.
    expect(options).toEqual({});
  });

  it("routes an LDAP organization through the broker rather than asking for the password here", async () => {
    lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [{ kind: "ldap", label: "Directory" }],
    });
    renderSignIn();
    submitIdentifier("acme");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with Directory" }),
    );
    expect(beginSignIn.mock.calls[0]?.[0]).toMatchObject({
      id: "broker:org:acme",
    });
    // A directory password is typed on the hosted login page, where the POST
    // is CSRF-protected and rate-limited — never collected by this static app.
    expect(screen.queryByLabelText("Directory password")).toBeNull();
    expect(screen.queryByLabelText("Directory username")).toBeNull();
  });

  it("says so when an organization has configured nothing", async () => {
    lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [],
    });
    renderSignIn();
    submitIdentifier("acme");
    expect(await screen.findByText(/No sign-in methods/)).toBeTruthy();
  });

  it("surfaces an unknown organization without starting anything", async () => {
    lookupOrgTenant.mockRejectedValue(new Error("No such organization."));
    renderSignIn();
    submitIdentifier("nope");
    await expectInTray("No such organization.");
    expect(beginSignIn).not.toHaveBeenCalled();
  });

  it("resolves a work email to its organization through the one field", async () => {
    lookupOrgByDomain.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [
        { kind: "sso", label: "SSO", issuer: "https://idp.acme.example" },
      ],
    });
    renderSignIn();
    submitIdentifier("ada.lovelace@acme.example");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with SSO" }),
    );
    // Discovery used only the domain; the local part stayed on this device.
    expect(lookupOrgByDomain).toHaveBeenCalledWith("acme.example");
    expect(JSON.stringify(lookupOrgByDomain.mock.calls)).not.toContain(
      "ada.lovelace",
    );
    expect(beginSignIn.mock.calls[0]?.[0]).toMatchObject({
      issuer: "https://idp.acme.example",
    });
  });

  it("routes an unrecognized work-email domain to the hosted page by domain only", async () => {
    renderSignIn();
    submitIdentifier("ada.lovelace@acme.example");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use the hosted sign-in page instead",
      }),
    );
    const [upstream, options] = beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toMatchObject({ id: "broker:realm" });
    expect(options).toEqual({ loginHint: "acme.example" });
    // The local part never leaves this screen.
    expect(JSON.stringify(beginSignIn.mock.calls)).not.toContain(
      "ada.lovelace",
    );
  });

  it("offers the magic link when no organization uses the typed domain", async () => {
    renderSignIn();
    submitIdentifier("ada@example.com");
    // The identifier's fallback state takes over the step — the hub's
    // same-named link disappears once the lookup resolves.
    await screen.findByText(/No organization found/);
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Email me a sign-in link" }),
      ).toHaveLength(1),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Email me a sign-in link" }),
    );
    await waitFor(() =>
      expect(requestEmailMagicLink).toHaveBeenCalledWith("ada@example.com"),
    );
    expect(await screen.findByText(/Check your inbox/)).toBeTruthy();
  });

  it("asks again when the field is neither an address nor a slug", () => {
    renderSignIn();
    submitIdentifier("acme.example");
    expect(inTray("Enter a work email")).toBe(true);
    expect(beginSignIn).not.toHaveBeenCalled();
    expect(lookupOrgTenant).not.toHaveBeenCalled();
    expect(lookupOrgByDomain).not.toHaveBeenCalled();
  });

  it("sends a magic link from the hub to an address the human owns", async () => {
    renderSignIn();
    // The magic link lives behind the bar's ⋯ menu — opening it reveals ONLY
    // the extra roads; picking one opens only that step.
    fireEvent.click(
      screen.getByRole("button", { name: "More sign-in options" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Email me a sign-in link/ }),
    );
    fireEvent.change(screen.getByLabelText("Email me a sign-in link"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send link" }));
    await waitFor(() =>
      expect(requestEmailMagicLink).toHaveBeenCalledWith("ada@example.com"),
    );
    expect(await screen.findByText(/Link sent/)).toBeTruthy();
  });

  it("surfaces a deployment with no email sign-in", async () => {
    requestEmailMagicLink.mockRejectedValue(
      new Error("Email sign-in is not available on this sign-in service."),
    );
    renderSignIn();
    fireEvent.click(
      screen.getByRole("button", { name: "More sign-in options" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Email me a sign-in link/ }),
    );
    fireEvent.change(screen.getByLabelText("Email me a sign-in link"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send link" }));
    await expectInTray("not available");
  });

  it("offers the sign-in entries on an existing vault too", async () => {
    v.state.status = "locked";
    render(<UnlockScreen />);
    // Sign-in lives in the user menu — nothing of it crowds the form.
    expect(screen.queryByLabelText("Email or organization")).toBeNull();
    openSignIn();
    expect(screen.getByLabelText("Email or organization")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Continue with your IdP/ }),
    ).toBeTruthy();
    // The magic link is one of the roads behind the ⋯ menu.
    fireEvent.click(
      screen.getByRole("button", { name: "More sign-in options" }),
    );
    expect(
      screen.getByRole("button", { name: /Email me a sign-in link/ }),
    ).toBeTruthy();
    // No no-account road and no guest tomb sit in this panel.
    noButton("Use without an account");
    noButton("Continue as guest");
    noButton("Skip to the guest vault");
  });

  it("offers the guest tomb beside an existing vault (AGENTS.md §5)", async () => {
    v.state.status = "locked";
    render(<UnlockScreen />);
    // Guest tomb beside a sealed vault. The sealed vault is not touched,
    // and this is not a second "Continue as guest" on the sign-in panel.
    noButton("Continue as guest");
    fireEvent.click(
      screen.getByRole("button", { name: "Skip to the guest vault" }),
    );
    await waitFor(() => expect(continueAsGuest).toHaveBeenCalledTimes(1));
    expect(v.store.destroy).not.toHaveBeenCalled();
  });

  it("keeps the social bar to one row and moves overflow providers behind the ⋯ menu", async () => {
    listFederatedProviders.mockResolvedValue(
      ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => ({
        id,
        label: id.toUpperCase(),
        kind: "oidc" as const,
        browserCapable: false,
      })),
    );
    renderSignIn();
    for (const id of ["P1", "P2", "P3", "P4"]) {
      expect(
        await screen.findByRole("button", { name: `Continue with ${id}` }),
      ).toBeTruthy();
    }
    // P5 and P6 never become a second row — they wait behind the ⋯ menu.
    expect(
      screen.queryByRole("button", { name: "Continue with P5" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "More sign-in options" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue with P5" }));
    await waitFor(() => expect(beginSignIn).toHaveBeenCalledTimes(1));
    expect(beginSignIn.mock.calls[0]?.[1]).toEqual({ providerHint: "p5" });
  });

  it("focuses the identifier field so typing can start immediately", () => {
    renderSignIn();
    expect(document.activeElement).toBe(identifierInput());
  });

  it("does not offer the reset affordance on first run", () => {
    renderSignIn();
    expect(
      screen.queryByRole("button", { name: "Forgotten how to unlock?" }),
    ).toBeNull();
  });
});
describe("UnlockScreen — password unlock", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: { hint: "my usual place" },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["passkey"];
    v.preferred = "passkey";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.unlock.mockResolvedValue(undefined);
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    v.store.recreateWithPasskey.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("keeps unlock as the default and opens sign-in from the user menu", () => {
    render(<UnlockScreen />);
    expect(submitButton()).toBeTruthy();
    expect(screen.queryByRole("button", { name: FEDERATED_BUTTON })).toBeNull();
    openSignIn();
    expect(screen.getByRole("button", { name: FEDERATED_BUTTON })).toBeTruthy();
    expect(document.querySelector(".unlock__form")).toBeNull();
  });

  it("starts the leg from the sign-in panel", async () => {
    render(<UnlockScreen />);
    openSignIn();
    fireEvent.click(screen.getByRole("button", { name: FEDERATED_BUTTON }));
    await waitFor(() => expect(beginSignIn).toHaveBeenCalledTimes(1));
    expect(beginSignIn.mock.calls[0]?.[0]).toEqual(UPSTREAM);
  });

  it("focuses the identifier field when sign-in opens", () => {
    render(<UnlockScreen />);
    expect(screen.queryByLabelText("Email or organization")).toBeNull();
    openSignIn();
    expect(document.activeElement).toBe(identifierInput());
  });

  it("offers sign-out in the user menu when the device already holds a session", () => {
    sessionHolder.current = {
      principalId: "prn_1",
      accessToken: "pst_1",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    render(<UnlockScreen />);
    fireEvent.click(userMenuTrigger());
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it("omits sign-out when there is no session to end", () => {
    render(<UnlockScreen />);
    fireEvent.click(userMenuTrigger());
    expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull();
  });

  it("renders the deployment's catalog on an existing vault", async () => {
    listFederatedProviders.mockResolvedValue([
      { id: "google", label: "Google", kind: "oidc", browserCapable: false },
    ]);
    render(<UnlockScreen />);
    openSignIn();
    expect(
      await screen.findAllByRole("button", { name: "Continue with Google" }),
    ).toHaveLength(1);
  });

  it("renders known providers with their official brand treatment", async () => {
    listFederatedProviders.mockResolvedValue([
      {
        id: "shoo",
        label: "Google",
        kind: "oidc",
        browserCapable: true,
      },
      { id: "github", label: "GitHub", kind: "oauth2", browserCapable: false },
    ]);
    render(<UnlockScreen />);
    openSignIn();
    const google = await screen.findByRole("button", {
      name: "Continue with Google",
    });
    expect(google.className).toContain("signin__provider--google");
    const github = await screen.findByRole("button", {
      name: "Continue with GitHub",
    });
    expect(github.className).toContain("signin__provider--github");
  });

  it("shows the passkey this vault can open, and no password tab", () => {
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { name: "Unlock" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Passkey" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByText(/my usual place/)).toBeNull();
  });

  it("draws no password tab when a password wrap is the only method", async () => {
    installPasskeyCreateStub();
    v.methods = ["password"];
    v.preferred = "password";
    render(<UnlockScreen />);
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Master password")).toBeNull();
    expect(screen.queryByText(/nothing here can open it/)).toBeNull();
    expect(
      screen.getByText(
        "Sealed with a password or PIN. Replacing it destroys this vault on this device.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/OpenSesame now seals/i)).toBeNull();
    expect(screen.queryByText(/old password or PIN cannot open/i)).toBeNull();
    const go = submitButton();
    expect(go.disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Replace vault with passkey" }),
    );
    expect(go.getAttribute("aria-label")).toMatch(/passkey/i);
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() =>
      expect(v.store.recreateWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.destroy).not.toHaveBeenCalled();
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
    expect(v.store.unlockWithPasskey).not.toHaveBeenCalled();
    expect(v.store.unlock).not.toHaveBeenCalled();
  });

  it("surfaces WebAuthn host failure in the tray for a password-only vault", () => {
    v.methods = ["password"];
    v.preferred = "password";
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    render(<UnlockScreen />);
    expect(
      screen.getByText(/Replacing it destroys this vault on this device/),
    ).toBeTruthy();
    expect(screen.queryByText(/only after this device can run/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Replace vault with passkey" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Continue on localhost" }),
    ).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    expect(listNotices().some((n) => n.id === "unlock:passkey-host")).toBe(true);
  });

  it("offers delete when a password-only vault has no passkey host to move to", () => {
    v.methods = ["password"];
    v.preferred = "password";
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: null,
    };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Replace vault with passkey" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete this vault" }));
    expect(v.store.destroy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete vault" }));
    expect(v.store.destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps the passkey-host notice when each host check is a new object", async () => {
    v.methods = ["password"];
    v.preferred = "password";
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    const check = webauthnHostSeams.checkWebauthnHost;
    webauthnHostSeams.checkWebauthnHost = () => ({
      ok: v.host.ok,
      hostname: "10.0.0.8",
      fixUrl: v.host.fixUrl ?? null,
      reason: v.host.reason ?? "",
    });
    try {
      const view = render(<UnlockScreen />);
      await waitFor(() => {
        expect(
          listNotices().filter((notice) => notice.id === "unlock:passkey-host"),
        ).toHaveLength(1);
      });
      const settled = listNotices().find(
        (notice) => notice.id === "unlock:passkey-host",
      );
      view.rerender(<UnlockScreen />);
      view.rerender(<UnlockScreen />);
      expect(
        listNotices().find((notice) => notice.id === "unlock:passkey-host"),
      ).toBe(settled);
    } finally {
      webauthnHostSeams.checkWebauthnHost = check;
    }
  });

  it("stays on the create page instead of a device-key seal", () => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["passkey"];
    render(<UnlockScreen />);
    expect(
      screen.getByRole("heading", { name: "Create your vault" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to start" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
  });

  it("keeps the legacy vault when passkey recreate is dismissed", async () => {
    installPasskeyCreateStub();
    v.store.recreateWithPasskey.mockRejectedValue(
      new PrfCeremonyError(
        "canceled",
        "Passkey was cancelled or timed out. Try again.",
      ),
    );
    v.methods = ["password"];
    v.preferred = "password";
    render(<UnlockScreen />);
    fireEvent.click(
      screen.getByRole("button", { name: "Replace vault with passkey" }),
    );
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.recreateWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.destroy).not.toHaveBeenCalled();
  });

  it("announces the authenticator step before the key when this vault enrolled one", () => {
    v.state = { ...v.state, header: { hint: "x", unlocks: { totp: {} } } };
    render(<UnlockScreen />);
    expect(screen.getByText("1 · Key")).toBeTruthy();
    expect(screen.getByText("2 · Authenticator code")).toBeTruthy();
  });

  it("draws no step rail for a vault without an authenticator code", () => {
    render(<UnlockScreen />);
    expect(screen.queryByText("2 · Authenticator code")).toBeNull();
  });

  it("names the signed-in account in a dropdown and signs out from there", () => {
    sessionHolder.current = {
      principalId: "prn_8f3c",
      accessToken: "pst_1",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    render(<UnlockScreen />);
    // Provisional Identity on personal vault — trigger is the vault slug.
    expect(userMenuTrigger().textContent).toContain("personal");
    fireEvent.click(userMenuTrigger());
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(endSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: FEDERATED_BUTTON })).toBeTruthy();
    expect(screen.getByText("Signed out of this device.")).toBeTruthy();
  });

  it("sign-in from the menu swaps the user and asks the issuer afresh", () => {
    sessionHolder.current = {
      principalId: "prn_8f3c",
      accessToken: "pst_1",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    render(<UnlockScreen />);
    openSignIn();
    expect(endSession).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Signed out. Choose the account to sign in with."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: FEDERATED_BUTTON }));
    expect(beginSignIn).toHaveBeenCalledWith(UPSTREAM, { prompt: "login" });
  });

  it("opens on sign-in after a sign-out from inside the app", () => {
    sessionStore().setItem(
      "opensesame:federation:outcome",
      JSON.stringify({ kind: "signed_out" }),
    );
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: FEDERATED_BUTTON })).toBeTruthy();
  });

  it("opens on sign-in to attach an account, keeping the session", () => {
    sessionStore().setItem(
      "opensesame:federation:outcome",
      JSON.stringify({ kind: "attach" }),
    );
    render(<UnlockScreen />);
    expect(screen.getByText(/Choose an account to attach/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: FEDERATED_BUTTON }));
    expect(beginSignIn).toHaveBeenCalledWith(UPSTREAM, {});
  });

  it("points at localhost when passkeys cannot work on this host", () => {
    v.methods = ["passkey", "password"];
    v.preferred = "passkey";
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    render(<UnlockScreen />);
    // The passkey pane is the default tab, so the host problem is the first
    // thing the screen says.
    expect(screen.getByText(/Passkeys need a DNS hostname/)).toBeTruthy();
    // A button, not an anchor — the same in-place repair the Settings twin
    // uses, so the two surfaces stop disagreeing about how to fix the host.
    const move = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign: move });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue on localhost" }),
    );
    expect(move).toHaveBeenCalledWith("http://localhost:5180/");
    vi.unstubAllGlobals();
  });

  it("warns when the browser offers no persistent storage", () => {
    v.state.durable = false;
    render(<UnlockScreen />);
    expect(screen.getByText(/won’t keep your vault/)).toBeTruthy();
  });

  it("backs out of the reset affordance without destroying", () => {
    render(<UnlockScreen />);
    fireEvent.click(
      screen.getByRole("button", { name: "Forgotten how to unlock?" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(v.store.destroy).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Forgotten how to unlock?" }),
    ).toBeTruthy();
  });

  it("counts down the lockout and disables input", () => {
    v.methods = ["passkey", "pin", "password"];
    v.state.lockedOutUntil = Date.now() + 45_000;
    v.state.failedAttempts = 3;
    render(<UnlockScreen />);
    expect(
      screen.getByText(/3 failed attempts\. Try again in 4[45]s\./),
    ).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    // Method switching is frozen for the countdown too. The user menu stays
    // live so you can still sign in as somebody else.
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    const tab = screen.getByRole("tab", { name: "Passkey" });
    expect(overlapCast<unknown, HTMLButtonElement>(tab).disabled).toBe(true);
  });
});

describe("UnlockScreen — PIN is not an unlock method", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["passkey", "pin"];
    v.preferred = "pin";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.unlockWithPin.mockResolvedValue(undefined);
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    v.store.recreateWithPasskey.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("keeps a passkey road and does not unlock with the PIN", async () => {
    render(<UnlockScreen />);
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("PIN")).toBeNull();
    expect(screen.getByRole("tab", { name: "Passkey" })).toBeTruthy();
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
    expect(v.store.unlock).not.toHaveBeenCalled();
  });

  it("replaces a PIN-only vault with a passkey and does not unseal the PIN", async () => {
    installPasskeyCreateStub();
    v.methods = ["pin"];
    v.preferred = "pin";
    render(<UnlockScreen />);
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("PIN")).toBeNull();
    expect(
      screen.getByText(/Replacing it destroys this vault on this device/),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Replace vault with passkey" }),
    );
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.recreateWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
    expect(v.store.unlock).not.toHaveBeenCalled();
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
  });
});

describe("UnlockScreen — passkey unlock", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.state.header = recoveryProtectorHeader;
    v.methods = ["passkey"];
    v.preferred = "passkey";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
  });

  afterEach(cleanup);

  it("never prompts for a passkey until the button is clicked", async () => {
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    render(<UnlockScreen />);
    expect(
      screen.getByRole("button", { name: "Unlock with passkey" }),
    ).toBeTruthy();
    expect(submitButton().getAttribute("aria-label")).toContain(
      "Unlock with passkey",
    );
    // Page load alone must not open a platform prompt.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(v.store.unlockWithPasskey).not.toHaveBeenCalled();
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPasskey).toHaveBeenCalledTimes(1),
    );
  });

  it("describes WebAuthn failures from the manual prompt", async () => {
    v.store.unlockWithPasskey.mockRejectedValue(
      new Error("The operation was cancelled."),
    );
    render(<UnlockScreen />);
    fireEvent.click(submitButton());
    await expectSaidOnForm("webauthn: The operation was cancelled.");
  });

  it("warns instead of prompting on a host where WebAuthn cannot work", async () => {
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: null,
    };
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    render(<UnlockScreen />);
    expect(screen.getByText(/Passkeys need a DNS hostname/)).toBeTruthy();
    expect(screen.getByText(/Open this app on a DNS hostname/)).toBeTruthy();
    expect(v.store.unlockWithPasskey).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(true);
  });

  it("links to the localhost equivalent when one exists", async () => {
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    render(<UnlockScreen />);
    const move = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign: move });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue on localhost" }),
    );
    expect(move).toHaveBeenCalledWith("http://localhost:5180/");
    expect(v.store.unlockWithPasskey).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("manual submit retries the passkey ceremony", async () => {
    v.store.unlockWithPasskey.mockResolvedValue(undefined);
    render(<UnlockScreen />);
    expect(v.store.unlockWithPasskey).not.toHaveBeenCalled();
    fireEvent.click(submitButton());
    await passkeySettled(1);
    fireEvent.click(submitButton());
    await passkeySettled(2);
  });

  it("switching methods cancels a blocking passkey prompt and frees the form", async () => {
    v.store.unlockWithPasskey.mockImplementation(
      (signal?: AbortSignal) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () =>
            reject(
              new DOMException("The operation was aborted.", "AbortError"),
            ),
          );
        }),
    );
    render(<UnlockScreen />);
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPasskey).toHaveBeenCalledTimes(1),
    );
    // The prompt is pending ("blocking") — another enrolled road stays live.
    const recoveryTab = overlapCast<unknown, HTMLButtonElement>(
      screen.getByRole("tab", { name: "Recovery key" }),
    );
    expect(recoveryTab.disabled).toBe(false);
    fireEvent.click(recoveryTab);
    // The ceremony was aborted, no error surfaced, and the other road works.
    const recovery = screen.getByLabelText("Recovery key");
    await waitFor(() => expect(recovery).toHaveProperty("disabled", false));
    expect(listNotices().filter((n) => n.kind === "status")).toEqual([]);
    expect(submitButton().getAttribute("aria-label")).toContain("recovery");
    fireEvent.change(recovery, { target: { value: "abcd-efgh" } });
    expect(submitButton().disabled).toBe(false);
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
  });

  it("a cancelled passkey prompt never surfaces as an error", async () => {
    v.store.unlockWithPasskey.mockImplementation(
      (signal?: AbortSignal) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () =>
            reject(
              new DOMException("The operation was aborted.", "AbortError"),
            ),
          );
        }),
    );
    render(<UnlockScreen />);
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPasskey).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Recovery key" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Recovery key")).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.queryByText(/^webauthn:/)).toBeNull();
  });
});

describe("UnlockScreen — TOTP step-up", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: true,
    };
    v.methods = ["passkey"];
    v.preferred = "passkey";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.confirmTotp.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("confirms the authenticator code after primary unlock", async () => {
    render(<UnlockScreen />);
    expect(
      screen.getByRole("heading", { name: "Confirm it’s you" }),
    ).toBeTruthy();
    const input = screen.getByLabelText("Authenticator code");
    expect(submitButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "123 456" } });
    expect(input).toHaveProperty("value", "123456");
    await waitFor(() =>
      expect(v.store.confirmTotp).toHaveBeenCalledWith("123456"),
    );
  });

  it("shows TOTP failures", async () => {
    v.store.confirmTotp.mockRejectedValue(new Error("code expired"));
    render(<UnlockScreen />);
    fireEvent.change(screen.getByLabelText("Authenticator code"), {
      target: { value: "123456" },
    });
    await expectSaidOnForm("code expired");
  });

  it("can bail back to the primary unlock methods", () => {
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(v.store.cancelTotpChallenge).toHaveBeenCalledTimes(1);
  });

  it("withholds sign-in while the authenticator code is the question", () => {
    render(<UnlockScreen />);
    expect(screen.queryByRole("button", { name: FEDERATED_BUTTON })).toBeNull();
    expect(screen.queryByLabelText("Email or organization")).toBeNull();
  });
});

/* ── Several vaults on one device (ADR 0089) ─────────────────────────── */

import { vaultsSeams } from "@opensesame/app-core/lib/vaults.js";
import {
  expectInTray,
  expectSaidOnForm,
  inTray,
} from "../components/tray.test-support.js";

describe("UnlockScreen — several vaults on this device", () => {
  const originalDeps = { ...unlockScreenDependencies };
  const originalVaultsSeams = { ...vaultsSeams };
  const switchVault = vi.fn();
  const vaults = [
    {
      id: "personal",
      kind: "personal" as const,
      label: "personal",
      named: true,
      sealedAt: "2026-08-14T10:00:00Z",
      state: "locked" as const,
      sharedKey: false,
    },
    {
      id: "prj_0000-4f2a",
      kind: "project" as const,
      label: "project · 4f2a",
      named: false,
      sealedAt: "2026-08-27T10:00:00Z",
      state: "locked" as const,
      sharedKey: false,
    },
    {
      id: "guest",
      kind: "guest" as const,
      label: "guest",
      named: true,
      sealedAt: null,
      state: "empty" as const,
      sharedKey: false,
    },
  ];

  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    switchVault.mockReset().mockResolvedValue("locked");
    Object.assign(vaultsSeams, {
      switchVault,
      listDeviceVaults: () => vaults,
      deviceHasSeveralVaults: () => true,
    });
    Object.assign(unlockScreenDependencies, {
      deviceHasSeveralVaults: () => true,
      listDeviceVaults: () => vaults,
    });
  });

  afterEach(() => {
    cleanup();
    Object.assign(unlockScreenDependencies, originalDeps);
    Object.assign(vaultsSeams, originalVaultsSeams);
  });

  it("opens on the choice, not on the boot pointer's tomb", async () => {
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { name: "Vaults" })).toBeTruthy();
    expect(screen.getByText("project · 4f2a")).toBeTruthy();
    for (const name of [/^guest/, "Continue as guest"])
      expect(screen.getByRole("button", { name })).toBeTruthy();

    fireEvent.click(screen.getByText("project · 4f2a"));
    await waitFor(() =>
      expect(switchVault).toHaveBeenCalledWith("prj_0000-4f2a"),
    );
    // Picked: its unlock form is next, with the way back in the account menu.
    expect(await screen.findByRole("heading", { name: "Unlock" })).toBeTruthy();
    fireEvent.click(userMenuTrigger());
    expect(screen.getByRole("menuitem", { name: "All vaults" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "personal" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Sign in" })).toBeTruthy();
  });

  it("All vaults in the account menu leads back to the front door", async () => {
    render(<UnlockScreen />);
    fireEvent.click(
      screen.getByText("personal", { selector: ".vault-row__name" }),
    );
    expect(await screen.findByRole("heading", { name: "Unlock" })).toBeTruthy();
    fireEvent.click(userMenuTrigger());
    fireEvent.click(screen.getByRole("menuitem", { name: "All vaults" }));
    expect(screen.getByRole("heading", { name: "Vaults" })).toBeTruthy();
  });

  it("a device with one vault still opens straight on its unlock form", () => {
    Object.assign(unlockScreenDependencies, {
      deviceHasSeveralVaults: () => false,
    });
    Object.assign(vaultsSeams, { deviceHasSeveralVaults: () => false });
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { name: "Unlock" })).toBeTruthy();
    fireEvent.click(userMenuTrigger());
    expect(screen.queryByRole("menuitem", { name: "All vaults" })).toBeNull();
  });
});
