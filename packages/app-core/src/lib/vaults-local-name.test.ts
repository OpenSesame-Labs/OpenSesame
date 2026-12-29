import { expect, it, vi } from "vitest";
import { identitySeams } from "./identity.js";
import {
  activeProject,
  createProject,
  deleteProject,
  forgetDepartedProjects,
} from "./projects.js";
import { sealTestVault } from "./vault/passkey.test-support.js";
import { vaultStore } from "./vault/store.js";
import {
  listDeviceVaults,
  openVaultLabel,
  renameVaultForMe,
  vaultLabel,
} from "./vaults.js";
import { PERSONAL_TOMB } from "./vfs.js";

it("seals a personal alias, keeps the original name and restores it on reset", async () => {
  await sealTestVault(vaultStore);
  await renameVaultForMe(PERSONAL_TOMB, "  Home  ");
  expect(openVaultLabel()).toBe("Home");
  expect(listDeviceVaults()[0]?.label).toBe("Home");
  expect(activeProject().name).toBe("Personal");
  expect(vaultLabel(activeProject())).toBe("personal");
  const creating = createProject("Other vault");
  await renameVaultForMe(PERSONAL_TOMB, "During registration");
  const other = await creating;
  expect(openVaultLabel()).toBe("During registration");
  const deleting = deleteProject(other.id);
  await renameVaultForMe(PERSONAL_TOMB, "Home");
  await deleting;
  expect(openVaultLabel()).toBe("Home");
  const traveling = await createProject("Travel");
  await forgetDepartedProjects([traveling.id]);
  expect(openVaultLabel()).toBe("Home");
  const first = renameVaultForMe(PERSONAL_TOMB, "First");
  const user = vi.spyOn(identitySeams, "currentSession").mockReturnValue({
    principalId: "another",
    issuerOrigin: "https://test.invalid",
    accessToken: "",
  });
  expect(openVaultLabel()).toBe("personal");
  await Promise.all([first, renameVaultForMe(PERSONAL_TOMB, "Other")]);
  expect(openVaultLabel()).toBe("Other");
  user.mockRestore();
  expect(openVaultLabel()).toBe("First");
  vaultStore.lock();
  expect(openVaultLabel()).toBe("personal");
  await expect(renameVaultForMe(PERSONAL_TOMB, "Locked")).rejects.toThrow();
  await vaultStore.unlockWithPasskey();
  expect(openVaultLabel()).toBe("First");
  await renameVaultForMe(PERSONAL_TOMB, "");
  expect(openVaultLabel()).toBe("personal");
  vaultStore.lock();
});

it("discards a local guest name on lock", async () => {
  await vaultStore.createGuest();
  expect(listDeviceVaults().at(-1)?.label).toBe("session");
  await renameVaultForMe(vaultStore.activeTomb(), "Scratch");
  expect(openVaultLabel()).toBe("Scratch");
  expect(listDeviceVaults().at(-1)?.label).toBe("Scratch");
  vaultStore.lock();
  await vaultStore.createGuest();
  expect(openVaultLabel()).toBe("session");
  vaultStore.lock();
});
