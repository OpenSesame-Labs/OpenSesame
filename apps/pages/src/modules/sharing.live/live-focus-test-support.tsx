/** @vitest-environment jsdom */
/** Shared session, routing and keyboard fixtures for the live sharing screens. */
import { holdLiveLink } from "@opensesame/app-core/lib/live/link.js";
import { FakeNet } from "@opensesame/app-core/lib/live/live-fakes.js";
import {
  currentGuest,
  currentHost,
  endHosting,
  leaveLive,
  liveSeams,
} from "@opensesame/app-core/lib/live/session.js";
import { DIRECT_TRANSPORT } from "@opensesame/app-core/lib/live/transport.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { type VaultItem, createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { withPassword } from "../../sections/vault/account.test-support.js";
import { LiveJoinRoute } from "./LiveJoinRoute.js";
import { LiveSharePanel } from "./LiveSharePanel.js";
import { clearJoinDraft, liveUiSeams } from "./live-hooks.js";
import { liveItemPickerCheckboxName } from "./live-item-picker-test.js";
import { transportSeams } from "./live-transport-hooks.js";

export const github = createItem("account", "GitHub");
github.username = "octo";
export const githubPassword = "correct horse battery staple";
withPassword(github, githubPassword);

/** What a browser does when the control holding the keyboard is disabled. */
function browserFocusFixup(): MutationObserver {
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const held = document.activeElement;
      if (record.target !== held || !(held instanceof HTMLElement)) continue;
      if (!held.hasAttribute("disabled")) continue;
      held.removeAttribute("disabled");
      held.blur();
      held.setAttribute("disabled", "");
    }
  });
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["disabled"],
    subtree: true,
  });
  return observer;
}

function directSession() {
  transportSeams.read = async () => DIRECT_TRANSPORT;
  liveUiSeams.joinUrl = () => "https://example.test/OpenSesame/";
  Object.assign(vaultHooksSeams, {
    useCopySecret: () => async () => "copied" as const,
  });
}

/** A fresh network per test. Routes can supply an editable transport instead. */
export function installLiveTests(items: VaultItem[], setup = directSession) {
  const originalHooks = { ...vaultHooksSeams };
  const originalLive = { ...liveSeams };
  const originalUi = { ...liveUiSeams };
  const originalTransport = { ...transportSeams };
  let net: FakeNet;
  beforeEach(() => {
    net = new FakeNet();
    transportSeams.tomb = () => "personal";
    Object.assign(vaultHooksSeams, {
      useVault: () => ({
        ...vaultStore.getSnapshot(),
        status: "unlocked" as const,
        items: [...items],
      }),
    });
    liveSeams.items = () => [...items];
    liveUiSeams.transport = net.transports();
    setup();
  });
  afterEach(() => {
    clearJoinDraft();
    leaveLive();
    endHosting();
    cleanup();
    Object.assign(vaultHooksSeams, originalHooks);
    Object.assign(liveSeams, originalLive);
    Object.assign(liveUiSeams, originalUi);
    Object.assign(transportSeams, originalTransport);
  });
  return () => net;
}

export function installLiveFocusTests(): void {
  installLiveTests([github]);
  let fixup: MutationObserver;
  beforeEach(() => {
    fixup = browserFocusFixup();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fixup.disconnect();
  });
}

export function press(element: HTMLElement) {
  act(() => element.focus());
  fireEvent.click(element);
}

export function submit(field: HTMLElement) {
  const form = field.closest("form");
  if (!form) throw new Error("a field with no form");
  fireEvent.submit(form);
}

export function enter(field: HTMLElement) {
  act(() => field.focus());
  submit(field);
}

export function type(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

export const held = () => document.activeElement;

export async function landsOn(element: Element | null | undefined) {
  await waitFor(() => expect(held()).toBe(element));
}

export async function host(
  admission: "invite" | "open" = "invite",
  values?: "read" | "use" | "edit",
) {
  const rendered = render(<LiveSharePanel />);
  // The form lives under Advanced now; a person unfolds it to use it.
  const advanced = rendered.container.querySelector("details");
  if (advanced) advanced.open = true;
  const panel = within(rendered.container);
  await panel.findByRole("img", { name: /^Direct/ });
  type(panel.getByLabelText("Session name"), "Team");
  type(panel.getByLabelText("Share"), "items");
  fireEvent.click(
    panel.getByRole("checkbox", { name: liveItemPickerCheckboxName(github) }),
  );
  if (values) type(panel.getByLabelText("Values"), values);
  type(panel.getByLabelText("Who gets in"), admission);
  return panel;
}

export function renderJoin() {
  return render(
    <MemoryRouter>
      <LiveJoinRoute />
    </MemoryRouter>,
  );
}

export function openJoin() {
  return within(renderJoin().container);
}

async function requestCode(joiner: ReturnType<typeof within>) {
  await joiner.findByRole("button", { name: "Copy your join request" });
  const status = currentGuest()?.status;
  return status?.at === "request" ? status.code : "";
}

/** The joiner asks: the request code the page made for them to send. */
export async function ask(joiner: ReturnType<typeof within>, name: string) {
  type(joiner.getByLabelText("Your name"), name);
  fireEvent.click(joiner.getByRole("button", { name: "Ask to join" }));
  return requestCode(joiner);
}

/** A code, pasted into a labelled field and committed with its key. */
export function paste(
  where: ReturnType<typeof within>,
  label: string,
  key: string,
  text: string,
) {
  type(where.getByLabelText(label), text);
  fireEvent.click(where.getByRole("button", { name: key }));
}

export async function hosted(values: "read" | "use" | "edit" = "use") {
  const panel = await host("invite", values === "use" ? undefined : values);
  press(panel.getByRole("button", { name: "Share this vault" }));
  await panel.findByRole("img", { name: "Live" });
  const session = currentHost();
  holdLiveLink(session?.link ?? null);
  return { panel, session };
}

export async function asked(joiner: ReturnType<typeof within>, code: string) {
  type(joiner.getByLabelText("Code"), code);
  type(joiner.getByLabelText("Your name"), "Ada");
  enter(joiner.getByLabelText("Your name"));
  return requestCode(joiner);
}

export async function pairedJoiner(values: "read" | "use" | "edit" = "use") {
  const { panel, session } = await hosted(values);
  const joiner = openJoin();
  const request = await asked(joiner, session?.code ?? "");
  type(panel.getByLabelText("Paste a join request"), request);
  enter(panel.getByLabelText("Paste a join request"));
  press(await panel.findByRole("button", { name: "Let Ada in" }));
  await panel.findByRole("button", { name: "Copy the reply code for Ada" });
  const field = joiner.getByLabelText("The owner's reply code");
  type(field, currentHost()?.state.guests[0]?.reply ?? "");
  enter(field);
  await joiner.findByRole("img", { name: "Joined Team" });
  return joiner;
}
