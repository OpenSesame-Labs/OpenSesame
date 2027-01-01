import {
  PERSONAL_PROJECT_ID,
  type PagesProject,
  projectSeams,
} from "../projects.js";
import {
  BODY_PATH,
  HEADER_PATH,
  PERSONAL_TOMB,
  listTombs,
  tombFileKey,
} from "../vfs.js";
import { buildDriveSnapshot } from "./snapshot.js";
/**
 * Two devices whose clocks disagree, and two devices that edit different
 * fields of one item (ADR 0144), end to end through the store and a drive.
 * The store stamps every local edit after everything its vault has seen, and
 * records which fields it changed, so neither case loses a write.
 */

import {
  type AccountItem,
  accountTotp,
  createItem,
  manualPassword,
  passwordMethod,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealTestVault } from "../vault/passkey.test-support.js";
import { adoptSnapshot, isProjectTomb } from "./adopt.js";
import { type Device, device, itemNames, onDevice } from "./devices.fixture.js";
import { type MemoryDrive, PAIRING, memoryDrive } from "./drive.fixture.js";
import { syncOnce } from "./engine.js";

const NOW = Date.parse("2026-09-01T00:00:00.000Z");
const HOUR = 3_600_000;

function sync(on: Device, drive: MemoryDrive) {
  return onDevice(on, () => syncOnce(on.store, PAIRING, drive));
}

function login(on: Device, id: string): AccountItem {
  const item = on.store.getSnapshot().items.find((entry) => entry.id === id);
  if (item?.kind !== "account") throw new Error(`no account ${id}`);
  return item;
}

/** What the account's password method stores: the field the merge carries. */
function storedPassword(item: AccountItem): string | undefined {
  return passwordMethod(item)?.secret;
}

/** The account with its password method's secret replaced. */
function withPassword(item: AccountItem, secret: string): AccountItem {
  return {
    ...item,
    methods: item.methods.map((method) =>
      method.type === "password" ? { ...method, secret } : method,
    ),
  };
}

/** A laptop with one login, paired; a phone set up from the drive. */
async function pairedDevices() {
  const { drive, laptop, phone } = devices();
  const created = createItem("account", "Bank");
  if (created.kind !== "account") throw new Error("not an account");
  // A password the person typed: what a merge carries as a stored field.
  const bank: AccountItem = {
    ...created,
    methods: [
      manualPassword(`${created.id}:password`, "first", created.createdAt),
    ],
    username: "ada",
  };
  await onDevice(laptop, async () => {
    await sealTestVault(laptop.store);
    await laptop.store.saveItem(bank);
  });
  await sync(laptop, drive);
  const snapshot = drive.snapshot;
  if (!snapshot) throw new Error("the laptop did not fill the drive");
  await onDevice(phone, async () => {
    expect(await adoptSnapshot(snapshot)).toBe("adopted");
    phone.store.rehydrate();
    await phone.store.unlockWithPasskey();
  });
  return { drive, laptop, phone, id: bank.id };
}

function installTestClock() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}

describe("a device whose clock runs behind", () => {
  installTestClock();
  it("still wins with an edit it made after seeing the other's", async () => {
    const { drive, laptop, phone, id } = await pairedDevices();

    // The laptop's clock is an hour fast when it changes the password.
    vi.setSystemTime(NOW + HOUR);
    await onDevice(laptop, () =>
      laptop.store.saveItem(withPassword(login(laptop, id), "second")),
    );
    await sync(laptop, drive);

    // The phone, on the right time, sees that and then changes it again.
    vi.setSystemTime(NOW + 60_000);
    await sync(phone, drive);
    expect(storedPassword(login(phone, id))).toBe("second");
    await onDevice(phone, () =>
      phone.store.saveItem(withPassword(login(phone, id), "third")),
    );
    // Stamped after the laptop's fast clock, not at the phone's own time.
    expect(login(phone, id).updatedAt > login(laptop, id).updatedAt).toBe(true);
    await sync(phone, drive);
    await sync(laptop, drive);

    expect(storedPassword(login(laptop, id))).toBe("third");
    expect(storedPassword(login(phone, id))).toBe("third");
  });

  it("keeps an item it purged gone, even one a fast clock stamped", async () => {
    const { drive, laptop, phone, id } = await pairedDevices();
    vi.setSystemTime(NOW + HOUR);
    await onDevice(laptop, () =>
      laptop.store.saveItem({ ...login(laptop, id), notes: "fast" }),
    );
    await sync(laptop, drive);

    vi.setSystemTime(NOW + 60_000);
    await sync(phone, drive);
    await onDevice(phone, async () => {
      await phone.store.trashItem(id);
      await phone.store.purgeItem(id);
    });
    await sync(phone, drive);
    await sync(laptop, drive);

    for (const on of [laptop, phone]) {
      expect(on.store.getSnapshot().items.map((item) => item.id)).not.toContain(
        id,
      );
    }
  });
});

describe("two devices editing one item", () => {
  installTestClock();
  it("keeps both devices' changes to different fields", async () => {
    const { drive, laptop, phone, id } = await pairedDevices();

    vi.setSystemTime(NOW + 60_000);
    await onDevice(laptop, () =>
      laptop.store.saveItem({ ...login(laptop, id), notes: "Call first" }),
    );
    vi.setSystemTime(NOW + 120_000);
    await onDevice(phone, () =>
      phone.store.saveItem({ ...login(phone, id), username: "ada@bank" }),
    );

    await sync(laptop, drive);
    await sync(phone, drive);
    await sync(laptop, drive);

    for (const on of [laptop, phone]) {
      const merged = login(on, id);
      expect(merged.notes).toBe("Call first");
      expect(merged.username).toBe("ada@bank");
      expect(storedPassword(merged)).toBe("first");
    }
    expect(JSON.stringify(login(laptop, id))).toBe(
      JSON.stringify(login(phone, id)),
    );
    // Settled: another round moves nothing.
    expect(await sync(laptop, drive)).toMatchObject({ pushed: false });
    expect(await sync(phone, drive)).toMatchObject({
      pulled: false,
      pushed: false,
    });
  });

  it("keeps a password changed here and an authenticator added there", async () => {
    const { drive, laptop, phone, id } = await pairedDevices();

    vi.setSystemTime(NOW + 60_000);
    await onDevice(laptop, () =>
      laptop.store.saveItem(withPassword(login(laptop, id), "second")),
    );
    vi.setSystemTime(NOW + 120_000);
    await onDevice(phone, () => {
      const item = login(phone, id);
      return phone.store.saveItem({
        ...item,
        methods: [
          ...item.methods,
          {
            id: `${id}:authenticator`,
            type: "authenticator",
            secret: "JBSWY3DP",
          },
        ],
      });
    });

    await sync(laptop, drive);
    await sync(phone, drive);
    await sync(laptop, drive);

    for (const on of [laptop, phone]) {
      expect(storedPassword(login(on, id))).toBe("second");
      expect(accountTotp(login(on, id))).toBe("JBSWY3DP");
    }
  });
});

function devices() {
  return {
    drive: memoryDrive(),
    laptop: device("laptop"),
    phone: device("phone"),
  };
}
const PROJECT = "prj_4f2a0c1e-9b7d-4e21-8a3c-5d6e7f809a1b";

const original = { ...projectSeams };
let active = PERSONAL_PROJECT_ID;

function project(id: string): PagesProject {
  return {
    id,
    name: id,
    kind: id === PERSONAL_PROJECT_ID ? "personal" : "standard",
    createdAt: "2026-09-01T00:00:00.000Z",
  };
}

/** Point `on`'s store at `tomb`, as switching vaults does. */
function scopeTo(on: Device, tomb: string): void {
  active = tomb;
  on.store.lock();
  on.store.loadActiveProjectScope();
}

describe("isProjectTomb", () => {
  it("knows a project's tomb and nothing else", () => {
    expect(isProjectTomb(PROJECT)).toBe(true);
    for (const other of [PERSONAL_TOMB, "guest", "prj_x", "prj_../personal"])
      expect(isProjectTomb(other)).toBe(false);
  });
});

describe("a project vault on a second device", () => {
  beforeEach(() => {
    active = PERSONAL_PROJECT_ID;
    Object.assign(projectSeams, { activeProject: () => project(active) });
  });

  afterEach(() => {
    Object.assign(projectSeams, original);
  });

  it("lands beside the vault it already has, and syncs both ways", async () => {
    const { drive, laptop, phone } = devices();

    // The laptop's project vault, with one item, on the drive.
    await onDevice(laptop, async () => {
      scopeTo(laptop, PROJECT);
      await sealTestVault(laptop.store);
      await laptop.store.saveItem(createItem("note", "deploy keys"));
    });
    await sync(laptop, drive);
    expect(drive.snapshot?.tomb).toBe(PROJECT);

    // The phone already has its own personal vault, open.
    await onDevice(phone, async () => {
      scopeTo(phone, PERSONAL_PROJECT_ID);
      await sealTestVault(phone.store);
      await phone.store.saveItem(createItem("note", "my own"));
    });
    const personalBody = phone.files.get(tombFileKey(PERSONAL_TOMB, BODY_PATH));

    const snapshot = drive.snapshot;
    if (!snapshot) throw new Error("the drive is empty");
    await onDevice(phone, async () => {
      expect(await adoptSnapshot(snapshot)).toBe("adopted");
      expect(listTombs()).toContain(PROJECT);
      // Setting up again is a no-op, not a second copy.
      expect(await adoptSnapshot(snapshot)).toBe("already-here");
    });
    expect(phone.files.has(tombFileKey(PROJECT, HEADER_PATH))).toBe(true);
    // The personal vault was never touched.
    expect(phone.files.get(tombFileKey(PERSONAL_TOMB, BODY_PATH))).toBe(
      personalBody,
    );

    // Switched to it, the project opens with its own password.
    await onDevice(phone, async () => {
      scopeTo(phone, PROJECT);
      await phone.store.unlockWithPasskey();
    });
    expect(itemNames(phone)).toEqual(["deploy keys"]);
    expect(await sync(phone, drive)).toMatchObject({ pushed: false });

    await onDevice(phone, () =>
      phone.store.saveItem(createItem("note", "rotated on the phone")),
    );
    await sync(phone, drive);
    await sync(laptop, drive);
    expect(itemNames(laptop)).toEqual(["deploy keys", "rotated on the phone"]);

    // And the personal vault still opens, with what it had.
    await onDevice(phone, async () => {
      scopeTo(phone, PERSONAL_PROJECT_ID);
      await phone.store.unlockWithPasskey();
    });
    expect(itemNames(phone)).toEqual(["my own"]);
  });

  it("refuses a tomb that already holds a different vault", async () => {
    const { drive, laptop, phone } = devices();
    for (const on of [laptop, phone]) {
      await onDevice(on, async () => {
        scopeTo(on, PROJECT);
        await sealTestVault(on.store);
      });
    }
    await sync(laptop, drive);
    const theirs = drive.snapshot;
    if (!theirs) throw new Error("the drive is empty");
    await onDevice(phone, async () => {
      await expect(adoptSnapshot(theirs)).rejects.toThrow(
        "already holds a different vault",
      );
    });
  });

  it("refuses a snapshot naming a tomb no project could have", async () => {
    const laptop = device("laptop");
    await onDevice(laptop, async () => {
      scopeTo(laptop, PROJECT);
      await sealTestVault(laptop.store);
    });
    const sealed = await onDevice(laptop, () => laptop.store.sealedSnapshot());
    const forged = { ...buildDriveSnapshot(sealed), tomb: "prj_../personal" };
    await expect(adoptSnapshot(forged)).rejects.toThrow("cannot set up");
  });
});
