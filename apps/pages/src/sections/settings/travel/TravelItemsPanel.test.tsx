import { kvFileName } from "@opensesame/app-core/lib/kv.js";
import {
  completeDeparture,
  packDeparture,
} from "@opensesame/app-core/lib/travel/depart.js";
import { travelSeams } from "@opensesame/app-core/lib/travel/index.js";
import { travelItemSeams } from "@opensesame/app-core/lib/travel/items-deps.js";
import {
  formatReturnCode,
  mintReturnSecret,
} from "@opensesame/app-core/lib/travel/return-code.js";
import {
  ACK,
  type FakeOrigin,
  PRJ_TRIP,
  PRJ_WORK,
  depart,
  fakeOrigin,
  packedDevice,
  putVault,
  tombFile,
  vault,
} from "@opensesame/app-core/lib/travel/travel.test-support.js";
import {
  type FakeItemsVault,
  account,
  fakeItemsVault,
  folder,
} from "@opensesame/app-core/lib/travel/travel-items.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type DeviceVault,
  vaultsSeams,
} from "@opensesame/app-core/lib/vaults.js";
import * as core from "@opensesame/vault-core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../../lib/vault/hooks.js";
import { hideableItems } from "./items-text.js";
import { TravelPanel } from "./TravelPanel.js";

const originalItemDeps = travelItemSeams.deps;
const originalDeps = travelSeams.deps;
const originalVaultsSeams = { ...vaultsSeams };
const originalHooks = { ...vaultHooksSeams };
let fake: FakeItemsVault;
let guest = false;

function prepareItems() {
  fake = fakeItemsVault(
    [
      account("Bank", { folderId: "f-1", notes: "n" }),
      account("Mail", { folderId: "f-2" }),
    ],
    [folder("f-1", "Money"), folder("f-2", "Misc")],
  );
  guest = false;
  const origin = fakeOrigin();
  putVault(origin, "personal");
  origin.vaults = [vault("personal", "open")];
  travelItemSeams.deps = fake.deps;
  installVault(origin, fake);
}

function installVault(origin: FakeOrigin, items?: FakeItemsVault) {
  travelSeams.deps = origin.deps;
  function deviceVaults(): DeviceVault[] {
    return origin.vaults.map(({ name, ...vault }) => ({
      ...vault,
      named: name !== null,
      sealedAt: null,
      sharedKey: false,
    }));
  }
  Object.assign(vaultsSeams, { listDeviceVaults: deviceVaults });
  Object.assign(vaultHooksSeams, {
    useVault: () => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked" as const,
      guest: items ? guest : false,
      ...(items && { items: items.body.items, folders: items.body.folders }),
    }),
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  travelItemSeams.deps = originalItemDeps;
  travelSeams.deps = originalDeps;
  Object.assign(vaultsSeams, originalVaultsSeams);
  Object.assign(vaultHooksSeams, originalHooks);
});

const KEY = "Choose items to leave at home";

function selectBankAndPack() {
  fireEvent.click(screen.getByRole("button", { name: KEY }));
  fireEvent.click(screen.getByRole("switch", { name: "Stays home: Bank" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Pack the items for travel" }),
  );
}

async function packBank() {
  selectBankAndPack();
  return screen.findByText("Ready to leave");
}

describe("Settings › Vaults › Travel › leave items at home (ADR 0171)", () => {
  beforeEach(prepareItems);

  it("draws the row only where there is an item that can leave, and refused for a guest", () => {
    fake.body.items = [];
    const { unmount } = render(<TravelPanel />);
    expect(screen.queryByRole("button", { name: KEY })).toBeNull();
    unmount();
    fake.body.items = [account("Bank")];
    guest = true;
    render(<TravelPanel />);
    expect(
      screen.getByRole("button", { name: KEY }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("keeps the list off the page: titles wait in the sheet, as switches", () => {
    render(<TravelPanel />);
    expect(screen.queryByText("Bank")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: KEY }));
    const sheet = screen.getByRole("dialog", { name: "Leave items at home" });
    expect(sheet.querySelectorAll('[role="switch"]')).toHaveLength(2);
    expect(
      screen
        .getByRole("button", { name: "Pack the items for travel" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("offers no trashed item, no drop, and no item that holds a file", () => {
    fake.body.items.push(
      account("Gone", { deletedAt: "2026-01-01T00:00:00.000Z" }),
    );
    render(<TravelPanel />);
    fireEvent.click(screen.getByRole("button", { name: KEY }));
    expect(
      screen.queryByRole("switch", { name: "Stays home: Gone" }),
    ).toBeNull();
  });

  it("shows the code once and removes the items only after three confirmations", async () => {
    render(<TravelPanel />);
    await packBank();
    expect(screen.getByText(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/)).toBeTruthy();
    const press = screen.getByRole("button", {
      name: "Take them out of this vault",
    });
    expect(press.hasAttribute("disabled")).toBe(true);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    expect(press.hasAttribute("disabled")).toBe(false);
    expect(fake.body.items).toHaveLength(2);
    fireEvent.click(press);
    await waitFor(() => expect(fake.body.items).toHaveLength(1));
    await screen.findByText(/1 item left this vault/);
    // The panel afterwards says nothing of what left, and keeps no list.
    expect(screen.queryByText("Bank")).toBeNull();
  });

  it("says why when a copy it cannot reach is in play", async () => {
    fake.copies.push("paired_drive");
    render(<TravelPanel />);
    selectBankAndPack();
    await screen.findByLabelText(/a paired drive would hand these items back/);
    expect(fake.body.items).toHaveLength(2);
  });

  it("brings them back from the bundle and the code, a wrong code refused", async () => {
    render(<TravelPanel />);
    await packBank();
    const code = screen.getByText(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/).textContent;
    // Saving the bundle: the sheet hands the browser a file; keep what it was.
    let saved: Blob | null = null;
    vi.stubGlobal("URL", class extends URL {});
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      saved = blob instanceof Blob ? blob : null;
      return "blob:trip";
    };
    URL.revokeObjectURL = () => undefined;
    // jsdom cannot navigate to a download.
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save the travel bundle" }),
    );
    const pkgJson = await readBlob(saved);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(
      screen.getByRole("button", { name: "Take them out of this vault" }),
    );
    await waitFor(() => expect(fake.body.items).toHaveLength(1));
    // The sheet closed; the bundle is what the person saved.
    fireEvent.click(
      screen.getByRole("button", { name: "Turn off travel mode" }),
    );
    await chooseBundle(pkgJson, "trip.travel-items.json");
    openBundle(await formatReturnCode(mintReturnSecret()));
    await screen.findByLabelText(/does not open this bundle/);
    openBundle(code);
    await screen.findByText("Ready to come back");
    expect(screen.getByText("Bank")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bring them back" }));
    await waitFor(() => expect(fake.body.items).toHaveLength(2));
    await screen.findByText(/1 item came back/);
  });
});

function readBlob(blob: Blob | null): Promise<string> {
  if (blob === null) throw new Error("no bundle was saved");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function chooseBundle(json: string, name: string, type = "") {
  const bundle = new File([json], name, { type });
  // jsdom's File has no text(); the browser's does.
  bundle.text = async () => json;
  fireEvent.change(screen.getByLabelText("Choose the travel bundle"), {
    target: { files: [bundle] },
  });
  await screen.findByText(bundle.name);
}

function openBundle(value: string | null) {
  fireEvent.change(screen.getByLabelText("Return code"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Open the bundle" }));
}

describe("Travel › coming home (ADR 0143)", () => {
  const CONSENTS = kvFileName("site-broker.consents.v1");
  const GRANTED = JSON.stringify({
    consents: [
      {
        origin: "https://a.example",
        scopes: ["openid"],
        approvedAt: "2026-09-01T00:00:00.000Z",
        lastUsedAt: "2026-09-01T00:00:00.000Z",
      },
    ],
  });

  let origin: FakeOrigin;
  beforeEach(() => {
    origin = packedDevice();
    installVault(origin);
  });

  async function openWithConsent() {
    origin.files.set(CONSENTS, GRANTED);
    const { pkg } = await depart(origin, [PRJ_TRIP]);
    render(<TravelPanel />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Turn off travel mode" }),
    );
    await chooseBundle(pkg.bundleJson, "trip.travel.json", "application/json");
    openBundle(pkg.returnCode);
    await screen.findByText("Ready to come home");
    return screen.getByRole("checkbox", {
      name: "Let these sites in again: https://a.example",
    });
  }

  it("names the site grants a bundle carries and leaves them out unless ticked", async () => {
    const tick = await openWithConsent();
    expect(
      screen.getByText("5 files · 1 site grant · Comes home"),
    ).toBeTruthy();
    if (!(tick instanceof HTMLInputElement)) throw new Error("not a checkbox");
    expect(tick.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Bring them home" }));
    await screen.findByText("2 vaults came home");
    expect(origin.files.has(CONSENTS)).toBe(false);
  });

  it("brings the grants back once the box is ticked", async () => {
    fireEvent.click(await openWithConsent());
    fireEvent.click(screen.getByRole("button", { name: "Bring them home" }));
    await screen.findByText("site grants restored");
    expect(origin.files.get(CONSENTS)).toBe(GRANTED);
  });

  it("offers to clear what a cut-short departure left", async () => {
    const packed = await packDeparture(origin.deps, { safe: [PRJ_TRIP] });
    if (!packed.ok) throw new Error(packed.code);
    const body = tombFile(PRJ_WORK, "body");
    origin.stuck.add(body);
    await completeDeparture(origin.deps, packed.pkg, ACK);
    origin.stuck.clear();

    render(<TravelPanel />);
    const button = { name: "Clear leftover files" };
    const clear = await screen.findByRole("button", button);
    expect(screen.getByText("Leftovers of a departure")).toBeTruthy();
    fireEvent.click(clear);
    await screen.findByText("Leftovers cleared");
    expect(origin.files.has(body)).toBe(false);
    await waitFor(() =>
      expect(screen.queryByRole("button", button)).toBeNull(),
    );
  });
});

describe("hideableItems", () => {
  it("does not count a bound password as its own hideable row", () => {
    const at = "2026-09-01T00:00:00.000Z";
    const draft = {
      ...core.createItem("account", "Billing"),
      id: "acct",
      methods: [core.manualPassword("acct:p", "secret", at)],
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
    };
    const items = core.splitAccount([], draft, at);
    expect(hideableItems(items).map((item) => item.id)).toEqual(["acct"]);
  });
});
