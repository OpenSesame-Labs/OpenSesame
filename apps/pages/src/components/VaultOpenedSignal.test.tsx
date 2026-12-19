/** @vitest-environment jsdom */
import {
  guidanceSeams,
  loadGuidance,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Recommender, recommenderSeams } from "./Recommender.js";
import { VaultOpenedSignal } from "./VaultOpenedSignal.js";

const vault = vi.hoisted(() => ({
  status: "unlocked" as string,
  guest: false as boolean | undefined,
}));
vi.mock("../lib/vault/hooks.js", () => ({ useVault: () => vault }));

const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...recommenderSeams };
let stored: string | null = null;

/** The shell's order: the recommender listens, then the vault says it opened. */
function open() {
  return render(
    <MemoryRouter initialEntries={["/vault"]}>
      <Recommender />
      <VaultOpenedSignal />
    </MemoryRouter>,
  );
}

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(recommenderSeams.delayMs + 5);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  stored = null;
  vault.status = "unlocked";
  vault.guest = false;
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
  setGuidanceMode("offer");
  recommenderSeams.useDevice = () => ({
    featureOn: () => false,
    featureAvailable: () => true,
    integrationDrawn: (id) => id === "backups",
    approved: [],
  });
  recommenderSeams.backupSaved = () => false;
});
afterEach(() => {
  cleanup();
  clearNotices();
  Object.assign(guidanceSeams, originalGuidance);
  Object.assign(recommenderSeams, originalSeams);
  vi.useRealTimers();
});

describe("opening a vault", () => {
  it("recommends setting up backups the first time, with one worded key", async () => {
    open();
    await settle();
    const [notice] = listNotices();
    expect(notice?.id).toBe("recommend.backups");
    expect(notice?.title).toBe("Back this vault up automatically");
    expect(notice?.act?.label).toBe("Set up backups");
    expect(notice?.open?.to).toBe("/settings/integrations#integration-backups");
    expect(loadGuidance().recommendations).toEqual(["backups"]);
  });

  it("does not recommend it again on the next sign-in", async () => {
    open();
    await settle();
    cleanup();
    clearNotices();
    open();
    await settle();
    expect(listNotices()).toEqual([]);
  });

  it("says nothing when a backup is already saved", async () => {
    recommenderSeams.backupSaved = () => true;
    open();
    await settle();
    expect(listNotices()).toEqual([]);
    // Not recorded as made: a vault whose backup is later removed still hears it.
    expect(loadGuidance().recommendations).toEqual([]);
  });

  it("says nothing for a guest session", async () => {
    vault.guest = true;
    open();
    await settle();
    expect(listNotices()).toEqual([]);
  });

  it("says nothing when this build draws no backups section", async () => {
    recommenderSeams.useDevice = () => ({
      featureOn: () => false,
      featureAvailable: () => true,
      integrationDrawn: () => false,
      approved: [],
    });
    open();
    await settle();
    expect(listNotices()).toEqual([]);
  });
});
