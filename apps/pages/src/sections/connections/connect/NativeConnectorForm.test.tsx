/** @vitest-environment jsdom */

import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import { connectPlan } from "@opensesame/app-core/lib/connect-plan.js";
import { nativeBrowserOAuthProfile } from "@opensesame/app-core/lib/native-browser-oauth-profile.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { NativeConnectorForm } from "./NativeConnectorForm.js";
import {
  configurableDescriptor,
  nativeUiBrowserView,
  nativeUiController,
  nativeUiDescriptor,
  nativeUiSigninDescriptor,
  nativeUiView,
} from "./native-connector-ui.test-support.js";
import { nativeDeviceProviderDescriptor } from "./native-device-provider-descriptor.js";

import { nativeProviderDescriptor } from "./native-provider-descriptor.js";

afterEach(cleanup);

function draw({
  descriptor = nativeUiDescriptor(),
  controller = nativeUiController(),
  view,
  wrapper,
}: {
  descriptor?: ReturnType<typeof nativeUiDescriptor>;
  controller?: ReturnType<typeof nativeUiController>;
  view?: ReturnType<typeof nativeUiView>;
  wrapper?: typeof MemoryRouter;
}) {
  const onChanged = vi.fn();
  const onFlash = vi.fn();
  const { container } = render(
    <NativeConnectorForm
      descriptor={descriptor}
      controller={controller}
      view={view}
      onChanged={onChanged}
      onFlash={onFlash}
    />,
    { wrapper },
  );
  return { onChanged, onFlash, container };
}

const keyLabel = "Algolia API key";
const passwordInput = { selector: 'input[type="password"]' };
const keyField = () => screen.getByLabelText(keyLabel, passwordInput);
const verifyButton = { name: "Verify and connect Algolia" };
const verify = () => userEvent.click(screen.getByRole("button", verifyButton));

async function enterCredentials() {
  await userEvent.type(
    screen.getByLabelText("Algolia application ID"),
    "app-human",
  );
  await userEvent.type(keyField(), "private-human-key");
}

it("keeps provider fields and credentials separate and waits for verified durable completion", async () => {
  const controller = nativeUiController();
  const pending = deferred<ReturnType<typeof nativeUiView>>();
  controller.configure.mockReturnValue(pending.promise);
  const { onChanged, onFlash } = draw({ controller });
  expect(keyField()).toHaveProperty("value", "");
  expect(screen.queryByRole("radio", { name: "Operator OAuth" })).toBeNull();
  expect(screen.queryByLabelText("Icon")).toBeNull();
  expect(screen.queryByLabelText("Connector name")).toBeNull();
  expect(screen.queryByText("App Scopes")).toBeNull();
  await enterCredentials();
  await verify();
  const owner = controller.configure.mock.calls[0]?.[0].owner;
  expect(owner?.signal).toBeInstanceOf(AbortSignal);
  expect(owner?.signal.aborted).toBe(false);
  expect(() => owner?.assertCurrent()).not.toThrow();
  expect(controller.configure).toHaveBeenCalledWith({
    owner,
    method: "api-key",
    displayName: "Algolia",
    icon: "",
    parameters: { application_id: "app-human" },
    credentials: { key: "private-human-key" },
    requestedScopes: {},
    targetIds: {},
  });
  expect(onChanged).not.toHaveBeenCalled();
  expect(onFlash).not.toHaveBeenCalled();
  expect(keyField()).toHaveProperty("value", "private-human-key");
  pending.resolve(nativeUiView());
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(owner?.signal.aborted).toBe(false);
  expect(() => owner?.assertCurrent()).toThrow("This configuration ended.");
  expect(keyField()).toHaveProperty("value", "");
  expect(onFlash).toHaveBeenCalledWith({
    tone: "ok",
    text: "Algolia access verified and saved on this device.",
  });
});

it("retains entered credentials and refreshes recovery state after refusal without echoing secrets", async () => {
  const controller = nativeUiController();
  controller.configure.mockRejectedValue(
    new Error("Provider refused private-human-key"),
  );
  const { onChanged, onFlash, container } = draw({ controller });
  await enterCredentials();
  await verify();
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(keyField()).toHaveProperty("value", "private-human-key");
  expect(container.textContent).not.toContain("private-human-key");
  expect(onFlash).toHaveBeenCalledWith({
    tone: "err",
    text: "Provider refused [credential removed]",
  });
});

it("does not turn a stored configuration into successful authorization", async () => {
  const view = nativeUiView();
  view.status = "configuration";
  view.verifiedAt = null;
  const controller = nativeUiController(view);
  const { onFlash } = draw({ controller });
  await enterCredentials();
  await verify();
  await waitFor(() =>
    expect(onFlash).toHaveBeenCalledWith({
      tone: "warn",
      text: "Complete Algolia sign-in to connect.",
    }),
  );
  expect(keyField()).toHaveProperty("value", "private-human-key");
});

it("keeps unavailable native routes disabled instead of offering invented OAuth fields", () => {
  const descriptor = nativeUiDescriptor();
  descriptor.methods = descriptor.methods.map((method) => ({
    ...method,
    available: false,
    unavailableReason: "No configured runtime for this method.",
  }));
  const controller = nativeUiController();
  draw({ controller, descriptor });
  expect(screen.queryByRole("button", verifyButton)).toBeNull();
  expect(
    screen.getByRole("img", {
      name: "Algolia has no supported browser connection method.",
    }),
  ).toBeTruthy();
  expect(screen.queryByLabelText(keyLabel, passwordInput)).toBeNull();
  expect(controller.configure).not.toHaveBeenCalled();
});

it("does not load a saved secret into an editable field", () => {
  const view = nativeUiView();
  view.configuration.parameters.key = "malformed-public-secret";
  draw({ view });
  expect(keyField()).toHaveProperty("value", "");
  expect(screen.getByLabelText("Algolia application ID")).toHaveProperty(
    "value",
    "app-1",
  );
});

it.each([false, true])(
  "opens only the compiled editor without admitting connection for saved=%s",
  async (saved) => {
    const controller = nativeUiController();
    const { onChanged, onFlash, container } = draw({
      controller,
      descriptor: configurableDescriptor(),
      view: saved ? nativeUiView() : undefined,
    });
    await enterCredentials();
    const connect = screen.getByRole("button", verifyButton);
    expect(connect).toHaveProperty("disabled", true);
    await userEvent.click(connect);
    const form = container.querySelector("form");
    if (!form) throw new Error("Actual compiled form missing");
    fireEvent.submit(form);
    expect(controller.configure).not.toHaveBeenCalled();
    expect(controller.connect).not.toHaveBeenCalled();
    expect(controller.authorize).not.toHaveBeenCalled();
    expect(controller.verify).not.toHaveBeenCalled();
    expect(controller.invoke).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(onFlash).not.toHaveBeenCalled();
  },
);
it("does not open a product-policy-refused editor even when configurable is present", () => {
  const controller = nativeUiController();
  draw({ controller, descriptor: configurableDescriptor(true) });
  expect(screen.queryByLabelText("Algolia application ID")).toBeNull();
  expect(screen.queryByRole("button", verifyButton)).toBeNull();
  expect(controller.configure).not.toHaveBeenCalled();
  expect(controller.connect).not.toHaveBeenCalled();
  expect(controller.invoke).not.toHaveBeenCalled();
});
it("switches configurable editors while both actual authorization routes remain unavailable", async () => {
  const descriptor = nativeUiDescriptor();
  for (const method of descriptor.methods) {
    method.available = false;
    method.configurable = true;
    if (method.id === "oauth")
      method.fields = [
        {
          id: "client_id",
          label: "Operator OAuth client ID",
          kind: "text",
          secret: false,
          required: true,
        },
      ];
  }
  const controller = nativeUiController();
  draw({ controller, descriptor });
  expect(screen.getByLabelText("Operator OAuth client ID")).toBeTruthy();
  await userEvent.click(screen.getByRole("radio", { name: "Algolia API key" }));
  expect(screen.getByLabelText("Algolia application ID")).toBeTruthy();
  expect(screen.queryByLabelText("Operator OAuth client ID")).toBeNull();
  await enterCredentials();
  expect(screen.getByRole("button", verifyButton)).toHaveProperty(
    "disabled",
    true,
  );
  expect(controller.configure).not.toHaveBeenCalled();
  expect(controller.connect).not.toHaveBeenCalled();
  expect(controller.invoke).not.toHaveBeenCalled();
});

it("retains the local icon as metadata and sends an explicit removal on the next verified save", async () => {
  const view = nativeUiView();
  view.configuration.icon = "data:image/png;base64,aWNvbg==";
  const controller = nativeUiController(view);
  draw({ controller, view });
  expect(
    screen.getByRole("img", { name: "Connector icon" }).getAttribute("src"),
  ).toBe(view.configuration.icon);
  await userEvent.type(keyField(), "private-entered-key");
  await verify();
  await waitFor(() => expect(controller.configure).toHaveBeenCalledOnce());
  expect(controller.configure.mock.calls[0]?.[0].icon).toBe(
    view.configuration.icon,
  );
  await userEvent.click(screen.getByRole("button", { name: "Remove icon" }));
  expect(screen.queryByRole("img", { name: "Connector icon" })).toBeNull();
  await userEvent.type(keyField(), "private-entered-key");
  await verify();
  await waitFor(() => expect(controller.configure).toHaveBeenCalledTimes(2));
  expect(controller.configure.mock.calls[1]?.[0].icon).toBe("");
});

it("uses shared image validation without saving an oversized file or exposing credentials", async () => {
  const controller = nativeUiController();
  draw({ controller, view: nativeUiView() });
  await userEvent.click(
    screen.getByText("Appearance", { selector: "summary" }),
  );
  await userEvent.upload(
    screen.getByLabelText("Icon"),
    new File([new Uint8Array(2 * 1024 * 1024 + 1)], "too-large.png", {
      type: "image/png",
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("img", { name: "The icon must be at most 2 MB." }),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole("img", { name: "Connector icon" })).toBeNull();
  expect(controller.configure).not.toHaveBeenCalled();
});

it("offers the real vault import destination for a companion without a false Connect action", () => {
  const descriptor = nativeDeviceProviderDescriptor("keepass", {
    has: () => false,
  });
  expect(descriptor).not.toBeNull();
  if (!descriptor) throw new Error("KeePass catalog descriptor missing");
  draw({ descriptor, wrapper: MemoryRouter });
  expect(
    screen
      .getByRole("link", { name: "Open Vault to import a supported export" })
      .getAttribute("href"),
  ).toBe("/vault?f=all");
  expect(
    screen.queryByRole("button", { name: /Verify and connect/ }),
  ).toBeNull();
  expect(screen.getByText(/into this vault as a local snapshot/)).toBeTruthy();
  // The links say what they are: KeePass's own help, not a stand-in for it.
  expect(
    screen
      .getByRole("link", { name: "KeePass documentation" })
      .getAttribute("href"),
  ).toBe("https://keepass.info/help/base/index.html");
  expect(screen.queryByLabelText("Icon")).toBeNull();
});

it("uses the provider sign-in controller on the first action without requiring cosmetic metadata", async () => {
  const controller = nativeUiController();
  const pending = deferred<ReturnType<typeof nativeUiView>>();
  controller.connect.mockReturnValue(pending.promise);
  const descriptor = nativeUiSigninDescriptor();
  const { onChanged, onFlash } = draw({ descriptor, controller });
  expect(screen.queryByLabelText("Icon")).toBeNull();
  expect(screen.queryByLabelText("Connector name")).toBeNull();
  expect(
    screen.getByRole("radio", { name: "Sign in", checked: true }),
  ).toBeTruthy();
  expect(screen.queryByLabelText(keyLabel, passwordInput)).toBeNull();
  const signIn = screen.getByRole("button", { name: "Sign in to Algolia" });
  await userEvent.click(signIn);
  expect(controller.connect).toHaveBeenCalledOnce();
  expect(controller.configure).not.toHaveBeenCalled();
  expect(controller.authorize).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect(onFlash).not.toHaveBeenCalled();
  expect(signIn).toHaveProperty("disabled", true);
  pending.resolve(nativeUiView());
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(onFlash).toHaveBeenCalledWith({
    tone: "ok",
    text: "Algolia access verified and saved on this device.",
  });
});

it.each(["google", "microsoft"])(
  "uses the compiled %s public form without sending registration-only fields",
  async (id) => {
    const plan = connectPlan(id);
    const profile = nativeBrowserOAuthProfile(id);
    if (!plan || !profile)
      throw new Error("Public browser provider contract missing");
    const descriptor = nativeProviderDescriptor(plan, {
      callbackUrl: "https://app.example/connect/native-callback",
      apiKey: { available: false },
      oauth: { available: true, profile },
      mcp: { available: false, actor: "mcp" },
    });
    const view = nativeUiBrowserView(id, profile);
    const controller = nativeUiController(view);
    controller.connect.mockResolvedValue(view);
    const { onChanged, onFlash } = draw({ descriptor, controller });
    expect(screen.queryByLabelText("Connector name")).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    await userEvent.type(
      screen.getByLabelText(`${profile.name} public client ID`),
      "public-browser-client",
    );
    await userEvent.click(
      screen.getByText("Sign-in options", { selector: "summary" }),
    );
    const registration = screen.getByLabelText(
      id === "google" ? "Authorized JavaScript origin" : "OAuth callback URL",
    );
    expect(registration).toHaveProperty("readOnly", true);
    await userEvent.click(
      screen.getByRole("button", { name: `Sign in to ${plan.name}` }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(view));
    expect(controller.connect).toHaveBeenCalledOnce();
    expect(controller.configure).not.toHaveBeenCalled();
    expect(onFlash).toHaveBeenCalledWith({
      tone: "ok",
      text: `${plan.name} access verified and saved on this device.`,
    });
    const sent = controller.connect.mock.calls[0]?.[0];
    expect(sent?.parameters).toEqual(
      id === "google"
        ? { client_id: "public-browser-client", token_auth_method: "provider" }
        : {
            client_id: "public-browser-client",
            tenant: "common",
            token_auth_method: "provider",
          },
    );
    expect(sent?.credentials).toEqual({});
    for (const scope of profile.requiredScopes)
      expect(sent?.requestedScopes.user).toContain(scope);
    expect(JSON.stringify(sent)).not.toContain("redirect_uri");
    expect(JSON.stringify(sent)).not.toContain("javascript_origin");
  },
);
