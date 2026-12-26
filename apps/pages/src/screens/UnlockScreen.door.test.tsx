import { storeAuthOutcome } from "@opensesame/app-core/lib/auth-outcome.js";
import type { CapturedInvite } from "@opensesame/app-core/lib/join/invite.js";
/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { joinRoadDependencies } from "./join/JoinRoad.js";
import { UnlockScreen, unlockScreenDependencies } from "./UnlockScreen.js";
import {
  ANSWERED,
  completeSetup,
  identityBaseHolder,
  resetUnlockHarness,
  setupHolder,
  submitButton,
  userMenuTrigger,
  v,
  waysInHolder,
} from "./unlock-screen-harness.js";

beforeEach(resetUnlockHarness);

// The front door and the two optional ceremonies it opens (ADR 0090, ADR
// 0115): what a device nobody has set up shows first, how setup and join are
// reached and handed back from, and what an answered record retires.

describe("UnlockScreen — setup is optional (ADR 0090)", () => {
  afterEach(cleanup);

  function fresh() {
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
  }

  it("opens on the front door on a fresh device, with guest one press away and no sign-in", () => {
    fresh();
    render(<UnlockScreen />);

    expect(
      screen.getByRole("button", { name: "Set up your own" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join a session" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Try it without saving" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Type it again")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Create my vault" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Continue with Google" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Email or organization")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Unlock" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Set up your own" }),
    );
  });

  it("opens on the passkey seal once setup is answered", () => {
    fresh();
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Use a passkey",
    );
    expect(
      screen.getByRole("button", { name: "Create vault with passkey" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Deployment setup" }),
    ).toBeNull();
  });

  it("reaches deployment setup from the front door and hands back to the passkey seal", () => {
    fresh();
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Set up your own" }));
    // The choice comes first (ADR 0154). Custom opens the ceremony, whose
    // one fixed tab asks what this installation may load before anything
    // optional is configured (ADR 0130).
    expect(screen.getByRole("button", { name: /^Minimal$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Custom$/ }));
    expect(
      screen.getByRole("tab", { selected: true }).textContent?.trim(),
    ).toBe("capabilities");
    expect(
      screen.getAllByRole("tab").map((tab) => tab.textContent?.trim()),
    ).toContain("connectors");
    // One tap after that: the brokered road needs nothing typed.
    fireEvent.click(screen.getByRole("button", { name: "Finish setup" }));

    return waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Use a passkey",
      ),
    );
  });

  it("backs out of setup without recording anything", () => {
    fresh();
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Set up your own" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.getByRole("button", { name: "Set up your own" }),
    ).toBeTruthy();
    expect(completeSetup).not.toHaveBeenCalled();
  });

  it("offers only passkey create on first run, never a PIN seal tab", () => {
    fresh();
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    // The method tabs are the Passkey tab alone. The keys beside it choose
    // which authenticator holds the new passkey; they are not a second road.
    const methods = screen.getByRole("tablist", { name: "Unlock method" });
    expect(
      within(methods)
        .getAllByRole("tab")
        .map((tab) => tab.textContent?.trim()),
    ).toEqual(["Passkey"]);
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
  });

  it("never draws a password vault-create form on the passkey seal", () => {
    fresh();
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Use a passkey",
    );
    expect(screen.queryByLabelText("Type it again")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Create my vault" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Use a password instead" }),
    ).toBeNull();
  });

  it("offers no sign-in where no provider is set up", () => {
    fresh();
    identityBaseHolder.current = "";
    waysInHolder.current = { builtin: false, providers: [] };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Sign in instead" }),
    ).toBeNull();
  });

  it("withholds the user menu while nothing is sealed on this device", () => {
    fresh();
    render(<UnlockScreen />);
    expect(screen.queryByRole("button", { name: /Signed in as / })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Unlock" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Sign in" })).toBeNull();
  });

  it("names who locked the vault in a dropdown, with no Sign in tab", () => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    render(<UnlockScreen />);
    expect(userMenuTrigger()).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Unlock" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Sign in" })).toBeNull();
    expect(submitButton()).toBeTruthy();
  });

  it("withholds deployment setup until the vault is unlocked", () => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Deployment setup" }),
    ).toBeNull();
    expect(screen.queryByText("127.0.0.1:18788")).toBeNull();
  });

  it("offers the setup road when setup left no way in at all", () => {
    fresh();
    setupHolder.current = { ...ANSWERED, ways: [] };
    identityBaseHolder.current = "";
    waysInHolder.current = { builtin: false, providers: [] };
    // Signing out asks for sign-in, which is the one way to reach it here.
    storeAuthOutcome({ kind: "signed_out" });
    render(<UnlockScreen />);
    expect(screen.getByText(/No sign-in provider is set up/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Set up a sign-in provider" }),
    );
    expect(
      screen.getByRole("tab", { selected: true }).textContent?.trim(),
    ).toBe("identity");
  });

  it("says nothing about identity on a deployment that has one", () => {
    fresh();
    render(<UnlockScreen />);
    expect(screen.queryByText(/No sign-in provider is set up/)).toBeNull();
  });

  it("says nothing where the ways in need no identity service", () => {
    // The old line was "no identity service", and it read as broken on a
    // deployment whose Google button worked fine (ADR 0078). A provider the
    // operator brought runs in this browser and needs no service at all.
    fresh();
    identityBaseHolder.current = "";
    waysInHolder.current = {
      builtin: false,
      providers: [
        {
          providerId: "google",
          issuer: "https://accounts.google.com",
          clientId: "google-client.apps",
          label: "Google",
        },
      ],
    };
    render(<UnlockScreen />);
    expect(screen.queryByText(/No sign-in provider is set up/)).toBeNull();
  });
});

describe("UnlockScreen — joining a session (ADR 0136)", () => {
  const original = { ...joinRoadDependencies };
  afterEach(() => {
    cleanup();
    Object.assign(joinRoadDependencies, original);
  });

  function fresh() {
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
  }

  it("offers the join road beside setup on every deployment, opening the live join's consent", () => {
    fresh();
    render(
      <MemoryRouter>
        <UnlockScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Join a session" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Join a session" }),
    ).toBeTruthy();
    // The plan has not resolved in this harness: the gate waits for it
    // rather than calling the capability refused (the consent review itself
    // runs in the browser, `verify:live-join`).
    expect(screen.getByRole("img", { name: "Opening…" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.getByRole("button", { name: "Set up your own" }),
    ).toBeTruthy();
    expect(completeSetup).not.toHaveBeenCalled();
  });

  it("opens the join ceremony by itself when an invite link arrived", () => {
    // Locked, with a vault: an invite still opens join, because the link is
    // the request (ADR 0090 §2) — not a front-door road only.
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    const captured: CapturedInvite = {
      kind: "invite",
      invite: { token: `osc_dlg_x.${"a".repeat(43)}`, endpoint: null },
    };
    let held: CapturedInvite | null = captured;
    joinRoadDependencies.takeCapturedInvite = () => {
      const taken = held;
      held = null;
      return taken;
    };
    render(<UnlockScreen />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Join a session" }),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Invite link").value).toBe(
      captured.invite.token,
    );
  });

  it("keeps join after a vault exists, even when setup is answered", () => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    setupHolder.current = ANSWERED;
    const deps = { ...unlockScreenDependencies };
    unlockScreenDependencies.deviceHasSeveralVaults = () => false;
    try {
      render(
        <MemoryRouter>
          <UnlockScreen />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Join a session" }));
      expect(
        screen.getByRole("heading", { level: 1, name: "Join a session" }),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Unlock",
      );
    } finally {
      Object.assign(unlockScreenDependencies, deps);
    }
  });

  it("keeps join on the create page after setup is answered", () => {
    fresh();
    setupHolder.current = ANSWERED;
    render(
      <MemoryRouter>
        <UnlockScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Join a session" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Join a session" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Use a passkey",
    );
  });
});
