import { overlapCast } from "@opensesame/os-domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kvDelete, kvForgetAll, kvGet, kvSet } from "./kv.js";
import {
  PROJECTS_CONFIG_PATH,
  PROJECTS_KEY,
  activeProject,
  createProject,
  deleteProject,
  forgetDepartedProjects,
  hydrateProjectsFromVfs,
  listProjects,
  migrateProjectsToVfs,
  PERSONAL_PROJECT_ID as personal,
  projectScopedKeys,
  projectsState,
  refreshProjectsView,
  rehydrateProjects,
  renameProject,
  scopedKey,
  setActiveProject,
  subscribeProjects,
} from "./projects.js";
import { sealTestVault } from "./vault/passkey.test-support.js";
import { VaultStore } from "./vault/store.js";
import * as vfs from "./vfs.js";

afterEach(async () => {
  await vfs.vfsFlush();
  vfs.lockAllTombs();
  kvDelete(PROJECTS_KEY);
  kvDelete(vfs.TOMBS_REGISTRY_KEY);
  kvForgetAll();
  rehydrateProjects();
});

describe("project registry", () => {
  it("starts with the personal project active", () => {
    const state = projectsState();
    expect(state.projects.map((project) => project.id)).toEqual([personal]);
    expect(state.activeId).toBe(personal);
    expect(activeProject().kind).toBe("personal");
  });

  it("keeps legacy keys for the personal project and namespaces the rest", () => {
    expect(scopedKey("vault.header.v1", personal)).toBe("vault.header.v1");
    expect(scopedKey("vault.header.v1", "prj_x")).toBe(
      "project.prj_x.vault.header.v1",
    );
  });

  it("creates, swaps to, and deletes a project with its sealed keys", async () => {
    const project = await createProject("Work");
    expect(listProjects().map((entry) => entry.name)).toEqual([
      "Personal",
      "Work",
    ]);

    await setActiveProject(project.id);
    expect(activeProject().id).toBe(project.id);
    expect(scopedKey("vault.body.v1")).toBe(
      `project.${project.id}.vault.body.v1`,
    );

    // Seed a sealed blob under the project scope, then delete the project.
    kvSet(scopedKey("vault.body.v1", project.id), "sealed");
    await deleteProject(project.id);
    expect(kvGet(`project.${project.id}.vault.body.v1`)).toBeNull();
    // Deleting the active project falls back to personal.
    expect(activeProject().id).toBe(personal);
  });

  it("refuses duplicate names, empty names, and personal mutations", async () => {
    await createProject("Work");
    await expect(createProject("work")).rejects.toThrow(/already exists/);
    await expect(createProject("   ")).rejects.toThrow(/name/);
    await expect(deleteProject(personal)).rejects.toThrow(/cannot be deleted/);
    await expect(renameProject(personal, "Mine")).rejects.toThrow(
      /cannot be renamed/,
    );
  });

  it("renames a standard project", async () => {
    const project = await createProject("Work");
    await renameProject(project.id, "Client A");
    expect(nameOf(project.id)).toBe("Client A");
  });

  it("recovers from a corrupt boot record and trusts a live pointer", () => {
    kvSet(PROJECTS_KEY, "not-json");
    rehydrateProjects();
    expect(activeProject().id).toBe(personal);

    // The boot record is only a pointer now. A pointer naming a tomb with no
    // material is kept — a just-created project looks exactly like that until
    // its first header lands — and the tomb reads as an empty vault.
    kvSet(PROJECTS_KEY, JSON.stringify({ v: 1, activeId: "prj_gone" }));
    rehydrateProjects();
    expect(activeProject().id).toBe("prj_gone");
    expect(ids()).toEqual([personal, "prj_gone"]);
  });

  it("lists every per-project key for hydration and deletion", async () => {
    const project = await createProject("Work");
    const keys = projectScopedKeys(project.id);
    expect(keys).toContain(`project.${project.id}.vault.header.v1`);
    expect(keys).toContain(`project.${project.id}.site-broker.consents.v1`);
    expect(projectScopedKeys(personal)).toContain("vault.header.v1");
  });
});

describe("project registry sanitization", () => {
  it("falls back to defaults for non-object boot records", () => {
    kvSet(PROJECTS_KEY, JSON.stringify("just a string"));
    rehydrateProjects();
    expect(ids()).toEqual([personal]);
  });

  it("sanitizes a legacy full record as it seals into the tomb", async () => {
    // The full list lives sealed per tomb now; the repair rules run when the
    // legacy plaintext record migrates on unlock.
    const { mintVaultKey } = await import("@opensesame/vault-core/crypto.js");
    const { vaultKey } = await mintVaultKey();
    vfs.unlockTomb(personal, vaultKey);

    kvSet(
      PROJECTS_KEY,
      JSON.stringify({
        v: 1,
        activeId: "prj_b",
        projects: [
          null,
          "junk",
          { id: 42, name: "no" },
          { id: "prj_a", name: "Alpha" },
          { id: personal, name: "Forged Personal" },
          { id: "prj_b", name: "Beta", createdAt: "2026-01-01T00:00:00Z" },
        ],
      }),
    );
    await migrateProjectsToVfs(personal);
    const state = projectsState();
    // The personal project always exists exactly once, and first.
    expect(state.projects.map((p) => p.id)).toEqual([
      personal,
      "prj_a",
      "prj_b",
    ]);
    // Malformed entries get repaired rather than trusted.
    expect(state.projects[1]).toMatchObject({
      kind: "standard",
      createdAt: new Date(0).toISOString(),
    });
    expect(state.activeId).toBe("prj_b");
    // The plaintext key shrank to the boot pointer.
    const boot = overlapCast<{ activeId?: string; projects?: unknown }>(
      JSON.parse(kvGet(PROJECTS_KEY) ?? "{}"),
    );
    expect(boot.activeId).toBe("prj_b");
    expect(boot.projects).toBeUndefined();
  });

  it("notifies subscribers on rehydration and unsubscribes cleanly", async () => {
    let calls = 0;
    const unsubscribe = subscribeProjects(() => {
      calls += 1;
    });
    rehydrateProjects();
    expect(calls).toBe(1);
    unsubscribe();
    rehydrateProjects();
    expect(calls).toBe(1);
  });

  it("refuses an empty rename and unknown or no-op swaps", async () => {
    const project = await createProject("Work");
    await expect(renameProject(project.id, "  ")).rejects.toThrow(/name/);
    await expect(setActiveProject("prj_gone")).rejects.toThrow(
      /no longer exists/,
    );
    // Swapping to the already-active project is a no-op, not an error.
    await expect(setActiveProject(personal)).resolves.toBeUndefined();
    expect(activeProject().id).toBe(personal);
  });

  it("ignores deletion of a project that is not there", async () => {
    await expect(deleteProject("prj_gone")).resolves.toBeUndefined();
    expect(ids()).toEqual([personal]);
  });
});

const nameOf = (id: string) => listProjects().find((p) => p.id === id)?.name;
let store: VaultStore;
function installUnlockFixture() {
  afterEach(() => {
    store.lock();
  });
  beforeEach(() => {
    kvForgetAll();
    rehydrateProjects();
    store = new VaultStore();
  });
}
async function seal() {
  store.loadActiveProjectScope();
  await sealTestVault(store);
}
async function fork(id: string) {
  await setActiveProject(id);
  await store.forkUnlockedIntoActiveScope();
}
async function unlockPersonal() {
  store.loadActiveProjectScope();
  await store.unlockWithPasskey();
  await hydrateProjectsFromVfs(personal);
}
describe("a project's name survives its first unlock (ADR 0089)", () => {
  installUnlockFixture();
  it("keeps the name typed on the front door until the tomb can seal it", async () => {
    const { id } = await createProject("Side");
    expect(nameOf(id)).toBe("Side");
    await setActiveProject(id);
    await seal();
    await hydrateProjectsFromVfs(id);
    expect(nameOf(id)).toBe("Side");
    expect(listProjects()[0]?.id).toBe(personal);
  });
  it("seals the name into a shared-key project's own view when it is forked", async () => {
    await seal();
    const { id } = await createProject("Work");
    await fork(id);
    await setActiveProject(personal);
    store.loadActiveProjectScope();
    await store.unlockWithPasskey();
    await setActiveProject(id);
    await store.openActiveScopeWithCurrentKey();
    expect(nameOf(id)).toBe("Work");
  });
});
describe("the unlock-time scrub (ADR 0143)", () => {
  installUnlockFixture();
  it("drops a vault that left, and keeps the others' names when the rewrite fails", async () => {
    await seal();
    // Personal must name both siblings before either fork.
    const work = await createProject("Work");
    const trip = await createProject("Trip");
    await fork(work.id);
    await fork(trip.id);
    await setActiveProject(personal);
    store.lock();
    await vfs.unregisterTomb(trip.id);
    const { writeRaw } = vfs.vfsSeams;
    vfs.vfsSeams.writeRaw = (key, value) =>
      key.endsWith(PROJECTS_CONFIG_PATH)
        ? Promise.reject(new Error("QuotaExceededError"))
        : writeRaw(key, value);
    try {
      await unlockPersonal();
    } finally {
      vfs.vfsSeams.writeRaw = writeRaw;
    }
    expect(listProjects().map((p) => [p.id, p.name])).toEqual([
      [personal, "Personal"],
      [work.id, "Work"],
    ]);
  });
});
async function siblings() {
  await seal();
  const work = await createProject("Work");
  await fork(work.id);
  const trip = await createProject("Trip");
  await fork(trip.id);
  await setActiveProject(personal);
  store.lock();
  await unlockPersonal();
  return { work: work.id, trip: trip.id };
}
const ids = () => listProjects().map((p) => p.id);
async function sealedView() {
  const bytes = await vfs.readFile(personal, PROJECTS_CONFIG_PATH);
  return new TextDecoder().decode(bytes);
}
describe("the list after unlock (ADR 0143)", () => {
  installUnlockFixture();
  it("keeps creation order, and a project nobody sealed yet, across an unlock", async () => {
    const { work, trip } = await siblings();
    const draft = await createProject("Draft");
    expect(vfs.listTombs()).toContain(draft.id);
    store.lock();
    await unlockPersonal();
    expect(ids()).toEqual([personal, work, trip, draft.id]);
    expect(nameOf(draft.id)).toBe("Draft");
  });
});
describe("a vault that left is not listed by its siblings (ADR 0143)", () => {
  installUnlockFixture();
  it("scrubs the name from a sibling's sealed view on its next unlock", async () => {
    const { work, trip } = await siblings();
    expect(await sealedView()).toContain("Work");
    store.lock();
    await vfs.unregisterTomb(work);
    await unlockPersonal();
    expect(ids()).toContain(trip);
    expect(ids()).not.toContain(work);
    const view = await sealedView();
    expect(view).not.toContain("Work");
    expect(view).not.toContain(work);
    expect(view).toContain(trip);
    await vfs.registerTomb(work);
    await refreshProjectsView();
    expect(ids()).toContain(work);
    expect(vfs.listTombs()).toContain(work);
    await setActiveProject(trip);
    await vfs.unregisterTomb(trip);
    await forgetDepartedProjects([trip]);
    expect(ids()).not.toContain(trip);
    expect(await sealedView()).not.toContain(trip);
    store.lock();
    rehydrateProjects();
    expect(ids()).not.toContain(trip);
  });
});
