/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ConfigSelections } from "./ConfigSelections.js";
import { NativeConnectorForm } from "./NativeConnectorForm.js";
import { NativeConnectorSummary } from "./NativeConnectorSummary.js";
import type { NativeField, NativeScopeGroup } from "./native-connector-ui.js";
import {
  nativeUiController,
  nativeUiDescriptor,
  nativeUiView,
} from "./native-connector-ui.test-support.js";

afterEach(cleanup);
const verify = "Verify and connect Algolia";
const keep = "Leave blank to keep the saved credential.";
const apiKey = "Algolia API key";
const client = "Public client ID";
const button = (name = verify) => screen.getByRole("button", { name });
const password = () =>
  screen.getByLabelText(apiKey, { selector: 'input[type="password"]' });

type View = ReturnType<typeof nativeUiView>;
function props<V extends View | undefined>(
  view: V,
  descriptor = nativeUiDescriptor(),
) {
  const controller = nativeUiController(view);
  return { view, descriptor, controller, onChanged: vi.fn(), onFlash: vi.fn() };
}

function form(view: View | undefined, descriptor = nativeUiDescriptor()) {
  const options = props(view, descriptor);
  render(<NativeConnectorForm {...options} />);
  const { configure, remove } = options.controller;
  async function submit(target = button()) {
    await userEvent.click(target);
    await waitFor(() => expect(configure).toHaveBeenCalledOnce());
    return configure.mock.calls[0][0];
  }
  return { configure, remove, submit };
}

async function replace(label: string, text: string) {
  const input = screen.getByLabelText(label);
  await userEvent.clear(input);
  await userEvent.type(input, text);
}

function textField(id: string, label: string, secret = false) {
  return { id, label, kind: "text", secret, required: true } as const;
}

function oauth(
  label: string,
  scopeGroups: NativeScopeGroup[] = [],
  ...extra: NativeField[]
) {
  const descriptor = nativeUiDescriptor();
  const fields = [textField("client_id", client), ...extra];
  descriptor.methods = [
    { id: "oauth", label, available: true, scopeGroups, fields },
  ];
  return descriptor;
}

it("locks the method of a saved connection until its existing removal finishes", async () => {
  const descriptor = nativeUiDescriptor();
  descriptor.methods = descriptor.methods.map((method) => ({
    ...method,
    available: true,
  }));
  const { submit, remove } = form(nativeUiView(), descriptor);
  const selected = screen.getByRole("radio", { name: apiKey });
  const alternate = screen.getByRole("radio", { name: "Operator OAuth" });
  expect(selected.getAttribute("aria-checked")).toBe("true");
  expect(selected.getAttribute("aria-disabled")).toBe("true");
  expect(alternate.getAttribute("aria-disabled")).toBe("true");
  await userEvent.click(alternate);
  expect(selected.getAttribute("aria-checked")).toBe("true");
  await userEvent.type(password(), "new-private-key");
  expect((await submit()).method).toBe("api-key");
  expect(remove).not.toHaveBeenCalled();
});

it("does not switch a saved unavailable method into a different available driver", () => {
  const view = nativeUiView();
  view.configuration.method = "mcp";
  const { configure } = form(view);
  expect(screen.queryByRole("button", { name: verify })).toBeNull();
  expect(screen.queryByRole("radio", { name: apiKey })).toBeNull();
  expect(configure).not.toHaveBeenCalled();
});

it("initializes the saved public OAuth client ID from its dedicated configuration field", async () => {
  const view = nativeUiView();
  view.configuration.method = "oauth";
  view.configuration.clientId = "saved-public-client";
  view.configuration.parameters = { client_id: "outdated-parameter" };
  const { submit } = form(view, oauth("Public browser OAuth"));
  expect(screen.getByLabelText(client)).toHaveProperty(
    "value",
    "saved-public-client",
  );
  await replace("Connector name", "Renamed connection");
  const saved = await submit();
  expect(saved.parameters).toEqual({ client_id: "saved-public-client" });
  expect(saved.displayName).toBe("Renamed connection");
});

it("renders an identity-only provider action result without inventing an empty resource count", async () => {
  const options = props(nativeUiView());
  const label = "Read verified access";
  const id = "provider.read";
  options.descriptor.actions = [
    { id, label, available: true, fields: [], resultOrigins: [] },
  ];
  const result = "Restricted integration access verified";
  const { invoke } = options.controller;
  invoke.mockResolvedValue({ label: result, items: [] });
  const { container } = render(
    <NativeConnectorSummary {...options} onRemoved={vi.fn()} />,
  );
  await userEvent.click(button(label));
  expect(await screen.findByText(result, { selector: "output" })).toBeTruthy();
  expect(container.textContent).not.toContain("none found");
  expect(invoke).toHaveBeenCalledWith(id, {}, expect.any(AbortSignal));
});

it("allows a verified name edit with blank primary and secondary credentials, without loading them", async () => {
  const descriptor = nativeUiDescriptor();
  const primary = descriptor.methods[0];
  const label = "Secondary credential";
  const secondary = textField("secondary", label, true);
  descriptor.methods = [{ ...primary, fields: [...primary.fields, secondary] }];
  const { submit } = form(nativeUiView(), descriptor);
  expect(password()).toHaveProperty("value", "");
  expect(screen.getByLabelText(label)).toHaveProperty("value", "");
  expect(screen.getAllByRole("img", { name: keep })).toHaveLength(2);
  await replace("Connector name", "Renamed verified connector");
  const target = button();
  expect(target).toHaveProperty("disabled", false);
  const saved = await submit(target);
  expect(saved.credentials).toEqual({ key: "", secondary: "" });
  expect(saved.displayName).toBe("Renamed verified connector");
});

it("requires a new private credential after a public application binding changes", async () => {
  const { submit, configure } = form(nativeUiView());
  await replace("Algolia application ID", "different-application");
  const target = button();
  expect(target).toHaveProperty("disabled", true);
  expect(screen.queryByRole("img", { name: keep })).toBeNull();
  await userEvent.click(target);
  expect(configure).not.toHaveBeenCalled();
  await userEvent.type(password(), "fresh-private-key");
  expect((await submit(target)).credentials).toEqual({
    key: "fresh-private-key",
  });
});

it.each(["configuration", "reauthorize", "cleanup"] as const)(
  "does not offer credential retention for an unverified %s record",
  (status) => {
    const view = nativeUiView();
    view.status = status;
    view.verifiedAt = null;
    form(view);
    expect(screen.queryByRole("img", { name: keep })).toBeNull();
    expect(button()).toHaveProperty("disabled", true);
  },
);

it("keeps mandatory account-verification permissions selected while allowing optional scopes to change", async () => {
  const label = "User permissions";
  const requiredScopes = ["account.read"];
  const choices = [
    permission("account.read", "Verify the account", false),
    permission("items.read", "Optional item access"),
  ];
  const descriptor = oauth("Public browser application", [
    { actor: "user", label, requiredScopes, choices },
  ]);
  const view = nativeUiView();
  view.configuration.method = "oauth";
  view.configuration.clientId = "public-client";
  view.configuration.requestedScopes = {
    user: ["items.read"],
    unrelated: ["unlisted"],
  };
  const { submit } = form(view, descriptor);
  await expand(label);
  const required = checkbox("account.read (required)");
  expect(required).toHaveProperty("checked", true);
  expect(required).toHaveProperty("disabled", true);
  await userEvent.click(required);
  await userEvent.click(checkbox("items.read"));
  expect((await submit()).requestedScopes).toEqual({ user: ["account.read"] });
});

function permission(name: string, description: string, selected = true) {
  return { name, description, default: selected };
}
function expand(label: string) {
  return userEvent.click(screen.getByLabelText(label, { selector: "summary" }));
}
function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

it("does not change existing configurable selection controls when required choices are absent", async () => {
  const onChange = vi.fn();
  render(
    <ConfigSelections
      label="App Scopes"
      selected={["read"]}
      choices={[permission("read", "Read workspace")]}
      onChange={onChange}
    />,
  );
  await expand("App Scopes");
  const choice = checkbox("read");
  expect(choice).toHaveProperty("disabled", false);
  await userEvent.click(choice);
  expect(onChange).toHaveBeenCalledWith([]);
});

function pinned(id: string, label: string, defaultValue: string): NativeField {
  const url = {
    kind: "url",
    secret: false,
    required: false,
    readOnly: true,
  } as const;
  return { ...url, id, label, defaultValue };
}

it("shows callback registration metadata without sending it as a provider parameter", async () => {
  const callback = "OAuth callback URL";
  const url = "https://app.example/connect/callback";
  const redirect = {
    ...pinned("redirect_uri", callback, url),
    displayOnly: true,
  };
  const origin = "Pinned provider origin";
  const instance = pinned("instance_url", origin, "https://gitlab.com");
  const descriptor = oauth("Public OAuth", [], redirect, instance);
  const { submit } = form(undefined, descriptor);
  expect(screen.getByLabelText(callback)).toHaveProperty("readOnly", true);
  await userEvent.type(screen.getByLabelText(client), "browser-app");
  const saved = await submit(button("Sign in to Algolia"));
  expect(saved.parameters).toEqual({
    client_id: "browser-app",
    instance_url: "https://gitlab.com",
  });
  expect(saved.credentials).toEqual({});
});
