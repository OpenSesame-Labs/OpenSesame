/** @vitest-environment jsdom */
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LiveRoutesPanel } from "./LiveRoutesPanel.js";
import {
  currentTransport,
  holdNextRefusal,
  holdNextWrite,
  type,
} from "./live-route-race.test-support.js";
import { transportSeams } from "./live-transport-hooks.js";

const turn = {
  kind: "TURN",
  label: "STUN or TURN server",
  button: "Add the server",
  first: "turn:first.example.com",
  next: "turn:next.example.com",
  field: "TURN credential",
  secret: "first-secret",
  other: "other-secret",
  entries: () => currentTransport().ice,
};
const nats = {
  kind: "NATS",
  label: "Server (wss://)",
  button: "Add the carrier",
  first: "wss://first.example.com",
  next: "wss://next.example.com",
  field: "Account signing key",
  secret: `SA${"C".repeat(56)}`,
  other: `SA${"D".repeat(56)}`,
  entries: () => currentTransport().carriers,
};

async function open(label: string) {
  const panel = within(render(<LiveRoutesPanel />).container);
  await panel.findByLabelText(label);
  return {
    change: (field: string, value: string) => type(panel, field, value),
    check: (field: string, value: string) =>
      expect(panel.getByLabelText(field)).toHaveProperty("value", value),
    button: (name: string) => panel.getByRole("button", { name }),
    refused: () =>
      panel.findByRole("img", { name: "This vault could not keep the change" }),
  };
}

async function submit(route: typeof turn | typeof nats) {
  const ui = await open(route === nats ? "Code carrier" : route.label);
  if (route === nats) ui.change("Code carrier", "nats");
  ui.change(route.label, route.first);
  if (route === nats) {
    ui.change("Sign-in", "mint");
    ui.change("Account public key", `A${"B".repeat(55)}`);
  } else {
    ui.change("TURN username", "first-user");
  }
  ui.change(route.field, route.secret);
  const button = ui.button(route.button);
  fireEvent.click(button);
  function checkCredentials(secret: string) {
    if (route === nats) {
      ui.check("Sign-in", secret ? "mint" : "none");
      if (!secret) ui.change("Sign-in", "mint");
      ui.check("Account public key", "");
    } else {
      ui.check("TURN username", "");
    }
    ui.check(route.field, secret);
    expect(button).toHaveProperty("disabled", true);
  }
  return { ...ui, button, checkCredentials };
}

async function saveNextTurn(button: HTMLElement) {
  fireEvent.click(button);
  await waitFor(() => expect(turn.entries()).toHaveLength(2));
  expect(turn.entries()[1]).toEqual({
    urls: [turn.next],
    username: "next-user",
    credential: "next-secret",
  });
}

for (const route of [turn, nats]) {
  const { kind, label, field, secret, next, entries } = route;
  const credential = route === turn ? "credential" : "signing key";

  it(`clears submitted ${kind} credentials when only the destination changes`, async () => {
    const release = holdNextWrite();
    const ui = await submit(route);
    ui.change(label, next);
    await release();
    expect(entries()).toHaveLength(1);
    ui.check(label, next);
    ui.checkCredentials("");
  });

  it(`retains a ${kind} ${credential} deliberately edited back to its submitted value`, async () => {
    const release = holdNextWrite();
    const ui = await submit(route);
    ui.change(label, next);
    ui.change(field, route.other);
    ui.change(field, secret);
    await release();
    ui.check(label, next);
    ui.checkCredentials(secret);
  });

  const old = route === turn ? "credentials" : "signing key";
  it(`refuses a second ${kind} submit until the first save clears its old ${old}`, async () => {
    const release = holdNextWrite();
    const edit = vi.fn(transportSeams.edit);
    transportSeams.edit = edit;
    const ui = await submit(route);
    ui.change(label, next);
    expect(ui.button).toHaveProperty("disabled", true);
    // Submit directly to exercise the form guard even with the button disabled.
    const form = ui.button.closest("form");
    if (!form) throw new Error("Expected the carrier or server form");
    fireEvent.submit(form);
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    await release();
    expect(entries()).toHaveLength(1);
    ui.checkCredentials("");
    if (route === turn) {
      ui.change("TURN username", "next-user");
      ui.change(field, "next-secret");
      await saveNextTurn(ui.button);
    }
  });

  it(`reenables a refused ${kind} save without discarding its draft`, async () => {
    transportSeams.edit = vi
      .fn(transportSeams.edit)
      .mockRejectedValueOnce(new Error("write failed"));
    const ui = await submit(route);
    await ui.refused();
    await waitFor(() => expect(ui.button).toHaveProperty("disabled", false));
    ui.check(field, secret);
    fireEvent.click(ui.button);
    await waitFor(() => expect(entries()).toHaveLength(1));
  });

  const edited = route === turn ? "next-secret" : nats.other;
  const key = route === turn ? "credential" : "key";
  it.each([
    [
      `clears untouched ${kind} credentials after a refused save with a changed destination`,
      "",
    ],
    [
      `keeps a deliberately edited ${kind} ${key} after a refused save to a changed destination`,
      edited,
    ],
  ])("%s", async (_name, replacement) => {
    const release = holdNextRefusal();
    const ui = await submit(route);
    ui.change(label, next);
    if (replacement) ui.change(field, replacement);
    await release();
    await ui.refused();
    ui.check(label, next);
    ui.checkCredentials(replacement);
    expect(entries()).toHaveLength(0);
  });
}

it("clears an untouched NATS secret when a refused save is followed by a carrier-kind change", async () => {
  const release = holdNextRefusal();
  const ui = await submit(nats);
  ui.change("Code carrier", "mqtt");
  await release();
  await ui.refused();
  ui.check(nats.label, "");
  ui.change("Code carrier", "nats");
  ui.checkCredentials("");
  expect(nats.entries()).toHaveLength(0);
});

const address = "Tailnet, VPN or LAN address";

it("keeps the address draft and reports a refused save", async () => {
  transportSeams.edit = vi
    .fn(transportSeams.edit)
    .mockRejectedValue(new Error("write failed"));
  const ui = await open(address);
  ui.change(address, "100.64.0.3");
  fireEvent.click(ui.button("Add the address"));
  await ui.refused();
  ui.check(address, "100.64.0.3");
  expect(currentTransport().addresses).toEqual([]);
});

it("keeps a newer address typed while an earlier save is pending", async () => {
  const release = holdNextWrite();
  const ui = await open(address);
  ui.change(address, "100.64.0.1");
  fireEvent.click(ui.button("Add the address"));
  ui.change(address, "100.64.0.2");
  await release();
  expect(currentTransport().addresses).toEqual(["100.64.0.1"]);
  ui.check(address, "100.64.0.2");
  fireEvent.click(ui.button("Add the address"));
  await waitFor(() =>
    expect(currentTransport().addresses).toEqual(["100.64.0.1", "100.64.0.2"]),
  );
});

it("keeps newer TURN server and credentials while an earlier save is pending", async () => {
  const release = holdNextWrite();
  const ui = await submit(turn);
  ui.change(turn.label, turn.next);
  ui.change("TURN username", "next-user");
  ui.change(turn.field, "next-secret");
  await release();
  expect(turn.entries()).toEqual([
    { urls: [turn.first], username: "first-user", credential: turn.secret },
  ]);
  ui.check(turn.label, turn.next);
  ui.check("TURN username", "next-user");
  ui.check(turn.field, "next-secret");
  await saveNextTurn(ui.button);
});

it("keeps a newer carrier draft and NATS choice while an earlier save is pending", async () => {
  const release = holdNextWrite();
  const ui = await open("Code carrier");
  const url = "https://first.example.com";
  ui.change("Server (https://)", url);
  fireEvent.click(ui.button(nats.button));
  ui.change("Code carrier", "nats");
  ui.change(nats.label, nats.next);
  ui.change("Session over this server", "always");
  await release();
  expect(nats.entries()).toEqual([{ kind: "ntfy", url }]);
  ui.check(nats.label, nats.next);
  ui.check("Session over this server", "always");
  fireEvent.click(ui.button(nats.button));
  await waitFor(() => expect(nats.entries()).toHaveLength(2));
  expect(nats.entries()[1]).toEqual({
    kind: "nats",
    url: nats.next,
    session: "always",
  });
});
