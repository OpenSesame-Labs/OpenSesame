/** @vitest-environment jsdom */
import type { Connection } from "@opensesame/app-core/lib/connections.js";
import { localGitToConnection } from "@opensesame/app-core/lib/connections-local-git.js";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inTray } from "../../components/tray.test-support.js";
import { ConnectionCard } from "./ConnectionCard.js";
import { AuthorizedAccount } from "./SettingsPageStatus.js";
import { makeConnection } from "./section-fixtures.test-support.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

afterEach(cleanup);

function expectRow(row: ReactNode, sentence: string | RegExp) {
  render(
    <MemoryRouter>
      <ul>{row}</ul>
    </MemoryRouter>,
  );
  expect(screen.getByText(sentence)).toBeTruthy();
  expect(inTray(sentence)).toBe(false);
}

describe("ConnectionCard status sentence", () => {
  declareConnectionsTutorial();

  function card(overrides: Partial<Connection>) {
    const connection = makeConnection({ providerId: "slack", ...overrides });
    return (
      <ConnectionCard
        connection={connection}
        provider={null}
        online
        onFlash={vi.fn()}
        onChanged={vi.fn()}
      />
    );
  }

  it("keeps a healthy sentence in the card", () => {
    expectRow(card({ status: "active" }), /Authorized as octocat/);
  });

  it.each([
    ["needs_reauth", "Renewal refused by the provider. Authorize it again."],
    ["error", "The provider returned an error."],
  ] as const)(
    "keeps the %s sentence, and its way out, on the row beside its mark",
    (status, statusDetail) => {
      expectRow(card({ status, statusDetail }), statusDetail);
    },
  );

  it("keeps the expired sentence on the row", () => {
    expectRow(
      card({ status: "expired", refreshable: false }),
      /access token expired/,
    );
  });
});

describe("AuthorizedAccount", () => {
  function account(overrides: Partial<Connection>) {
    const git = localGitToConnection({
      id: "git_local_account",
      displayName: "Work forge",
      remoteUrl: "git@forge.example:team/store.git",
      authMode: "ssh_agent",
      username: null,
      secretItemId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    return (
      <AuthorizedAccount
        connection={{ ...git, ...overrides }}
        provider={null}
        ceremonyRoot="/settings/connections"
      />
    );
  }

  it("keeps a troubled account's recovery sentence on the row with its mark", () => {
    const statusDetail =
      "Renewal was refused. Authorize it again to restore it.";
    expectRow(account({ status: "needs_reauth", statusDetail }), statusDetail);
    expect(
      screen.getByRole("link", { name: "Settings for Work forge" }),
    ).toBeTruthy();
  });

  it("keeps a healthy account's sentence on the row", () => {
    expectRow(account({ status: "active" }), /^Authorized as /);
  });
});
