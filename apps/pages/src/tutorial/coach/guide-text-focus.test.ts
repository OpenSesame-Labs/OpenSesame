/** @vitest-environment jsdom */

import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  focusGuideTextTarget,
  isGuideTextControl,
} from "./guide-text-focus.js";

afterEach(() => {
  document.body.replaceChildren();
});

describe("focusGuideTextTarget", () => {
  it("focuses an input and selects its text", () => {
    const input = document.createElement("input");
    input.value = "Account";
    document.body.append(input);
    const detach = mountGuideTarget("item.editor.name", input);
    expect(focusGuideTextTarget("item.editor.name")).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
    detach();
  });

  it("selects the contents of a contenteditable field", () => {
    const field = document.createElement("div");
    field.setAttribute("contenteditable", "true");
    field.textContent = "hello";
    document.body.append(field);
    const detach = mountGuideTarget("item.editor.name", field);
    expect(isGuideTextControl(field)).toBe(true);
    expect(focusGuideTextTarget("item.editor.name")).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(document.getSelection()?.toString()).toBe("hello");
    detach();
  });

  it("leaves a button alone", () => {
    const button = document.createElement("button");
    button.textContent = "New item";
    document.body.append(button);
    const detach = mountGuideTarget("vault.create", button);
    button.focus();
    expect(isGuideTextControl(button)).toBe(false);
    expect(focusGuideTextTarget("vault.create")).toBe(false);
    expect(document.activeElement).toBe(button);
    detach();
  });

  it("returns false when the target is not mounted", () => {
    expect(focusGuideTextTarget("item.editor.username")).toBe(false);
  });
});
