/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ShareGrantForm } from "./ShareGrantForm.js";

afterEach(cleanup);

const scopes = {
  folders: [{ id: "fold-1", label: "Work" }],
  items: [{ id: "item-1", label: "Work / API key" }],
};

const alice = { id: "person-1", name: "Alice", kind: "person" };
const item = {
  resourceKind: "item",
  resourceId: "item-1",
  resourceLabel: "Work / API key",
} as const;
type Form = ComponentProps<typeof ShareGrantForm>;
function show(
  identities: Form["identities"],
  initialResourceId?: string,
  onSave: Form["onSave"] = vi.fn(),
) {
  render(
    <ShareGrantForm
      identities={identities}
      scopes={scopes}
      initialKind={initialResourceId ? "item" : undefined}
      initialResourceId={initialResourceId}
      busy={false}
      onCancel={() => undefined}
      onSave={onSave}
    />,
  );
  return (expected: Partial<Parameters<Form["onSave"]>[0]>) =>
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining(expected));
}
const choose = (label: string, value: string) =>
  userEvent.selectOptions(screen.getByLabelText(label), value);
const submit = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

it("shares the already-selected item with a chosen identity", async () => {
  const expectSaved = show([alice], "item-1");
  expect(screen.queryByLabelText("Resource")).toBeNull();
  expect(screen.queryByLabelText("Item")).toBeNull();
  await choose("Identity", "person-1");
  await submit("Grant");
  expectSaved({ principalId: "person-1", ...item });
});

it("does not fall back to another item when the requested item is unavailable", () => {
  show([alice], "missing-item", () => undefined);
  // A draft that cannot be saved yet is a mark on the field, not an alert.
  expect(
    screen.getByRole("img", {
      name: "That item is no longer available to share. Choose another item or resource.",
    }),
  ).toBeTruthy();
  expect(screen.getByText("Item unavailable")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Grant" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("disambiguates duplicate identity names with distinct option labels", async () => {
  const expectSaved = show([alice, { ...alice, id: "person-2" }]);
  const options = screen.getByLabelText("Identity").querySelectorAll("option");
  expect([...options].map((option) => option.textContent)).toEqual([
    "Choose an identity",
    "Alice (person-1)",
    "Alice (person-2)",
  ]);
  await choose("Identity", "person-2");
  await submit("Grant");
  expectSaved({ principalId: "person-2" });
});

it("requests approval for an application folder grant and for an agent item grant", async () => {
  const expectSaved = show([
    { id: "app-1", name: "Payroll", kind: "application" },
    { id: "agent-1", name: "Helper", kind: "agent" },
  ]);
  await choose("Identity", "app-1");
  await choose("Resource", "Folder");
  await choose("Folder", "Work");
  await choose("Policy", "Read");
  await submit("Request approval");
  expectSaved({
    principalId: "app-1",
    resourceKind: "folder",
    resourceId: "fold-1",
    resourceLabel: "Work",
    policy: "read",
  });

  await choose("Identity", "agent-1");
  await choose("Resource", "Item");
  await choose("Item", "Work / API key");
  await submit("Request approval");
  expectSaved({ principalId: "agent-1", ...item });
});
