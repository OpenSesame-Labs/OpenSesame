/** @vitest-environment jsdom */
import { connectPlan } from "@opensesame/app-core/lib/connect-plan.js";
import { packSeams } from "@opensesame/app-core/lib/type-packs/installer.js";
import { readStoredPacks } from "@opensesame/app-core/lib/type-packs/persist.js";
import {
  resetPackStateForTests,
  statusOf,
} from "@opensesame/app-core/lib/type-packs/state.js";
import { dropPack } from "@opensesame/vault-item-types";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { NativeConnectorFields } from "./connect/NativeConnectorFields.js";
import { providerApiKeyFields } from "./connect/native-provider-fields.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  dropPack("api-key");
  resetPackStateForTests();
});

it("offers only the visible credential type and installs it on request without submitting", async () => {
  dropPack("api-key");
  dropPack("ssh-key");
  const method = connectPlan("algolia")?.methods.find(
    (entry) => entry.kind === "api-key",
  );
  if (!method?.preset) throw new Error("Missing API key preset");
  const fields = providerApiKeyFields("Algolia", method.preset);
  const submit = vi.fn();
  const fetch = vi
    .spyOn(packSeams, "fetchText")
    .mockRejectedValueOnce(new Error("Offline"));
  const form = (show: boolean) => (
    <form onSubmit={submit}>
      <NativeConnectorFields
        method={{
          id: "api-key",
          label: "API key",
          available: true,
          scopeGroups: [],
          fields: fields.map((field) => ({
            ...field,
            when: { fieldId: "mode", value: "key" },
          })),
        }}
        values={{ mode: show ? "key" : "none" }}
        scopes={{}}
        onValue={vi.fn()}
        onScopes={vi.fn()}
      />
    </form>
  );
  const view = render(form(false));
  expect(screen.queryByRole("button", { name: /Install/ })).toBeNull();
  view.rerender(form(true));
  const install = screen.getByRole("button", { name: "Install API key type" });
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.click(install);
  await userEvent.click(
    await screen.findByRole("button", { name: "Retry installing API key" }),
  );
  await screen.findByText("API key is available in your vault.");
  expect(readStoredPacks().has("api-key")).toBe(true);
  expect(statusOf("ssh-key").phase).toBe("off");
  expect(submit).not.toHaveBeenCalled();
  view.unmount();
  render(form(true));
  expect(screen.queryByRole("button", { name: /Install/ })).toBeNull();
});
