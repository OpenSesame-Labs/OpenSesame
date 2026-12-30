/** @vitest-environment jsdom */
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { registerCommandBarFill } from "../../lib/command-bar/focus.js";
import { createKeymapHandler } from "../../lib/keymap.js";
import { registerShellJumps } from "../../lib/keymap.test-harness.js";
import { guideField } from "./coach-fields.js";
import { useCoachFocus } from "./use-coach-behavior.js";

const release: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const off of release.splice(0)) off();
});

function Coach({
  target,
  goal = null,
  required = true,
}: {
  target: string;
  goal?: string | null;
  required?: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useCoachFocus(true, target, card, next, { target, required, goal });
  return (
    <section className="coach" ref={card}>
      <button type="button" ref={next}>
        Next
      </button>
    </section>
  );
}

it.each([
  ["shell.command-bar", "command-bar-input", "client.command-bar"],
  ["shell.command-bar", "command-bar-input", "vault.keys.bar"],
  ["shell.command-bar", "command-bar-input", "vault.item.find"],
  ["setup.connectors", "directory-endpoint", "gate.setup.connectors"],
  ["unlock.secret", "unlock", "gate.unlock"],
  ["item.editor.name", "name", "vault.item.create"],
  ["item.editor.name", "name", "vault.item.edit"],
  ["item.editor.username", "username", "vault.item.first"],
])(
  "delivers shortcut letters to %s (%s, %s) without a click",
  async (target, id, goal) => {
    const { container } = render(<input id={id} aria-label="Answer" />);
    const field = screen.getByLabelText<HTMLInputElement>("Answer");
    release.push(
      mountGuideTarget(
        target,
        target.startsWith("shell.") || target.startsWith("setup.")
          ? container
          : field,
      ),
    );
    const navigate = vi.fn();
    release.push(registerShellJumps());
    const keymap = createKeymapHandler({ navigate, showHelp: vi.fn() });
    window.addEventListener("keydown", keymap, true);
    release.push(() => window.removeEventListener("keydown", keymap, true));
    release.push(
      registerCommandBarFill((text) => {
        field.value = text;
      }),
    );
    const view = render(
      <Coach
        target={target}
        goal={goal}
        required={goal !== "gate.setup.connectors"}
      />,
    );
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard("ngajk");
    expect(field.value).toBe(goal === "vault.item.find" ? "/? ngajk" : "ngajk");
    expect(navigate).not.toHaveBeenCalled();
    const next = screen.getByRole("button");
    next.focus();
    view.rerender(<Coach target={target} goal={goal} required={false} />);
    expect(document.activeElement).toBe(next);
    await userEvent.keyboard("ga");
    expect(navigate).toHaveBeenCalled();
  },
);

it("chooses a usable field only in the form that owns the connector action", () => {
  render(
    <>
      <input aria-label="Other form" />
      <form>
        <input type="hidden" />
        <input readOnly />
        <input disabled />
        <details>
          <summary>Options</summary>
          <input />
        </details>
        <input type="password" aria-label="Provider key" />
        <button disabled type="submit">
          Connect
        </button>
      </form>
    </>,
  );
  const target = "connections.connect.commit";
  expect(guideField(target, screen.getByRole("button"))).toBe(
    screen.getByLabelText("Provider key"),
  );
});

it("does not transfer typing away from an unrelated field", () => {
  render(
    <>
      <textarea aria-label="Draft" />
      <input aria-label="Answer" />
    </>,
  );
  const draft = screen.getByLabelText("Draft");
  draft.focus();
  release.push(
    mountGuideTarget("item.editor.name", screen.getByLabelText("Answer")),
  );
  render(<Coach target="item.editor.name" required={false} />);
  expect(document.activeElement).toBe(draft);
});

it("moves between guided fields even if clicking Skip leaves focus on the name", () => {
  render(
    <>
      <input aria-label="Name" />
      <input aria-label="Username" />
    </>,
  );
  const name = screen.getByLabelText("Name");
  const username = screen.getByLabelText("Username");
  release.push(mountGuideTarget("item.editor.name", name));
  release.push(mountGuideTarget("item.editor.username", username));
  const view = render(<Coach target="item.editor.name" required={false} />);
  expect(document.activeElement).toBe(name);
  view.rerender(<Coach target="item.editor.username" />);
  expect(document.activeElement).toBe(username);
});

it.each([false, true])(
  "hands off draft autofocus unless the user interacted with Website (%s)",
  async (interacted) => {
    render(
      <form className="editor">
        <input aria-label="Name" />
        <input aria-label="Website" />
      </form>,
    );
    const name = screen.getByLabelText("Name");
    const website = screen.getByLabelText("Website");
    const view = render(<Coach target="vault.create" />);
    website.focus();
    if (interacted) await userEvent.click(website);
    release.push(mountGuideTarget("item.editor.name", name));
    view.rerender(<Coach target="item.editor.name" required={false} />);
    expect(document.activeElement).toBe(interacted ? website : name);
  },
);
