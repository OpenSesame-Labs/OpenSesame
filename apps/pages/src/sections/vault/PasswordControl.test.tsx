/** @vitest-environment jsdom */

import { registerGuidePredicates } from "@opensesame/app-core/tutorial/registry/predicates.js";
import {
  readGuidePredicate,
  setEditorPasswordCommitted,
} from "@opensesame/app-core/tutorial/registry/state.js";
import * as guideTargets from "@opensesame/app-core/tutorial/registry/targets.js";
import type { PasswordMethod } from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasswordControl } from "./PasswordControl.js";

const { observeGuideTarget, resolveGuideTargetElement } = guideTargets;

afterEach(() => {
  cleanup();
  setEditorPasswordCommitted(false);
  vi.restoreAllMocks();
});

function method(): PasswordMethod {
  return {
    id: "m1",
    type: "password",
    secret: "current-secret-value",
    generator: {
      id: "rules",
      length: 20,
      lower: true,
      upper: true,
      digits: true,
      symbols: true,
      avoidAmbiguous: false,
      minDigits: 0,
      minSymbols: 0,
    },
    pepper: false,
    changedAt: "2026-10-27T00:00:00.000Z",
  };
}

function renderControl() {
  const onEdit = vi.fn<(next: PasswordMethod) => void>();
  render(
    <PasswordControl
      method={method()}
      onEdit={onEdit}
      options={{
        open: false,
        controls: "m1-options",
        onToggle: () => undefined,
      }}
    />,
  );
  return onEdit;
}

describe("PasswordControl generate key", () => {
  it("marks the visible options button only while its panel is open", async () => {
    const control = (open: boolean) => (
      <PasswordControl
        method={method()}
        onEdit={() => {}}
        options={{ open, controls: "m1-options", onToggle: () => {} }}
      />
    );
    const view = render(control(false));
    const button = screen.getByRole("button", { name: "Password options" });
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 10, 44, 44),
    );
    expect(
      resolveGuideTargetElement("editor.password-options-open"),
    ).toBeNull();
    const controller = new AbortController();
    const waiting = observeGuideTarget(
      "editor.password-options-open",
      "appear",
      controller.signal,
    );
    view.rerender(control(true));
    await waiting;
    expect(resolveGuideTargetElement("editor.password-options-open")).toBe(
      button,
    );
    view.rerender(control(false));
    expect(
      resolveGuideTargetElement("editor.password-options-open"),
    ).toBeNull();
  });

  it("generates a new local draft without queuing a provider reset", async () => {
    const onEdit = renderControl();
    await userEvent.click(
      screen.getByRole("button", { name: "Generate another password" }),
    );
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit.mock.calls[0]?.[0].secret).not.toBe("current-secret-value");
  });

  it("explains how to recover when the pepper replaces the entire generated password", async () => {
    const onEdit = vi.fn<(next: PasswordMethod) => void>();
    const control = (value: PasswordMethod) => (
      <PasswordControl
        method={value}
        onEdit={onEdit}
        options={{ open: true, controls: "m1-options", onToggle: () => {} }}
      />
    );
    const empty = { ...method(), pepper: true, pepperAt: "0:" };
    const view = render(control(empty));
    const generate = screen.getByRole("button", {
      name: "Generate another password",
    });
    await userEvent.click(generate);
    expect(onEdit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("img", { name: /Set the pepper position to end/ }),
    ).toBeTruthy();
    view.rerender(control({ ...empty, pepperAt: "end" }));
    await userEvent.click(generate);
    expect(onEdit).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("img", { name: /Set the pepper position to end/ }),
    ).toBeNull();
  });

  it("advances a waiting tutorial only after a new password is generated", async () => {
    registerGuidePredicates();
    const valid = method();
    if (valid.generator.id !== "rules") throw new Error("Expected rules");
    const invalid: PasswordMethod = {
      ...valid,
      generator: {
        ...valid.generator,
        lower: false,
        upper: false,
        digits: false,
        symbols: false,
      },
    };
    const onEdit = vi.fn<(next: PasswordMethod) => void>();
    const control = (value: PasswordMethod) => (
      <PasswordControl
        method={value}
        onEdit={onEdit}
        options={{ open: false, controls: "m1-options", onToggle: () => {} }}
      />
    );
    const view = render(control(valid));
    const generate = () =>
      screen.getByRole("button", { name: "Generate another password" });

    // A generation from before the tutorial started must not satisfy it.
    await userEvent.click(generate());
    expect(onEdit).toHaveBeenCalledTimes(1);
    view.rerender(control(invalid));
    const abort = new AbortController();
    const advanced = vi.fn();
    const waiting = observeGuideTarget(
      "editor.generate-password",
      "activate",
      abort.signal,
    ).then(advanced);

    await userEvent.click(generate());
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(advanced).not.toHaveBeenCalled();
    expect(
      screen.getByRole("img", { name: /Could not generate a password/ }),
    ).toBeTruthy();

    view.rerender(control(valid));
    setEditorPasswordCommitted(false);
    await userEvent.click(generate());
    await waiting;
    expect(advanced).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledTimes(2);
    expect(readGuidePredicate("editor.password.committed")).toBe(true);
    expect(
      screen.queryByRole("img", { name: /Could not generate a password/ }),
    ).toBeNull();
  });

  it("finishes a typed password on blur or Enter, not on the first character", async () => {
    registerGuidePredicates();
    const report = vi.spyOn(guideTargets, "reportGuideActivation");
    function Harness() {
      const [current, setCurrent] = useState<PasswordMethod>({
        ...method(),
        secret: "",
        generator: { id: "manual" },
      });
      return (
        <PasswordControl
          method={current}
          onEdit={setCurrent}
          options={{ open: false, controls: "m1-options", onToggle: () => {} }}
        />
      );
    }
    render(<Harness />);
    const field = screen.getByPlaceholderText(
      "Enter a password or tap generate",
    );
    await userEvent.type(field, " ");
    field.blur();
    expect(readGuidePredicate("editor.password.committed")).toBe(false);
    await userEvent.clear(field);
    await userEvent.type(field, "a");
    expect(readGuidePredicate("editor.password.committed")).toBe(false);
    expect(report).not.toHaveBeenCalled();
    field.blur();
    expect(readGuidePredicate("editor.password.committed")).toBe(true);

    await userEvent.clear(field);
    field.blur();
    expect(readGuidePredicate("editor.password.committed")).toBe(false);
    await userEvent.type(field, "secret");
    expect(readGuidePredicate("editor.password.committed")).toBe(false);
    await userEvent.keyboard("{Enter}");
    expect(readGuidePredicate("editor.password.committed")).toBe(true);
    expect(report).not.toHaveBeenCalled();
  });

  it("keeps a filled password from submitting on Enter, including during IME composition", async () => {
    registerGuidePredicates();
    const submit = vi.fn();
    function Harness() {
      const [current, setCurrent] = useState<PasswordMethod>({
        ...method(),
        secret: "",
        generator: { id: "manual" },
      });
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <PasswordControl
            method={current}
            onEdit={setCurrent}
            options={{
              open: false,
              controls: "m1-options",
              onToggle: () => {},
            }}
          />
        </form>
      );
    }
    render(<Harness />);
    const field = screen.getByPlaceholderText(
      "Enter a password or tap generate",
    );
    await userEvent.type(field, "secret");
    await userEvent.keyboard("{Enter}");
    expect(readGuidePredicate("editor.password.committed")).toBe(true);
    expect(submit).not.toHaveBeenCalled();

    const composing = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    field.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not report the generate control while a password is typed", async () => {
    registerGuidePredicates();
    const report = vi.spyOn(guideTargets, "reportGuideActivation");
    function Harness() {
      const [current, setCurrent] = useState<PasswordMethod>({
        ...method(),
        secret: "",
        generator: { id: "manual" },
      });
      return (
        <PasswordControl
          method={current}
          onEdit={setCurrent}
          options={{ open: false, controls: "m1-options", onToggle: () => {} }}
        />
      );
    }
    render(<Harness />);
    const field = screen.getByPlaceholderText(
      "Enter a password or tap generate",
    );
    await userEvent.type(field, "abc");
    field.blur();
    expect(readGuidePredicate("editor.password.committed")).toBe(true);
    await userEvent.clear(field);
    await userEvent.type(field, "d");
    field.blur();
    expect(readGuidePredicate("editor.password.committed")).toBe(true);
    expect(report).not.toHaveBeenCalled();
  });
});
