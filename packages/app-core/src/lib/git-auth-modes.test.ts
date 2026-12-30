import { describe, expect, it } from "vitest";
import {
  type GitAuthFields,
  type GitAuthMode,
  gitAuthReady,
  gitConfigurationPayload,
  gitConfigurationSet,
  isGitRemoteUrl,
} from "./git-auth-modes.js";
import {
  forgeForProvider,
  forgeFromRemoteUrl,
  isGitBackupProvider,
  ownerRepoFromGitRemote,
} from "./git-backup-forges.js";

const https = "https://git.example/a.git";
const scp = "git@host:org/repo.git";
const ssh = "ssh://git@host/org/repo.git";
const key = "-----BEGIN OPENSSH PRIVATE KEY-----";

function fields(
  authMode: GitAuthMode,
  remoteUrl: string,
  overrides: Partial<GitAuthFields> = {},
): GitAuthFields {
  return {
    authMode,
    remoteUrl,
    username: "",
    token: "",
    password: "",
    sshKey: "",
    sshPassphrase: "",
    ...overrides,
  };
}

describe("git-auth-modes", () => {
  it("accepts HTTPS and SSH remote URLs", () => {
    for (const url of [https, scp, ssh]) expect(isGitRemoteUrl(url)).toBe(true);
    expect(isGitRemoteUrl("not-a-url")).toBe(false);
  });

  it("strips URL-embedded credentials before persist", () => {
    const url = "https://user:pass@git.example/a.git";
    const input = fields("https_token", url, { token: "tok" });
    expect(gitConfigurationPayload(input).remote_url).toBe(https);
    expect(isGitRemoteUrl(url)).toBe(true);
  });

  it("requires credentials for each auth mode except ssh_agent", () => {
    expect(gitAuthReady("https_token", https, "", "", "", "")).toBe(false);
    expect(gitAuthReady("https_token", https, "", "tok", "", "")).toBe(true);
    expect(gitAuthReady("https_basic", https, "u", "", "p", "")).toBe(true);
    expect(gitAuthReady("ssh_key", scp, "", "", "", "KEY")).toBe(true);
    expect(gitAuthReady("ssh_agent", scp, "", "", "", "")).toBe(true);
  });

  it("builds forge-agnostic configuration for each auth mode", () => {
    const token = { username: "git", token: "glpat-x" };
    const basic = { username: "alice", password: "secret" };
    for (const [input, expected] of [
      [fields("https_token", https, token), token],
      [fields("https_basic", https, basic), basic],
      [
        fields("ssh_key", scp, { sshKey: key, sshPassphrase: "phrase" }),
        { ssh_private_key: key, ssh_passphrase: "phrase" },
      ],
      [fields("ssh_agent", ssh), {}],
    ] as const) {
      const { remoteUrl, authMode } = input;
      expect(gitConfigurationSet(gitConfigurationPayload(input))).toEqual({
        remote_url: remoteUrl,
        auth_mode: authMode,
        ...expected,
      });
    }
  });
});

describe("git-backup-forges", () => {
  it("recognizes configurable forge backends", () => {
    for (const id of ["gitlab", "bitbucket", "codeberg", "origin", "git"])
      expect(isGitBackupProvider(id)).toBe(true);
    expect(isGitBackupProvider("github")).toBe(false);
  });

  it("parses owner/repo from forge clone URLs", () => {
    for (const url of [
      "https://gitlab.com/acme/vault.git",
      "https://bitbucket.org/acme/vault.git",
      "https://codeberg.org/acme/vault.git",
      "git@gitlab.com:acme/vault.git",
    ])
      expect(ownerRepoFromGitRemote(url)).toEqual({
        owner: "acme",
        repo: "vault",
      });
  });

  it("maps providers and remotes to forge dialects", () => {
    for (const id of ["gitlab", "bitbucket", "codeberg", "origin"])
      expect(forgeForProvider(id)).toBe(id);
    for (const [url, dialect] of [
      ["https://codeberg.org/a/b.git", "codeberg"],
      ["https://origin.cursor.com/a/b.git", "origin"],
      ["https://gitlab.com/a/b.git", "gitlab"],
      ["git@gitlab.com:a/b.git", "gitlab"],
      ["https://gitlab.com.evil.com/a/b.git", null],
      ["https://notgitlab.com/a/b.git", null],
      ["https://gitlab.company.com/a/b.git", null],
      ["https://gitlab.com@evil.com/a/b.git", null],
      ["https://evil.com/?q=bitbucket.org", null],
    ] as const)
      expect(forgeFromRemoteUrl(url), url).toBe(dialect);
  });
});
