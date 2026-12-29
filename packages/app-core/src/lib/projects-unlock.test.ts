import { beforeEach, describe, expect, it } from "vitest";
import { kvForgetAll } from "./kv.js";
import * as projects from "./projects.js";
import { sealTestVault } from "./vault/passkey.test-support.js";
import { VaultStore } from "./vault/store.js";
import * as vfs from "./vfs.js";

const personal = projects.PERSONAL_PROJECT_ID;
const nameOf = (id: string) =>
  projects.listProjects().find((p) => p.id === id)?.name;
let store: VaultStore;
function reset() {
  kvForgetAll();
  projects.rehydrateProjects();
}
beforeEach(() => {
  reset();
  store = new VaultStore();
  return async () => {
    store.lock();
    await vfs.vfsFlush();
    vfs.lockAllTombs();
    reset();
  };
});
async function seal() {
  store.loadActiveProjectScope();
  await sealTestVault(store);
}
async function fork(id: string) {
  await projects.setActiveProject(id);
  await store.forkUnlockedIntoActiveScope();
}
async function unlockPersonal() {
  store.loadActiveProjectScope();
  await store.unlockWithPasskey();
  await projects.hydrateProjectsFromVfs(personal);
}
describe("a project's name survives its first unlock (ADR 0089)", () => {
  it("keeps the name typed on the front door until the tomb can seal it", async () => {
    const { id } = await projects.createProject("Side");
    expect(nameOf(id)).toBe("Side");
    await projects.setActiveProject(id);
    await seal();
    await projects.hydrateProjectsFromVfs(id);
    expect(nameOf(id)).toBe("Side");
    expect(projects.listProjects()[0]?.id).toBe(personal);
  });
  it("seals the name into a shared-key project's own view when it is forked", async () => {
    await seal();
    const { id } = await projects.createProject("Work");
    await fork(id);
    await projects.setActiveProject(personal);
    store.loadActiveProjectScope();
    await store.unlockWithPasskey();
    await projects.setActiveProject(id);
    await store.openActiveScopeWithCurrentKey();
    expect(nameOf(id)).toBe("Work");
  });
});
describe("the unlock-time scrub (ADR 0143)", () => {
  it("drops a vault that left, and keeps the others' names when the rewrite fails", async () => {
    await seal();
    // Personal must name both siblings before either fork.
    const work = await projects.createProject("Work");
    const trip = await projects.createProject("Trip");
    await fork(work.id);
    await fork(trip.id);
    await projects.setActiveProject(personal);
    store.lock();
    await vfs.unregisterTomb(trip.id);
    const { writeRaw } = vfs.vfsSeams;
    vfs.vfsSeams.writeRaw = (key, value) =>
      key.endsWith(projects.PROJECTS_CONFIG_PATH)
        ? Promise.reject(new Error("QuotaExceededError"))
        : writeRaw(key, value);
    try {
      await unlockPersonal();
    } finally {
      vfs.vfsSeams.writeRaw = writeRaw;
    }
    expect(projects.listProjects().map((p) => [p.id, p.name])).toEqual([
      [personal, "Personal"],
      [work.id, "Work"],
    ]);
  });
});
