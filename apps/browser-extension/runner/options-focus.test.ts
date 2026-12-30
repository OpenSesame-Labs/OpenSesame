import { JSDOM } from "jsdom";
import { expect, it, vi } from "vitest";
import { type Row, rows } from "../entrypoints/options/rows";

it.each(["Stop", "Remove", "Recover"] as const)(
  "restores %s only for the same row",
  (action) => {
    const dom = new JSDOM("<ul></ul><input>");
    const doc = dom.window.document;
    const list = doc.querySelector("ul");
    if (!list) throw Error("missing list");
    const row = (key: string): Row => ({
      key,
      text: "Same label",
      action: [action, vi.fn()],
    });
    rows(list, [row("first"), row("second")]);
    const button = list.querySelector("button");
    expect(button?.textContent).toBe("");
    expect(button?.title).toBe(action);
    expect(button?.getAttribute("aria-label")).toBe(action);
    expect(button?.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
    button?.focus();
    rows(list, [row("second"), { ...row("first"), text: "Updated" }]);
    expect(doc.activeElement).toBe(list.querySelectorAll("button")[1]);
    rows(list, [row("second")]);
    expect(doc.activeElement).toBe(doc.body);
    doc.querySelector("input")?.focus();
    rows(list, [row("first")]);
    expect(doc.activeElement).toBe(doc.querySelector("input"));
    dom.window.close();
  },
);
