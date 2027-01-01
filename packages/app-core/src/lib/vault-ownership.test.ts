import { mintVaultKey } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webLocksDouble } from "./__tests__/web-locks-double.js";
import { readLocalDirectory } from "./local-directory.js";
import { changeLocalDirectory } from "./local-directory-admin.js";
import {
  GUEST_PERSON_ID,
  GUEST_PERSON_NAME,
} from "./local-directory-bootstrap.js";
import {
  ownershipRecipients,
  transferRecipients,
  transferVaultOwnership,
  vaultOwners,
} from "./vault-ownership.js";
import { lockAllTombs, unlockTomb } from "./vfs.js";

let tomb: string;
beforeEach(async () => {
  tomb = `vault-ownership-${crypto.randomUUID()}`;
  const { vaultKey } = await mintVaultKey();
  unlockTomb(tomb, vaultKey);
  vi.stubGlobal("navigator", { locks: webLocksDouble() });
});
afterEach(() => {
  lockAllTombs();
  vi.unstubAllGlobals();
});

type Change = Parameters<typeof changeLocalDirectory>[2];

async function directoryFixture(name: string) {
  let dir = await changeLocalDirectory(tomb, 0, {
    action: "create",
    kind: "organization",
    name,
  });
  const apply = async (change: Change) => {
    dir = await changeLocalDirectory(tomb, dir.revision, change);
    return dir;
  };
  const named = (name: string) => {
    const found = dir.entries.find((entry) => entry.name === name);
    if (!found) throw new Error(`${name} missing`);
    return found;
  };

  const person = (name: string) =>
    apply({ action: "create", kind: "person", name });
  const guest = () =>
    apply({
      action: "create",
      kind: "person",
      name: GUEST_PERSON_NAME,
      id: GUEST_PERSON_ID,
    });
  const membership = (
    organizationId: string,
    principalId: string,
    role: "owner" | "member",
  ) => apply({ action: "membership", organizationId, principalId, role });
  return { apply, named, person, guest, membership, org: named(name) };
}

async function guestOwner(name: string) {
  const f = await directoryFixture(name);
  await f.guest();
  await f.membership(f.org.id, GUEST_PERSON_ID, "owner");
  return f;
}

function roles(
  dir: Awaited<ReturnType<typeof readLocalDirectory>>,
  org: string,
) {
  return (id: string) =>
    dir.memberships.find(
      (row) => row.organizationId === org && row.principalId === id,
    )?.role;
}

async function build() {
  const { apply, named, org, person, guest, membership } =
    await directoryFixture("Home");
  for (const name of ["Ada", "Grace", "Off"]) await person(name);
  await apply({ action: "create", kind: "agent", name: "bot" });
  await guest();
  const ada = named("Ada"),
    grace = named("Grace"),
    off = named("Off");
  await membership(org.id, ada.id, "owner");
  await membership(org.id, grace.id, "member");
  await apply({ action: "update", id: off.id, name: "Off", enabled: false });
  return { org, ada, grace, off, bot: named("bot") };
}

describe("vault ownership transfer", () => {
  it("offers only registered users: no guest, agent, disabled person or the owner", async () => {
    const s = await build();
    const dir = await readLocalDirectory(tomb);
    expect(vaultOwners(dir).map((e) => e.id)).toEqual([s.ada.id]);
    expect(ownershipRecipients(dir, s.ada.id).map((e) => e.name)).toEqual([
      "Grace",
    ]);
  });

  it("makes the recipient owner and leaves the previous owner an admin", async () => {
    const s = await build();
    const after = await transferVaultOwnership(tomb, s.grace.id);
    const role = roles(after, s.org.id);
    expect(role(s.grace.id)).toBe("owner");
    expect(role(s.ada.id)).toBe("admin");
  });

  it("refuses a guest, an agent, a disabled person, an unknown id and the owner", async () => {
    const s = await build();
    for (const id of [
      GUEST_PERSON_ID,
      s.bot.id,
      s.off.id,
      "local_00000000-0000-4000-8000-0000000000ff",
      s.ada.id,
    ]) {
      await expect(transferVaultOwnership(tomb, id)).rejects.toThrow();
    }
    const dir = await readLocalDirectory(tomb);
    expect(vaultOwners(dir).map((e) => e.id)).toEqual([s.ada.id]);
  });

  it("offers the vault's other registered users to its owner", async () => {
    const s = await build();
    const dir = await readLocalDirectory(tomb);
    expect((await transferRecipients(tomb, dir)).map((e) => e.name)).toEqual([
      "Grace",
    ]);
    // With no local person signed in the custodian acts, and the sole owner
    // stands in for them: after the transfer that is Grace, who may name Ada.
    const after = await transferVaultOwnership(tomb, s.grace.id);
    expect(vaultOwners(after).map((e) => e.id)).toEqual([s.grace.id]);
    expect((await transferRecipients(tomb, after)).map((e) => e.id)).toContain(
      s.ada.id,
    );
  });

  it("lets the guest-named owner of an accountless vault hand it to a registered user", async () => {
    const { org, person, named } = await guestOwner("Home");
    const dir = await person("Grace");
    const grace = named("Grace");
    expect((await transferRecipients(tomb, dir)).map((e) => e.name)).toEqual([
      "Grace",
    ]);
    const after = await transferVaultOwnership(tomb, grace.id);
    const role = roles(after, org.id);
    expect(role(grace.id)).toBe("owner");
    expect(role(GUEST_PERSON_ID)).not.toBe("owner");
  });
});

describe("local directory memberships", () => {
  it("demotes guest owners in every org when a claimed operator is promoted", async () => {
    const { org, person, named, apply, membership } =
      await guestOwner("Guest org");
    expect(org).toBeDefined();
    await person("Claimed owner");
    const claimed = named("Claimed owner");
    await apply({ action: "create", kind: "organization", name: "Work org" });
    const work = named("Work org");
    expect(claimed && work).toBeTruthy();
    const dir = await membership(work.id, claimed.id, "owner");
    const role = roles(dir, org.id);
    expect(role(GUEST_PERSON_ID)).toBe("member");
    expect(role(claimed.id)).toBe("owner");
    expect(roles(dir, work.id)(claimed.id)).toBe("owner");
  });
});
