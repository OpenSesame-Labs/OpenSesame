import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identityHookSeams } from "../bindings/identity.js";

const orgs = vi.hoisted(() => ({
  lookupOrgTenant: vi.fn(),
  listOrgMemberships: vi.fn(),
  joinOrgTenant: vi.fn(),
}));

import { orgSeams } from "@opensesame/app-core/lib/orgs.js";

Object.assign(orgSeams, {
  lookupOrgTenant: orgs.lookupOrgTenant,
  listOrgMemberships: orgs.listOrgMemberships,
  joinOrgTenant: orgs.joinOrgTenant,
});

import { identitySeams } from "@opensesame/app-core/lib/identity.js";

Object.assign(identitySeams, {
  currentSession: () => null,
  connectProvisional: vi.fn(),
  identityBase: () => "http://127.0.0.1:18788",
});
Object.assign(identityHookSeams, {
  useIdentitySession: () => null,
});

import { federationSeams } from "@opensesame/app-core/lib/federation.js";

const beginSignIn = vi.fn();
federationSeams.beginSignIn = beginSignIn;

import {
  GUEST_PROFILE_ID,
  setActiveOrgProfileId,
} from "@opensesame/app-core/lib/orgs.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { AccountSwitcher } from "./AccountSwitcher.js";
import { ContextMenuLayer } from "./context-menu/ContextMenuLayer.js";

function renderSwitcher() {
  return render(
    <MemoryRouter>
      <AccountSwitcher />
    </MemoryRouter>,
  );
}

function openMenu() {
  const toggle = document.querySelector(".account-switcher .prompt__seg");
  if (!toggle) throw new Error("account switcher toggle not rendered");
  fireEvent.click(toggle);
}

function typeOrganization(slug: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add organization" }));
  fireEvent.change(screen.getByLabelText("Organization slug"), {
    target: { value: slug },
  });
}

describe("AccountSwitcher", () => {
  beforeEach(() => {
    sessionStorage.clear();
    setActiveOrgProfileId(GUEST_PROFILE_ID);
    orgs.lookupOrgTenant.mockReset();
    orgs.listOrgMemberships.mockReset();
    orgs.joinOrgTenant.mockReset();
    beginSignIn.mockReset();
    identityHookSeams.useIdentitySession = () => null;
    identitySeams.currentSession = () => null;
    orgs.listOrgMemberships.mockResolvedValue([]);
  });

  afterEach(cleanup);

  it.each(["opener", "popup"] as const)(
    "Escape from the %s closes only the switcher and restores its opener",
    (source) => {
      const outerEscape = vi.fn();
      render(
        // biome-ignore lint/a11y/noStaticElementInteractions: observes bubbling to an ancestor, not an interactive control
        <div onKeyDown={outerEscape}>
          <MemoryRouter>
            <AccountSwitcher />
          </MemoryRouter>
        </div>,
      );
      const opener = screen.getByTitle("Switch account");
      opener.focus();
      fireEvent.click(opener);
      const menu = within(screen.getByLabelText("Accounts"));
      const target =
        source === "opener" ? opener : menu.getAllByRole("button")[0];
      target?.focus();
      fireEvent.keyDown(target ?? opener, { key: "Escape" });
      expect(screen.queryByLabelText("Accounts")).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(outerEscape).not.toHaveBeenCalled();
      fireEvent.keyDown(opener, { key: "Escape" });
      expect(outerEscape).toHaveBeenCalledTimes(1);
    },
  );

  it("shows guest for an anonymous session and lets them add an organization", async () => {
    renderSwitcher();
    expect(screen.queryByText("Accounts")).toBeNull();
    openMenu();
    expect(screen.getByText("Accounts")).toBeTruthy();
    const guestItem = screen
      .getAllByRole("button", { name: /^guest(-[1-9]\d*)?$/ })
      .find((el) => el.className.includes("account-switcher__item"));
    expect(guestItem).toBeTruthy();
    typeOrganization("acme");
    orgs.lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [
        { kind: "sso", label: "SSO", issuer: "http://127.0.0.1:9090" },
        {
          kind: "saml",
          label: "SAML",
          issuer: "http://127.0.0.1:8080/realms/acme",
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Continue with SSO" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Continue with SAML" }),
    ).toBeTruthy();
  });

  it("starts SSO after minting a guest principal", async () => {
    identitySeams.connectProvisional = vi.fn(async () => ({
      principalId: "prn_guest",
      accessToken: "tok",
      issuerOrigin: "http://127.0.0.1:18788",
    }));
    beginSignIn.mockResolvedValue(undefined);
    renderSwitcher();
    openMenu();
    typeOrganization("acme");
    orgs.lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [
        { kind: "sso", label: "SSO", issuer: "http://127.0.0.1:9090" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    await screen.findByRole("button", { name: "Continue with SSO" });
    fireEvent.click(screen.getByRole("button", { name: "Continue with SSO" }));
    await waitFor(() => expect(beginSignIn).toHaveBeenCalledTimes(1));
    expect(identitySeams.connectProvisional).toHaveBeenCalled();
    const [upstream, options] = beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toMatchObject({
      issuer: "http://127.0.0.1:9090",
      accountKind: "SSO",
    });
    expect(options).toMatchObject({ orgSlug: "acme", orgMethod: "sso" });
  });

  it("brokers a native-SAML method instead of breaking on its missing issuer", async () => {
    identitySeams.connectProvisional = vi.fn(async () => ({
      principalId: "prn_guest",
      accessToken: "tok",
      issuerOrigin: "http://127.0.0.1:18788",
    }));
    beginSignIn.mockResolvedValue(undefined);
    renderSwitcher();
    openMenu();
    typeOrganization("acme");
    orgs.lookupOrgTenant.mockResolvedValue({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      // Native SAML runs server-side; there is no issuer for this tab.
      authMethods: [{ kind: "saml", label: "SAML", native: true }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with SAML" }),
    );
    await waitFor(() => expect(beginSignIn).toHaveBeenCalledTimes(1));
    const [upstream, options] = beginSignIn.mock.calls[0] ?? [];
    expect(upstream).toMatchObject({
      id: "broker:org:acme",
      issuer: "http://127.0.0.1:18788",
    });
    // No org assertion comes back from a brokered leg, so no join is promised.
    expect(options).not.toHaveProperty("orgSlug");
  });

  it("lists org memberships for a connected guest", async () => {
    identityHookSeams.useIdentitySession = () => ({
      principalId: "prn_guest",
      accessToken: "tok",
      issuerOrigin: "http://127.0.0.1:18788",
    });
    orgs.listOrgMemberships.mockResolvedValue([
      {
        id: "org:acme",
        slug: "acme",
        displayName: "Acme",
        role: "member",
        state: "active",
      },
    ]);
    renderSwitcher();
    openMenu();
    expect(await screen.findByRole("button", { name: "Acme" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Acme" }));
    expect(screen.queryByText("Accounts")).toBeNull();
    expect(screen.getByRole("button", { name: /Acme/ })).toBeTruthy();
  });

  it("explains a tenant with no login methods", async () => {
    renderSwitcher();
    openMenu();
    typeOrganization("empty");
    orgs.lookupOrgTenant.mockResolvedValue({
      slug: "empty",
      displayName: "Empty Co",
      state: "active",
      authMethods: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("No sign-in methods.")).toBeTruthy();
  });
});

import { accountSeams } from "@opensesame/app-core/lib/account.js";
import { sessionExitSeams } from "@opensesame/app-core/lib/session-exit.js";

describe("AccountSwitcher — settings", () => {
  afterEach(cleanup);

  it("opens User Settings from the account's context menu", () => {
    function Where() {
      return <output aria-label="where">{useLocation().pathname}</output>;
    }
    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <AccountSwitcher />
        <ContextMenuLayer />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.contextMenu(screen.getByTitle("Switch account"));
    fireEvent.click(screen.getByRole("menuitem", { name: "User Settings" }));
    expect(screen.getByLabelText("where").textContent).toBe("/settings/user");
  });
});

describe("AccountSwitcher — the roads out", () => {
  const originalAccount = { ...accountSeams };
  const originalExits = { ...sessionExitSeams };
  const signOut = vi.fn();
  const switchAccount = vi.fn();
  const attachAccount = vi.fn();

  beforeEach(() => {
    signOut.mockReset();
    switchAccount.mockReset();
    attachAccount.mockReset();
    Object.assign(sessionExitSeams, { signOut, switchAccount, attachAccount });
    orgs.listOrgMemberships.mockResolvedValue([]);
  });

  afterEach(() => {
    Object.assign(accountSeams, originalAccount);
    Object.assign(sessionExitSeams, originalExits);
    cleanup();
  });

  it("names the account at the top and offers attach, switch and sign out", () => {
    accountSeams.describeAccount = () => ({
      name: "Google account",
      detail: "via shoo.dev · prn · 8f3c",
      providerId: "google",
      guest: false,
    });
    renderSwitcher();
    // The prompt segment names the account the way the unlock screen does.
    expect(
      document.querySelector(".account-switcher .prompt__seg")?.textContent,
    ).toBe("Google account");
    openMenu();
    expect(
      document.querySelector(".account-switcher__who .who__name")?.textContent,
    ).toBe("Google account");
    expect(screen.getByText("via shoo.dev · prn · 8f3c")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add an account…" }));
    expect(attachAccount).toHaveBeenCalledTimes(1);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Switch account…" }));
    expect(switchAccount).toHaveBeenCalledTimes(1);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("offers a guest a way to sign in, and a way to end the guest session", () => {
    accountSeams.describeAccount = () => ({
      name: "guest",
      detail: "prn · 8f3c · provisional",
      providerId: null,
      guest: true,
    });
    renderSwitcher();
    openMenu();
    expect(
      screen.queryByRole("button", { name: "Add an account…" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in…" }));
    expect(attachAccount).toHaveBeenCalledTimes(1);
    openMenu();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  const own = { guest: false, decoy: false };
  const decoy = { guest: true, decoy: true };
  it.each([own, decoy])("says you in a vault or its decoy: %o", (kind) => {
    accountSeams.describeAccount = () => ({
      name: "guest-1",
      detail: "prn · 8f3c · provisional",
      providerId: null,
      guest: true,
    });
    const original = vaultHooksSeams.useVault;
    vaultHooksSeams.useVault = () => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked",
      ...kind,
    });
    renderSwitcher();
    openMenu();
    vaultHooksSeams.useVault = original;
    expect(screen.getByTitle("Switch account").textContent).toBe("you");
    expect(screen.queryByText(/guest|provisional/)).toBeNull();
    expect(screen.getByText("Temporary account")).toBeTruthy();
  });

  it("offers only sign-in when nobody is signed in at all", () => {
    accountSeams.describeAccount = () => null;
    renderSwitcher();
    openMenu();
    expect(screen.getByRole("button", { name: "Sign in…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Switch account…" }),
    ).toBeNull();
  });
});

describe("AccountSwitcher — signed in through the broker, no Identity API (ADR 0090)", () => {
  const original = federationSeams.loadSession;
  beforeEach(() => {
    federationSeams.loadSession = () => ({
      issuer: "https://shoo.dev",
      upstreamId: "shoo",
      idToken: "id.token",
      pairwiseSub: "pw_abc",
      audience: "origin:https://opensesame-labs.github.io",
      jwksUri: "https://shoo.dev/.well-known/jwks.json",
      expiresAt: Date.now() + 60_000,
      name: "Test Person",
    });
    identityHookSeams.useIdentitySession = () => null;
    identitySeams.currentSession = () => null;
  });
  afterEach(() => {
    federationSeams.loadSession = original;
    cleanup();
  });

  it("names the person, not a guest", () => {
    renderSwitcher();
    expect(screen.getByText("Test Person")).toBeTruthy();
    expect(screen.queryByText("guest")).toBeNull();
  });
});
