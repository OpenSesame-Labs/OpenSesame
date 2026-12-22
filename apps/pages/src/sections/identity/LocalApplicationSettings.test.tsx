/** @vitest-environment jsdom */
import {
  configureLocalApplication,
  readLocalApplications,
} from "@opensesame/app-core/lib/local-applications.js";
import type { LocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import { changeLocalDirectory } from "@opensesame/app-core/lib/local-directory-admin.js";
import {
  lockAllTombs,
  unlockTomb,
  vfsSeams,
} from "@opensesame/app-core/lib/vfs.js";
import { mintVaultKey } from "@opensesame/vault-core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { installTestLocks } from "../../test-support/lock-manager.js";
import {
  audienceOf,
  withAudience,
  withReturnAddress,
} from "./LocalApplicationFields.js";
import { LocalApplicationSettings } from "./LocalApplicationSettings.js";
import type { RegistrationDraft } from "./registration-draft.js";

let tomb: string;
let app: string;
let directory: LocalDirectory;
beforeEach(async () => {
  tomb = `registration-ui-${crypto.randomUUID()}`;
  unlockTomb(tomb, (await mintVaultKey()).vaultKey);
  installTestLocks();
  directory = { version: 2, revision: 0, entries: [], memberships: [] };
  for (const kind of ["person", "organization", "application"] as const)
    directory = await changeLocalDirectory(tomb, directory.revision, {
      action: "create",
      kind,
      name: kind,
    });
  const person = directory.entries.find((entry) => entry.kind === "person");
  const org = directory.entries.find((entry) => entry.kind === "organization");
  const application = directory.entries.find(
    (entry) => entry.kind === "application",
  );
  if (!person || !org || !application)
    throw new Error("Missing test directory");
  app = application.id;
  directory = await changeLocalDirectory(tomb, directory.revision, {
    action: "membership",
    organizationId: org.id,
    principalId: person.id,
    role: "owner",
  });
  await configureLocalApplication(tomb, 0, app, {
    applicationId: app,
    organizationId: org.id,
    redirectUris: ["https://rp.example.test/callback"],
    scopes: ["openid"],
  });
});
afterEach(() => {
  cleanup();
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function open() {
  render(
    <>
      <LocalApplicationSettings
        tomb={tomb}
        applicationId={app}
        directory={directory}
        disabled={false}
      />
      <button type="button">Another control</button>
    </>,
  );
  await userEvent.click(
    screen.getByText("Application registration", { exact: true }),
  );
}

it("never presents unread or failed registration data as absence", async () => {
  let rejectRead: ((error: Error) => void) | undefined;
  vi.spyOn(vfsSeams, "open").mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectRead = reject;
      }),
  );
  await open();
  await screen.findByText("Loading registration…");
  expect(
    screen.queryByText("Not registered for local application access."),
  ).toBeNull();
  if (!rejectRead) throw new Error("Missing pending read");
  const reject = rejectRead;
  await act(async () => reject(new Error("Storage failed")));
  await expectInTray("Could not read application registration.");
  expect(
    screen.queryByText(/Could not read application registration/),
  ).toBeNull();
  expect(
    screen.queryByText("Not registered for local application access."),
  ).toBeNull();
});

it("preserves focus moved elsewhere while registration removal is pending", async () => {
  await open();
  await screen.findByRole("button", { name: "Remove registration" });
  const write = vfsSeams.writeRaw;
  let finishWrite: (() => void) | undefined;
  vi.spyOn(vfsSeams, "writeRaw").mockImplementationOnce(
    (key, value) =>
      new Promise<void>((resolve, reject) => {
        finishWrite = () => {
          void write(key, value).then(resolve, reject);
        };
      }),
  );
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Remove registration",
    }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Confirm removal" }),
  );
  const elsewhere = screen.getByRole("button", { name: "Another control" });
  await userEvent.click(elsewhere);
  if (!finishWrite) throw new Error("Missing pending write");
  const finish = finishWrite;
  await act(async () => finish());
  await screen.findByText("Not registered for local application access.");
  await waitFor(() => expect(document.activeElement).toBe(elsewhere));
});

it("persists explicit scope roles without silently granting a new scope", async () => {
  await open();
  const scopes = await screen.findByLabelText(
    "Allowed scopes (space separated)",
  );
  await userEvent.clear(scopes);
  await userEvent.type(scopes, "openid records:read");
  const owner = screen.getByRole("checkbox", { name: "records:read: owner" });
  expect(owner).toHaveProperty("checked", false);
  await userEvent.click(owner);
  await userEvent.click(
    screen.getByRole("button", { name: "Save registration" }),
  );
  await waitFor(async () => {
    const saved = (await readLocalApplications(tomb)).applications[0];
    expect(saved?.scopeRoles).toContainEqual({
      scope: "records:read",
      roles: ["owner"],
    });
  });
  expect(
    screen.getByRole("checkbox", { name: "records:read: member" }),
  ).toHaveProperty("checked", false);
});

it("draws the registration form with no Visual / Source toggle", async () => {
  await open();
  await screen.findByRole("button", { name: "Save registration" });
  expect(screen.queryByRole("button", { name: "Visual" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
  expect(screen.queryByLabelText("Source")).toBeNull();
});

it("leads with plain choices that edit the same registration", async () => {
  await open();
  const address = await screen.findByLabelText("Return address after sign-in");
  expect(address).toHaveProperty("value", "https://rp.example.test/callback");
  expect(
    screen.getByRole("radio", { name: "Everyone in the organization" }),
  ).toHaveProperty("checked", true);
  // Local sign-in issues openid alone, so the plain view offers no scope toggles.
  expect(screen.queryByRole("checkbox", { name: /See your email/ })).toBeNull();
  const technical = screen
    .getByText("Technical settings (OpenID Connect)")
    .closest("details");
  expect(technical?.open).toBe(false);
  await userEvent.click(screen.getByRole("radio", { name: "Owners only" }));
  await userEvent.clear(address);
  await userEvent.type(address, "https://rp.example.test/return");
  expect(
    screen.getByLabelText("Allowed scopes (space separated)"),
  ).toHaveProperty("value", "openid");
  await userEvent.click(
    screen.getByRole("button", { name: "Save registration" }),
  );
  await waitFor(async () => {
    const saved = (await readLocalApplications(tomb)).applications[0];
    expect(saved?.redirectUris).toEqual(["https://rp.example.test/return"]);
    expect(saved?.scopeRoles).toEqual([{ scope: "openid", roles: ["owner"] }]);
  });
});

it("never widens another permission from the plain view", async () => {
  const current = await readLocalApplications(tomb);
  const registered = current.applications[0];
  if (!registered) throw new Error("Missing registration");
  await configureLocalApplication(tomb, current.revision, app, {
    applicationId: app,
    organizationId: registered.organizationId,
    redirectUris: registered.redirectUris,
    scopes: ["openid", "records:read"],
    scopeRoles: [
      { scope: "openid", roles: ["owner"] },
      { scope: "records:read", roles: ["owner"] },
    ],
  });
  await open();
  const everyone = await screen.findByRole("radio", {
    name: "Everyone in the organization",
  });
  expect(screen.getByRole("radio", { name: "Owners only" })).toHaveProperty(
    "checked",
    true,
  );
  await userEvent.click(everyone);
  expect(everyone).toHaveProperty("checked", true);
  expect(
    screen.getByRole("checkbox", { name: "openid: member" }),
  ).toHaveProperty("checked", true);
  expect(
    screen.getByRole("checkbox", { name: "records:read: member" }),
  ).toHaveProperty("checked", false);
  await userEvent.click(
    screen.getByRole("button", { name: "Save registration" }),
  );
  await waitFor(async () => {
    const saved = (await readLocalApplications(tomb)).applications[0];
    expect(saved?.scopeRoles).toEqual([
      { scope: "openid", roles: ["owner", "admin", "member"] },
      { scope: "records:read", roles: ["owner"] },
    ]);
  });
});

it("waits for Technical settings when sign-in rules are custom", async () => {
  const current = await readLocalApplications(tomb);
  const registered = current.applications[0];
  if (!registered) throw new Error("Missing registration");
  await configureLocalApplication(tomb, current.revision, app, {
    applicationId: app,
    organizationId: registered.organizationId,
    redirectUris: registered.redirectUris,
    scopes: ["openid"],
    scopeRoles: [{ scope: "openid", roles: ["admin"] }],
  });
  await open();
  const everyone = await screen.findByRole("radio", {
    name: "Everyone in the organization",
  });
  expect(everyone.matches(":disabled")).toBe(true);
});

it("keeps Technical settings open across Reload registration", async () => {
  await open();
  const summary = await screen.findByText(
    "Technical settings (OpenID Connect)",
  );
  await userEvent.click(summary);
  await userEvent.click(
    screen.getByRole("button", { name: "Reload registration" }),
  );
  await screen.findByRole("button", { name: "Save registration" });
  expect(
    screen.getByText("Technical settings (OpenID Connect)").closest("details")
      ?.open,
  ).toBe(true);
});

const plainBase: RegistrationDraft = {
  organizationId: "org",
  redirects: "https://rp.example.test/callback",
  scopes: "openid",
  scopeRoles: [{ scope: "openid", roles: ["owner", "admin", "member"] }],
};

describe("plain registration view", () => {
  it("reads who may sign in from openid alone", () => {
    expect(audienceOf(plainBase)).toBe("everyone");
    expect(audienceOf(withAudience(plainBase, "owners"))).toBe("owners");
    const mixed: RegistrationDraft = {
      ...plainBase,
      scopes: "openid records:read",
      scopeRoles: [
        { scope: "openid", roles: ["owner", "admin", "member"] },
        { scope: "records:read", roles: ["owner"] },
      ],
    };
    expect(audienceOf(mixed)).toBe("everyone");
  });

  it("changes only openid, keeping every other permission's rule", () => {
    const owners: RegistrationDraft = {
      ...plainBase,
      scopes: "openid records:read",
      scopeRoles: [
        { scope: "openid", roles: ["owner"] },
        { scope: "records:read", roles: ["owner"] },
      ],
    };
    expect(withAudience(owners, "everyone").scopeRoles).toEqual([
      { scope: "openid", roles: ["owner", "admin", "member"] },
      { scope: "records:read", roles: ["owner"] },
    ]);
  });

  it("reports custom sign-in rules instead of guessing an audience", () => {
    expect(
      audienceOf({
        ...plainBase,
        scopeRoles: [{ scope: "openid", roles: ["admin"] }],
      }),
    ).toBeNull();
    expect(audienceOf({ ...plainBase, scopes: "email" })).toBeNull();
  });

  it("edits the first return address and keeps the others", () => {
    const draft = {
      ...plainBase,
      redirects: "https://a.test/cb\nhttps://b.test/cb",
    };
    expect(withReturnAddress(draft, "https://c.test/cb").redirects).toBe(
      "https://c.test/cb\nhttps://b.test/cb",
    );
  });
});
