/** @vitest-environment jsdom */
import * as kv from "@opensesame/app-core/lib/kv.js";
import * as accessBootstrap from "@opensesame/app-core/lib/local-access-bootstrap.js";
import * as directory from "@opensesame/app-core/lib/local-directory.js";
import { localRequestFixture } from "@opensesame/app-core/lib/local-request.fixture.js";
import { withLocalIdentitySession } from "@opensesame/app-core/lib/local-sessions.js";
import { lockAllTombs } from "@opensesame/app-core/lib/vfs.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { LocalDirectoryPanel } from "./LocalDirectoryPanel.js";
import { useIdentityRailSnapshot } from "./use-local-directory.js";

const originalVault = { ...vaultHooksSeams };
afterEach(() => {
  cleanup();
  lockAllTombs();
  Object.assign(vaultHooksSeams, originalVault);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps new and reload as named icon keys, not text buttons", async () => {
  Object.assign(vaultHooksSeams, {
    useVaultStore: () => ({ activeTomb: () => "tomb" }),
  });
  // The real session fixture can settle storage into memory before this render.
  vi.spyOn(kv, "kvDurability").mockReturnValue("unknown");
  vi.spyOn(accessBootstrap, "ensureDefaultAccess").mockResolvedValue();
  vi.spyOn(directory, "readLocalDirectory").mockResolvedValue({
    version: 2,
    revision: 1,
    entries: [],
    memberships: [],
  });
  render(<LocalDirectoryPanel kind="person" />);
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "New person" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  const bar = screen.getByRole("group", { name: "People commands" });
  for (const name of ["New person", "Reload directory"]) {
    const control = screen.getByRole("button", { name });
    expect(control.textContent).toBe("");
    expect(control.querySelector("svg")).not.toBeNull();
    expect(control.getAttribute("title")).toBe(name);
    expect(control.className).toContain("icon-btn--sm");
    expect(bar.contains(control)).toBe(true);
  }
});

function Snapshot({ label }: { label: string }) {
  const snapshot = useIdentityRailSnapshot();
  return <output data-testid={label}>{snapshot.directory?.length ?? 0}</output>;
}

it("mounts sidebar and phone navigation without changing the sealed directory or invalidating a real session", async () => {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
  vi.stubGlobal("ArrayBuffer", new TextEncoder().encode("").buffer.constructor);
  const fixture = await localRequestFixture();
  const before = await directory.readLocalDirectory(fixture.tomb);
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ ...originalVault.useVault(), tomb: fixture.tomb }),
    useVaultStore: () => ({ activeTomb: () => fixture.tomb }),
  });
  render(
    <>
      <Snapshot label="sidebar" />
      <Snapshot label="phone" />
    </>,
  );
  await waitFor(() => {
    expect(screen.getByTestId("sidebar").textContent).toBe("3");
    expect(screen.getByTestId("phone").textContent).toBe("3");
  });
  expect(await directory.readLocalDirectory(fixture.tomb)).toEqual(before);
  expect(
    await withLocalIdentitySession(
      fixture.tomb,
      fixture.session,
      async (identity) => identity.principalId,
    ),
  ).toBe(fixture.personId);
});
