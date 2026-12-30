/**
 * Ideal repository combobox behavior.
 *
 * Opening the list with an empty filter shows every private install repo.
 * Typing narrows that list by substring on owner/name. A novel valid slug
 * under an install account still offers create. An empty filter must never
 * hide a large install list behind the typed default draft.
 */
import { describe, expect, it } from "vitest";
import type { RepoChoice } from "./GithubBackupRepoResolve.js";
import { buildRepoSuggestions } from "./GithubBackupRepoSuggestions.js";

const ACCOUNT = {
  installationId: "99",
  accountLogin: "octocat",
  accountType: "User",
};

function repo(name: string, account = ACCOUNT): RepoChoice {
  return { ...account, fullName: `${account.accountLogin}/${name}` };
}

function manyRepos(count: number) {
  return Array.from({ length: count }, (_, i) =>
    repo(`repo-${String(i + 1).padStart(3, "0")}`),
  );
}

function suggestions(draft: string, repos: RepoChoice[], filter = draft) {
  return buildRepoSuggestions({ draft, filter, repos, accounts: [ACCOUNT] });
}

describe("buildRepoSuggestions — ideal combobox", () => {
  it("shows every loaded repository when the filter is empty", () => {
    const existing = suggestions(
      "octocat/password-store",
      manyRepos(120),
      "",
    ).filter((row) => row.kind === "existing");
    expect(existing).toHaveLength(120);
    expect(existing[0]?.value).toBe("octocat/repo-001");
    expect(existing[119]?.value).toBe("octocat/repo-120");
  });

  it("narrows the open list as the person types characters", () => {
    const repos = [
      ...manyRepos(100),
      ...["vault-backup", "vault-notes", "secrets"].map((name) => repo(name)),
    ];
    const existing = suggestions("octocat/vault", repos, "vault").filter(
      (row) => row.kind === "existing",
    );
    expect(existing.map((row) => row.value)).toEqual([
      "octocat/vault-backup",
      "octocat/vault-notes",
    ]);
  });

  it("matches typed owner/repo fragments against the full name", () => {
    const acme = {
      installationId: "88",
      accountLogin: "acme",
      accountType: "Organization",
    };
    const rows = buildRepoSuggestions({
      draft: "acme/pay",
      filter: "acme/pay",
      repos: manyRepos(50).concat(repo("payments", acme)),
      accounts: [ACCOUNT, acme],
    });
    expect(
      rows.filter((row) => row.kind === "existing").map((r) => r.value),
    ).toEqual(["acme/payments"]);
  });

  it("offers create for a novel valid slug under an install account", () => {
    const rows = suggestions("octocat/brand-new-backup", manyRepos(100));
    expect(rows.some((row) => row.kind === "existing")).toBe(false);
    expect(rows).toContainEqual({
      kind: "create",
      value: "octocat/brand-new-backup",
      label: "New · octocat/brand-new-backup",
    });
  });

  it("keeps matching existing repos ahead of the create option", () => {
    const rows = suggestions("octocat/vault", [repo("vault")]);
    expect(rows.map((row) => row.kind)).toEqual(["existing"]);
    expect(rows[0]?.value).toBe("octocat/vault");
  });

  it("does not invent repos under accounts where the App is not installed", () => {
    const rows = suggestions("stranger/not-mine", manyRepos(10));
    expect(rows.filter((row) => row.kind === "create")).toEqual([]);
    expect(rows.filter((row) => row.kind === "existing")).toEqual([]);
  });
});

it("hides create rows when the install list failed", () => {
  const rows = buildRepoSuggestions({
    draft: "octocat/brand-new-backup",
    filter: "",
    repos: [],
    accounts: [ACCOUNT],
    listError: "Resource not accessible by integration",
  });
  expect(rows).toEqual([]);
});
