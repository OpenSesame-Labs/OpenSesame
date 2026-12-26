import { storeAuthOutcome } from "@opensesame/app-core/lib/auth-outcome.js";
import { reloadIsHeld } from "@opensesame/app-core/lib/dirty-edit.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
import {
  recoveryQuestionOpen,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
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
import { makeVaultDependencies } from "./setup/apply-configuration.js";
import { UnlockScreen, unlockScreenDependencies } from "./UnlockScreen.js";
import { noButton } from "./unlock-guest.test-support.js";
import { goToMyVaultDependencies } from "./unlock/Notes.js";
import {
  ANSWERED,
  FEDERATED_BUTTON,
  UPSTREAM,
  beginSignIn,
  catalogSettled,
  continueAsGuest,
  endSession,
  identifierInput,
  listFederatedProviders,
  lookupOrgByDomain,
  lookupOrgTenant,
  masterInput,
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
  v,
} from "./unlock-screen-harness.js";

beforeEach(resetUnlockHarness);

/** First run, on the sign-in panel a configured provider adds. */
function renderSignIn(): void {
  storeAuthOutcome({ kind: "attach" });
  render(<UnlockScreen />);
}

describe("UnlockScreen — first run", () => {
  beforeEach(() => {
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

  it("seals with a passkey without asking for a master password", async () => {
      setupHolder.current = ANSWERED;
      render(<UnlockScreen />);
      expect(
        screen.getByRole("heading", { name: "Use a passkey" }),
      ).toBeTruthy();
      expect(screen.getByRole("tab", { name: "Passkey" })).toBeTruthy();
      expect(screen.queryByLabelText(/Master password/)).toBeNull();
      expect(submitButton().getAttribute("aria-label")).toContain(
        "Create vault with passkey",
      );
      expect(v.store.createWithPasskey).not.toHaveBeenCalled();
      expect(submitButton().disabled).toBe(false);
      fireEvent.click(submitButton());
      await waitFor(() =>
        expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
      );
      expect(v.store.create).not.toHaveBeenCalled();
  });

  it("holds an app update until the recovery offer has taken over", async () => {
    setupHolder.current = ANSWERED;
    const loadSetup = makeVaultDependencies.loadSetup;
    const offerRecoveryKey = makeVaultDependencies.offerRecoveryKey;
    let heldAtOffer = false;
    // makeVault reads its own setup seam. An answered record skips feature
    // install, which is what a person who already chose a profile gets.
    makeVaultDependencies.loadSetup = () => setupHolder.current;
    makeVaultDependencies.offerRecoveryKey = () => {
      heldAtOffer = reloadIsHeld();
      const snapshot = vaultStore.getSnapshot();
      const status = vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
        ...snapshot,
        status: "unlocked",
      });
      try {
        offerRecoveryKey();
      } finally {
        status.mockRestore();
      }
    };
    try {
      render(<UnlockScreen />);
      fireEvent.click(submitButton());
      await waitFor(() => {
        expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1);
        expect(heldAtOffer).toBe(true);
      });
      await waitFor(() => expect(recoveryQuestionOpen()).toBe(true));
      settleRecoveryOffer();
      await waitFor(() => {
        expect(recoveryQuestionOpen()).toBe(false);
        expect(reloadIsHeld()).toBe(false);
      });
    } finally {
      makeVaultDependencies.loadSetup = loadSetup;
      makeVaultDependencies.offerRecoveryKey = offerRecoveryKey;
      settleRecoveryOffer();
    }
  });

  it("draws no seal tab when WebAuthn cannot run", () => {
      setupHolder.current = ANSWERED;
      v.host = {
        ok: false,
        reason: "Passkeys need a DNS hostname.",
        fixUrl: "http://localhost:5180/",
      };
      render(<UnlockScreen />);
      expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
      expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it("never offers a master password or PIN to seal a new vault", () => {
      setupHolder.current = ANSWERED;
      render(<UnlockScreen />);
      expect(
        screen.getByRole("heading", { name: "Use a passkey" }),
      ).toBeTruthy();
      expect(screen.getByRole("tab", { name: "Passkey" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
      expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it("warns first when this browser cannot keep a vault", () => {
      setupHolder.current = ANSWERED;
      v.state = { ...v.state, durable: false };
      render(<UnlockScreen />);
      expect(screen.getByText(/won’t keep your vault/)).toBeTruthy();
  });

  it("shows passkey create failures inline and keeps retry available", async () => {
      setupHolder.current = ANSWERED;
      v.store.createWithPasskey.mockRejectedValue(
        new Error("storage quota exceeded"),
      );
      render(<UnlockScreen />);
      fireEvent.click(submitButton());
      await waitFor(() =>
        expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
      );
      await expectSaidOnForm("storage quota exceeded");
      expect(submitButton().disabled).toBe(false);
      expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
  });

  it("lands the profile picker with Default preselected after Set up your own", () => {
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Set up your own" }));
    const lead = screen.getByRole("button", { name: /^Default$/ });
    expect(document.activeElement).toBe(lead);
    expect(lead.className).toContain("road--lead");
    expect(screen.getByRole("button", { name: /^Minimal$/ }).className).toContain(
      "road--advanced",
    );
  });

  it("offers Use without an account on the sign-in road", () => {
    renderSignIn();
    expect(
      screen.getByRole("button", { name: "Use without an account" }),
    ).toBeTruthy();
    noButton(/continue as guest/i);
    noButton("Skip to the guest vault");
  });

  it("makes one vault for two quick passkey seal presses", async () => {
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    const button = submitButton();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
    );
  });

  it("points at the vault another tab made during passkey seal", async () => {
    setupHolder.current = ANSWERED;
    const original = { ...goToMyVaultDependencies };
    const reload = vi.fn();
    Object.assign(goToMyVaultDependencies, { reload });
    try {
      v.store.createWithPasskey.mockRejectedValueOnce(
        new Error(
          "A vault already exists in this scope. Unlock it before continuing.",
        ),
      );
      render(<UnlockScreen />);
      fireEvent.click(submitButton());
      await waitFor(() =>
        expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
      );
      const go = await screen.findByRole("button", { name: "Go to my vault" });
      await expectSaidOnForm(/already made a vault/);
      fireEvent.click(go);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(goToMyVaultDependencies, original);
    }
  });

  it("drops the guest link on the local-only road and beside an existing vault", () => {
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", {
        name: "Try it without saving",
      }),
    ).toBeNull();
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
    v.methods = ["password"];
    v.preferred = "password";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.unlock.mockResolvedValue(undefined);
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

  it("shows the stored reminder and exactly the challenges this vault enrolled", () => {
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { name: "Unlock" })).toBeTruthy();
    // Only what the header on disk says is enrolled: a PIN tab for a vault
    // with no PIN was a challenge that could only fail.
    expect(screen.getByRole("tab", { name: "Password" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull();
    expect(screen.getByText(/my usual place/)).toBeTruthy();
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

  it("unlocks with the typed password and clears the field", async () => {
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    const master = masterInput();
    expect(submitButton().disabled).toBe(true);
    fireEvent.change(master, { target: { value: "open sesame" } });
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlock).toHaveBeenCalledWith("open sesame"),
    );
    await waitFor(() => expect(master.value).toBe(""));
  });

  it("shows unlock failures and clears the field", async () => {
    v.store.unlock.mockRejectedValue(new Error("wrong password"));
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    const master = masterInput();
    fireEvent.change(master, { target: { value: "nope" } });
    fireEvent.click(submitButton());
    await expectSaidOnForm("wrong password");
    expect(master.value).toBe("");
  });

  it("translates WebAuthn-flavoured errors into remediation text", async () => {
    v.store.unlock.mockRejectedValue(
      new Error("SecurityError: invalid domain"),
    );
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    fireEvent.change(masterInput(), { target: { value: "nope" } });
    fireEvent.click(submitButton());
    await expectSaidOnForm("webauthn: SecurityError: invalid domain");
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
    for (const name of ["Passkey", "PIN", "Password"]) {
      const tab = screen.getByRole("tab", { name });
      expect(overlapCast<unknown, HTMLButtonElement>(tab).disabled).toBe(true);
    }
  });
});

describe("UnlockScreen — PIN unlock", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["password", "pin"];
    v.preferred = "password";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.unlockWithPin.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("switches to the PIN tab and unlocks with the PIN", async () => {
    render(<UnlockScreen />);
    const tab = screen.getByRole("tab", { name: "PIN" });
    expect(tab.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(tab);
    expect(tab.getAttribute("aria-selected")).toBe("true");

    const pin = overlapCast<unknown, HTMLInputElement>(
      screen.getByLabelText("PIN"),
    );
    fireEvent.change(pin, { target: { value: "123" } });
    expect(submitButton().disabled).toBe(true);
    fireEvent.change(pin, { target: { value: "12345678" } });
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPin).toHaveBeenCalledWith("12345678"),
    );
    await waitFor(() => expect(pin.value).toBe(""));
  });

  it("shows PIN failures", async () => {
    v.store.unlockWithPin.mockRejectedValue(new Error("bad PIN"));
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "PIN" }));
    fireEvent.change(screen.getByLabelText("PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(submitButton());
    await expectSaidOnForm("bad PIN");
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
    v.methods = ["passkey", "password"];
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
    // The prompt is pending ("blocking") — the Password tab must still be live.
    const passwordTab = overlapCast<unknown, HTMLButtonElement>(
      screen.getByRole("tab", {
        name: /Password/,
      }),
    );
    expect(passwordTab.disabled).toBe(false);
    fireEvent.click(passwordTab);
    // The ceremony was aborted, no error surfaced, and the password form works.
    await waitFor(() => expect(masterInput().disabled).toBe(false));
    expect(listNotices().filter((n) => n.kind === "status")).toEqual([]);
    expect(submitButton().getAttribute("aria-label")).toContain("Unlock");
    fireEvent.change(masterInput(), { target: { value: "hunter2" } });
    expect(submitButton().disabled).toBe(false);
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
    fireEvent.click(screen.getByRole("tab", { name: /Password/ }));
    await waitFor(() => expect(masterInput().disabled).toBe(false));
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
    v.methods = ["password"];
    v.preferred = "password";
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
