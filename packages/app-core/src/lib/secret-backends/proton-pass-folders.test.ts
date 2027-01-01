import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { afterEach, describe, expect, it } from "vitest";
import { importProtonKey, openProtonValue } from "./proton-pass-crypto.js";
import {
  type ProtonFolderRevision,
  createProtonFolderKeys,
} from "./proton-pass-folders.js";
import {
  envelope,
  itemBytes,
  open,
  protonFixture,
  seeded,
  shareKey,
} from "./proton-pass-http.fixture.js";
import { createProtonPassSessions } from "./proton-pass-session.js";

const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0)) await close();
});
async function start() {
  const fixture = await protonFixture();
  closes.push(fixture.close);
  const { state, controller } = fixture;
  const pages = () => state.requests.filter((r) => r.path.includes("/folder?"));
  const writes = () => state.requests.filter((r) => r.method !== "GET");
  async function withdraw<T, U>(
    run: () => Promise<T>,
    retry: () => Promise<U>,
  ) {
    state.hold = "GET /tenant/api/pass/v1/share/PAT%2Fshare/folder";
    const assertion = expect(run()).rejects.toThrow();
    await state.entered.promise;
    const count = state.requests.length;
    controller.abort();
    state.release.resolve();
    await assertion;
    await expect(retry()).rejects.toThrow();
    expect(state.requests).toHaveLength(count);
  }
  return { ...fixture, pages, writes, withdraw };
}

async function setup() {
  const fixture = await start();
  const sessions = createProtonPassSessions(fixture.transport);
  const session = await sessions.authenticate({
    ...fixture.config,
    appVersion: "web-opensesame@0.1.0",
  });
  const signal = session.signal;
  if (!signal) throw new Error("Native session omitted its signal");
  const access = sessions.read(session);
  const owner = {
    signal,
    assertCurrent() {
      sessions.read(session);
      fixture.transport.assertCurrent();
    },
  };
  return {
    ...fixture,
    session,
    sessions,
    access,
    owner,
    key: createProtonFolderKeys(access, owner),
  };
}
function folder(
  id: string,
  parent: string | null,
  raw: Uint8Array,
  wrapping: Uint8Array,
  rotation = 0,
  name = id,
): ProtonFolderRevision {
  return {
    VaultID: "vault",
    FolderID: id,
    ParentFolderID: parent,
    KeyRotation: rotation,
    FolderKey: envelope(raw, wrapping, "folderkey"),
    ContentFormatVersion: 1,
    Content: envelope(
      new BinaryWriter().tag(1, 2).string(name).finish(),
      raw,
      "foldercontent",
    ),
  };
}
const rootKey = new Uint8Array(32).fill(71);
const childKey = new Uint8Array(32).fill(72);
const leafKey = new Uint8Array(32).fill(73);

const leaf = () => folder("leaf", "child", leafKey, childKey);

function chain(rotation = 0, root = rootKey, name?: string) {
  return [
    folder("root", null, root, shareKey(rotation), rotation, name),
    folder("child", "root", childKey, root, rotation, name),
  ] as const;
}

describe("native Proton encrypted folder chains over authenticated HTTP", () => {
  it("opens a nested child via old share rotation, parents and exact folder/item AAD domains", async () => {
    const f = await setup();
    f.state.pageSize = 1;
    f.state.folders.push(leaf(), ...chain());
    const key = await f.key("leaf");
    expect(key.extractable).toBe(false);
    const itemRaw = new Uint8Array(32).fill(99);
    const openedItem = await openProtonValue(
      envelope(itemRaw, leafKey, "itemkey"),
      key,
      "itemkey",
      f.owner,
    );
    expect(openedItem).toEqual(itemRaw);
    const itemKey = await importProtonKey(openedItem, f.owner);
    const plaintext = itemBytes("Nested item", "login");
    expect(
      await openProtonValue(
        envelope(plaintext, itemRaw, "itemcontent"),
        itemKey,
        "itemcontent",
        f.owner,
      ),
    ).toEqual(plaintext);
    expect(f.pages().map((r) => r.path.split("?")[1])).toEqual([
      "PageSize=100",
      "PageSize=100&Since=1",
      "PageSize=100&Since=2",
    ]);
    expect(f.state.requests.every((r) => !r.body.includes("Nested item"))).toBe(
      true,
    );
  });

  it("uses the current wrapping rotation for each root without confusing parent-key-wrapped children", async () => {
    const f = await setup();
    f.state.folders.push(...chain(1));
    const opened = await f.key("child");
    expect(
      await openProtonValue(
        envelope(new Uint8Array([1, 2]), childKey, "foldercontent"),
        opened,
        "foldercontent",
        f.owner,
      ),
    ).toEqual(new Uint8Array([1, 2]));
    const count = f.state.requests.length;
    expect(await f.key("child")).toBe(opened);
    expect(f.state.requests).toHaveLength(count);
  });

  it.each([
    "missing",
    "cycle",
    "vault",
    "duplicate",
    "rotation",
    "key",
    "mac",
  ] as const)(
    "refuses an invalid %s chain without fallback keys or write egress",
    async (failure) => {
      const f = await setup();
      const [root, child] = chain();
      if (failure === "missing") child.ParentFolderID = "not-returned";
      if (failure === "cycle") root.ParentFolderID = "child";
      if (failure === "vault") child.VaultID = "different-vault";
      if (failure === "rotation") root.KeyRotation = 7;
      if (failure === "key")
        child.FolderKey = envelope(new Uint8Array(31), rootKey, "folderkey");
      if (failure === "mac") {
        const bytes = Buffer.from(child.FolderKey, "base64");
        bytes[bytes.length - 1] ^= 1;
        child.FolderKey = bytes.toString("base64");
      }
      f.state.folders.push(root, child);
      if (failure === "duplicate") f.state.folders.push(child);
      const writes = f.writes().length;
      await expect(f.key("child")).rejects.toThrow();
      expect(f.writes()).toHaveLength(writes);
    },
  );

  it("refuses a repeated cursor instead of treating partial encrypted folders as complete", async () => {
    const f = await setup();
    f.state.pageSize = 1;
    f.state.repeatCursor = true;
    f.state.folders.push(...chain(), leaf());
    await expect(f.key("leaf")).rejects.toMatchObject({ code: "response" });
    expect(f.pages().length).toBe(2);
  });

  it("bounds deep parent chains before opening any encrypted key", async () => {
    const f = await setup();
    for (let index = 0; index < 65; index += 1)
      f.state.folders.push(
        folder(
          `folder-${index}`,
          index ? `folder-${index - 1}` : null,
          rootKey,
          index ? rootKey : shareKey(0),
        ),
      );
    await expect(f.key("folder-64")).rejects.toMatchObject({
      code: "response",
    });
    expect(f.pages().length).toBe(1);
  });

  it("withdraws a genuine held folder HTTP response without a second page or late key admission", async () => {
    const f = await setup();
    f.state.pageSize = 1;
    f.state.folders.push(...chain());
    const read = () => f.key("child");
    await f.withdraw(read, read);
  });

  it("refuses reuse of an operation-local decrypted folder key after exact native logout", async () => {
    const f = await setup();
    f.state.folders.push(folder("root", null, rootKey, shareKey(0)));
    await f.key("root");
    await f.sessions.disconnect(f.session);
    const count = f.state.requests.length;
    await expect(f.key("root")).rejects.toThrow();
    expect(f.state.requests).toHaveLength(count);
  });
});

async function nested() {
  const f = await start();
  f.state.folders.push(...chain(0, rootKey, "name"));
  for (const id of ["first", "second"]) {
    const item = seeded(id, id, 0, "login");
    item.FolderID = "child";
    item.ItemKey = envelope(new Uint8Array(32).fill(90), childKey, "itemkey");
    f.state.items.set(id, item);
  }
  const session = await f.backend.authenticate(f.config);
  const update = (secret: string) => {
    const login = {
      name: "Changed",
      notes: "",
      secret,
      kind: "login" as const,
    };
    return f.backend.updateItem("first", login, session);
  };
  const list = () => f.backend.listItems(session);
  const get = (id: string) => f.backend.getItem(id, session);
  return { ...f, session, update, list, get };
}

describe("native Proton folder items through the common SecretBackend", () => {
  const summary = (id: string) => ({ id, name: id, kind: "login" });
  it("lists and gets nested encrypted items using one complete operation-local folder snapshot", async () => {
    const f = await nested();
    const count = f.pages().length;
    expect(await f.list()).toEqual([summary("first"), summary("second")]);
    expect(f.pages()).toHaveLength(count + 1);
    expect(await f.backend.getNotes("first", f.session)).toBe("fixture note");
    expect((await f.get("second")).secret).toBe("fixture password");
  });

  it("updates a nested login without changing its folder, wrapped item key or unknown spans", async () => {
    const f = await nested();
    const input = {
      name: "Changed nested",
      notes: "changed notes",
      secret: "changed password",
      kind: "login" as const,
      username: "changed user",
      url: "https://changed.test",
    };
    const originalWrap = f.state.items.get("first")?.ItemKey;
    const updated = await f.backend.updateItem("first", input, f.session);
    expect(updated).toMatchObject(input);
    const stored = f.state.items.get("first");
    if (!stored?.ItemKey) throw new Error("Missing stored nested item");
    expect(stored.FolderID).toBe("child");
    expect(stored.KeyRotation).toBe(0);
    expect(stored.ItemKey).toBe(originalWrap);
    const itemRaw = open(stored.ItemKey, childKey, "itemkey");
    const plain = Buffer.from(open(stored.Content, itemRaw, "itemcontent"));
    for (const text of [
      "changed password",
      "unknown-preserved",
      "root-preserved",
      "retain@email.test",
    ])
      expect(plain.includes(Buffer.from(text))).toBe(true);
    expect(
      f.state.requests.find((r) => r.method === "PUT")?.body,
    ).not.toContain(input.secret);
  });

  it("reads a fresh folder wrapping rotation on the next operation instead of retaining old keys", async () => {
    const f = await nested();
    expect((await f.get("first")).name).toBe("first");
    const newRoot = new Uint8Array(32).fill(74);
    f.state.folders.splice(0, 2, ...chain(1, newRoot, "name"));
    const count = f.pages().length;
    expect((await f.get("first")).name).toBe("first");
    expect(f.pages()).toHaveLength(count + 1);
    expect(f.state.items.get("first")?.KeyRotation).toBe(0);
  });

  it("removes a nested item using the real trash revision and keeps the sibling intact", async () => {
    const f = await nested();
    await f.backend.deleteItem("first", f.session);
    expect(f.state.items.get("first")?.State).toBe(2);
    expect(await f.list()).toEqual([summary("second")]);
    expect((await f.get("second")).name).toBe("second");
  });

  it("never changes encrypted nested content when the required parent chain is missing", async () => {
    const f = await nested();
    f.state.folders.splice(0, 1);
    const original = f.state.items.get("first")?.Content;
    const writes = f.writes().length;
    await expect(f.update("")).rejects.toThrow();
    await expect(f.list()).rejects.toThrow();
    expect(f.state.items.get("first")?.Content).toBe(original);
    expect(f.writes()).toHaveLength(writes);
  });

  it("withdraws a real held folder response before nested content decrypt or mutation", async () => {
    const f = await nested();
    f.state.pageSize = 1;
    const original = f.state.items.get("first")?.Content;
    await f.withdraw(() => f.update("new"), f.list);
    expect(f.state.requests.some((r) => r.method === "PUT")).toBe(false);
    expect(f.state.items.get("first")?.Content).toBe(original);
  });
});
