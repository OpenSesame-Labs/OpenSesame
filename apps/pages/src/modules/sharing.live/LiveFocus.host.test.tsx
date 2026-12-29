/** @vitest-environment jsdom */
import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import {
  currentGuest,
  endHosting,
} from "@opensesame/app-core/lib/live/session.js";
import { webRtc } from "@opensesame/app-core/lib/live/webrtc.js";
import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLandWhenSettled } from "./live-focus.js";
import {
  asked,
  enter,
  host,
  hosted,
  installLiveFocusTests,
  landsOn,
  openJoin,
  pairedJoiner,
  press,
  submit,
  type,
} from "./live-focus-test-support.js";

import { liveUiSeams } from "./live-hooks.js";

installLiveFocusTests();

function joinForm(code: string) {
  const joiner = openJoin();
  type(joiner.getByLabelText("Code"), code);
  const name = joiner.getByLabelText("Your name");
  type(name, "Ada");
  return { joiner, name };
}

async function pendingRequest() {
  const { panel, session } = await hosted();
  const request = await asked(openJoin(), session?.code ?? "");
  const field = () => panel.getByLabelText("Paste a join request");
  function paste(code = request) {
    type(field(), code);
    enter(field());
  }
  return { panel, field, paste };
}

/** A 640px pane that scrolls, under a 52px sticky strip, holding one control. */
function phonePane(controlTop: number, scrolled: number): HTMLElement {
  const pane = document.body.firstElementChild;
  if (!(pane instanceof HTMLElement)) throw new Error("no pane to scroll");
  const strip = pane.appendChild(document.createElement("nav"));
  strip.className = "page-index";
  strip.style.position = "sticky";
  pane.style.overflowY = "auto";
  Object.defineProperty(pane, "scrollHeight", { value: 2000 });
  Object.defineProperty(pane, "clientHeight", { value: 640 });
  pane.scrollTop = scrolled;
  const rect = (top: number, height: number) => new DOMRect(0, top, 0, height);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this === pane) return rect(0, 640);
      if (this === strip) return rect(0, 52);
      return rect(controlTop - pane.scrollTop, 44);
    },
  );
  return pane;
}

describe("the keyboard after the host's swaps", () => {
  it("lands on the copy key when Start opens the session, and on the form when End closes it", async () => {
    const panel = await host();
    press(panel.getByRole("button", { name: "Share this vault" }));
    const copy = await panel.findByRole("button", { name: "Copy the link" });
    await landsOn(copy);
    press(panel.getByRole("button", { name: "End the session for everyone" }));
    press(panel.getByRole("button", { name: "End for everyone" }));
    await landsOn(panel.getByLabelText("Session name"));
  });

  it("brings the copy key out from under the phone's sticky strip when Start shortens the page", async () => {
    const panel = await host();
    const pane = phonePane(98, 100);
    press(panel.getByRole("button", { name: "Share this vault" }));
    await landsOn(await panel.findByRole("button", { name: "Copy the link" }));
    expect(pane.scrollTop).toBe(38);
  });

  it("leaves a mouse user where they are when the session starts", async () => {
    const panel = await host();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    act(() => elsewhere.focus());
    fireEvent.click(panel.getByRole("button", { name: "Share this vault" }));
    await panel.findByRole("img", { name: "Live" });
    await landsOn(elsewhere);
    elsewhere.remove();
  });

  it("returns to the request field after a paste, and lands on the reply code after Let in", async () => {
    const { panel, paste, field } = await pendingRequest();
    paste();
    const letIn = await panel.findByRole("button", { name: "Let Ada in" });
    await landsOn(field());
    press(letIn);
    const reply = await panel.findByRole("button", {
      name: "Copy the reply code for Ada",
    });
    await landsOn(reply);
  });

  it("lifts a field that kept the keyboard off the phone's bottom edge when its form settles", async () => {
    await host();
    const pane = phonePane(604, 0);
    const field = pane.appendChild(document.createElement("input"));
    act(() => field.focus());
    const { rerender } = renderHook(
      ({ busy }) => useLandWhenSettled(busy, () => field),
      { initialProps: { busy: true } },
    );
    expect(pane.scrollTop).toBe(0);
    rerender({ busy: false });
    await landsOn(field);
    expect(pane.scrollTop).toBe(16);
  });

  it("returns to the request field after Turn away, and after a code it cannot read", async () => {
    const { panel, paste, field } = await pendingRequest();
    paste("not a code");
    await panel.findByRole("img", { name: "Not a request code" });
    await landsOn(field());
    paste();
    press(await panel.findByRole("button", { name: "Turn Ada away" }));
    await panel.findByRole("img", { name: "Turned away" });
    await landsOn(field());
  });

  it("does not move a mouse user's focus when a guest is turned away", async () => {
    const { panel, paste } = await pendingRequest();
    paste();
    const away = await panel.findByRole("button", { name: "Turn Ada away" });
    const other = document.createElement("input");
    document.body.append(other);
    act(() => other.focus());
    fireEvent.click(away);
    await panel.findByRole("img", { name: "Turned away" });
    await landsOn(other);
    other.remove();
  });
});

describe("the keyboard after the joiner's swaps", () => {
  it("lands on the request code's copy key after asking", async () => {
    const { joiner, name } = joinForm((await hosted()).session?.code ?? "");
    enter(name);
    const copy = await joiner.findByRole("button", {
      name: "Copy your join request",
    });
    await landsOn(copy);
    // No walkthrough offer may push these controls down while they are used.
    expect(copy.closest("[data-holds-tour]")).not.toBeNull();
  });

  it("does not move a mouse user's focus when asking", async () => {
    const { joiner, name } = joinForm((await hosted()).session?.code ?? "");
    const close = joiner.getByRole("button", { name: "Close" });
    act(() => close.focus());
    submit(name);
    await joiner.findByRole("button", { name: "Copy your join request" });
    await landsOn(close);
  });

  it("lands on the joined status after Connect, so the next Tab is the first shared field", async () => {
    const joiner = await pairedJoiner();
    const status = joiner.getByRole("img", { name: "Joined Team" });
    await landsOn(status.closest(".live-status"));
    expect(document.body.contains(document.activeElement)).toBe(true);
  });

  it("returns to the reply field, error and all, after a wrong reply", async () => {
    const { session } = await hosted();
    const joiner = openJoin();
    await asked(joiner, session?.code ?? "");
    const guest = currentGuest();
    if (!guest) throw new Error("Expected a pending guest");
    const accept = guest.accept.bind(guest);
    const gate = deferred();
    guest.accept = async (reply) => {
      await gate.promise;
      return accept(reply);
    };
    const field = joiner.getByLabelText("The owner's reply code");
    type(field, "osl-reply.nope.nope");
    enter(field);
    expect(field).toHaveProperty("disabled", true);
    await act(async () => gate.resolve());
    await joiner.findByRole("img", {
      name: "That reply is not for this request",
    });
    await landsOn(joiner.getByLabelText("The owner's reply code"));
  });

  it("lands on Start over when the session ends under a removed control, and on the form after it", async () => {
    const joiner = await pairedJoiner("read");
    act(() =>
      joiner.getByRole("button", { name: "Copy GitHub Password" }).focus(),
    );
    act(() => endHosting());
    await joiner.findByRole("img", { name: "The session ended" });
    const again = joiner.getByRole("button", { name: "Start over" });
    await landsOn(again);
    press(again);
    await joiner.findByLabelText("Your name");
    await landsOn(joiner.getByLabelText("Code"));
  });

  it("leaves a focus the person chose when the session ends", async () => {
    const joiner = await pairedJoiner();
    const leave = joiner.getByRole("button", { name: "Leave the session" });
    act(() => leave.focus());
    act(() => endHosting());
    await joiner.findByRole("img", { name: "The session ended" });
    await landsOn(leave);
  });

  it("returns the keyboard to the form when this browser cannot make a request", async () => {
    const { session } = await hosted();
    liveUiSeams.transport = webRtc(() => {
      throw new Error("no WebRTC here");
    });
    const { joiner, name } = joinForm(session?.code ?? "");
    enter(name);
    await joiner.findByRole("img", {
      name: "This browser could not make a request code",
    });
    await waitFor(() => {
      const form = joiner.getByLabelText("Your name").closest("form");
      expect(form?.contains(document.activeElement)).toBe(true);
    });
  });
});
