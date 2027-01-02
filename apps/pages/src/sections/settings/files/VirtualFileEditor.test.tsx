/** @vitest-environment jsdom */
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import type {
  VirtualFile,
  VirtualFileProvider,
} from "@opensesame/app-core/sections/settings/virtual-files.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inTray } from "../../../components/tray.test-support.js";
import { type Box, revealCaret, revealDelta } from "./caret-reveal.js";
import { PaintedText } from "./PaintedText.js";
import { VirtualFileEditor } from "./VirtualFileEditor.js";

afterEach(() => {
  cleanup();
  clearNotices();
});

const file: VirtualFile = {
  path: "settings/notes/order.json",
  language: "json",
  readOnly: false,
  removable: false,
};

const provider = (
  overrides: Partial<VirtualFileProvider>,
): VirtualFileProvider => ({
  list: () => [file],
  read: async () => "{}\n",
  check: (_path, text) =>
    text.includes("bad")
      ? { ok: false, message: "That is not valid." }
      : { ok: true },
  write: async (path) => ({ ok: true, path }),
  remove: async () => ({ ok: false, message: "no" }),
  ...overrides,
});

function area(): HTMLTextAreaElement {
  const field = screen.getByRole("textbox", { name: file.path });
  if (!(field instanceof HTMLTextAreaElement)) throw new Error("no file");
  return field;
}

function editor(overrides: Partial<VirtualFileProvider>, initial?: string) {
  render(
    <VirtualFileEditor
      file={file}
      files={provider(overrides)}
      initial={initial}
      onMoved={() => undefined}
    />,
  );
}

describe("VirtualFileEditor", () => {
  it("takes no typing and no save until the stored text has arrived", async () => {
    let arrive: (text: string) => void = () => undefined;
    const write = vi.fn(async (path: string) => ({ ok: true as const, path }));
    editor({
      read: () =>
        new Promise<string>((resolve) => {
          arrive = resolve;
        }),
      write,
    });
    const save = screen.getByRole("button", { name: `Save ${file.path}` });
    // Typed now, it would be lost under the stored text or run into it.
    expect(area().readOnly).toBe(true);
    expect(area().getAttribute("aria-busy")).toBe("true");
    expect(save.hasAttribute("disabled")).toBe(true);
    // An empty field is not yet a refusal: nothing has been read to judge.
    expect(area().getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(save);
    expect(write).not.toHaveBeenCalled();

    arrive('{"order": 1}\n');
    await vi.waitFor(() => expect(area().readOnly).toBe(false));
    expect(area().value).toBe('{"order": 1}\n');
    expect(area().getAttribute("aria-busy")).toBeNull();
    expect(save.hasAttribute("disabled")).toBe(false);
  });

  it("marks a draft that would be refused and raises nothing in the tray", async () => {
    editor({}, "{}");
    fireEvent.change(area(), { target: { value: "bad" } });
    expect(
      screen.getByRole("img", { name: "That is not valid." }),
    ).toBeTruthy();
    expect(area().getAttribute("aria-invalid")).toBe("true");
    expect(listNotices()).toHaveLength(0);
  });

  it("trays a save the provider refused, keyed by the file", async () => {
    editor(
      { write: async () => ({ ok: false, message: "The disk is full." }) },
      "{}",
    );
    fireEvent.click(screen.getByRole("button", { name: `Save ${file.path}` }));
    await screen.findByRole("img", { name: "The disk is full." });
    // The mark and the notice come from one render, but the notice is raised
    // in an effect: wait for it rather than read it the instant the mark shows.
    await vi.waitFor(() => expect(inTray("The disk is full.")).toBe(true));
    expect(listNotices().map((notice) => notice.id)).toEqual([
      `settings-file:${file.path}`,
    ]);
  });
});

function rect(left: number, top: number, width = 0, height = 20) {
  return { left, top, right: left + width, bottom: top + height };
}

describe("revealDelta", () => {
  const box = rect(0, 0, 100, 200);
  const delta = (x: number, y: number) =>
    revealDelta(rect(x, y), box, { x: 10, y: 40 });
  it("is zero for a caret already inside, margin and all", () => {
    expect(delta(50, 100)).toEqual({ x: 0, y: 0 });
    expect(delta(10, 40)).toEqual({ x: 0, y: 0 });
  });
  it("scrolls forward by just enough past the far edge", () => {
    expect(delta(400, 100)).toEqual({ x: 310, y: 0 });
    expect(delta(50, 500)).toEqual({ x: 0, y: 360 });
  });
  it("scrolls back past the near edge", () => {
    expect(delta(-30, -50)).toEqual({ x: -40, y: -90 });
  });
  it("keeps a clear margin from the edge, for chrome that covers it", () => {
    expect(delta(95, 150)).toEqual({ x: 5, y: 10 });
  });
});

const painted = (source: string) => (
  <PaintedText language="json" path="a.json" source={source} />
);
const page = document.documentElement;
const longLine = "x".repeat(200);

function measured<T extends HTMLElement | Range>(
  element: T,
  value: (this: T) => Box,
) {
  Object.defineProperty(element, "getBoundingClientRect", {
    value,
    configurable: true,
  });
}

function viewport(value: number) {
  Object.defineProperty(page, "clientHeight", { value, configurable: true });
}

function mount(source: string, focused = true) {
  const view = render(painted(source));
  const textarea = view.container.querySelector("textarea");
  const stage = view.container.querySelector<HTMLElement>(".set-raw__stage");
  const pre = view.container.querySelector("pre");
  if (!stage || !pre || !textarea) throw new Error("no editor");
  if (focused) textarea.focus();
  else textarea.blur();
  const grow = (next: string) => view.rerender(painted(next));
  return { stage, pre, textarea, grow };
}

// Supply the missing jsdom layout after focus and before the next paint.
function layout(caret: (this: Range) => Box, source = "a", focused = true) {
  const view = mount(source, focused);
  measured(Range.prototype, caret);
  measured(view.stage, () => rect(0, 0, 100, 400));
  Object.defineProperty(view.stage, "clientWidth", { value: 100 });
  viewport(800);
  return view;
}

describe("revealing the caret after the painted copy grows", () => {
  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    Reflect.deleteProperty(page, "clientHeight");
    page.scrollTop = 0;
  });

  it("scrolls the stage sideways when the caret fell past its edge", () => {
    const { stage, grow } = layout(() => rect(500, 10));
    grow(longLine);
    expect(stage.scrollLeft).toBe(500 - (100 - 16));
  });

  it("scrolls the page when the caret fell below the viewport", () => {
    layout(() => rect(10, 5000)).grow("x\n".repeat(60));
    expect(page.scrollTop).toBe(5020 - (800 - 40));
  });

  function expectStill(caret: Box, focused: boolean, next: string) {
    const { stage, grow } = layout(() => caret, "a", focused);
    grow(next);
    expect(stage.scrollLeft).toBe(0);
    expect(page.scrollTop).toBe(0);
  }

  it("does nothing when the caret is already in view", () => {
    expectStill(rect(40, 100), true, "xx");
  });

  it("never scrolls for a textarea that is not focused", () => {
    expectStill(rect(500, 5000), false, longLine);
  });

  it("never scrolls while a range is selected", () => {
    const { stage, grow, textarea, pre } = layout(() => rect(500, 10), "abc");
    grow("abcdef");
    stage.scrollLeft = 0;
    textarea.setSelectionRange(0, 3);
    revealCaret(stage, pre, textarea);
    expect(stage.scrollLeft).toBe(0);
  });

  it("finds the caret on an empty line, where a range has no box", () => {
    const { stage, textarea, pre } = mount("a\n\nb");
    textarea.setSelectionRange(2, 2);
    measured(Range.prototype, () => rect(0, 0, 0, 0));
    measured(pre, () => rect(0, 200, 50, 400));
    viewport(270);
    pre.style.lineHeight = "20px";
    pre.style.paddingTop = "10px";
    revealCaret(stage, pre, textarea);
    // Line 1 ends at 250px. Keeping 40px clear in a 270px viewport takes 20px.
    expect(page.scrollTop).toBe(20);
  });

  it("finds the caret at the end of a long last line, where a collapsed range has no box", () => {
    // The character before the caret has a box with inherited getters.
    const character = new DOMRect(480, 5000, 8, 20);
    for (const key of ["left", "right", "top", "bottom"])
      expect(Object.hasOwn(character, key)).toBe(false);
    const { stage, grow } = layout(function (this: Range) {
      return this.collapsed ? new DOMRect() : character;
    });
    grow(longLine);
    expect(stage.scrollLeft).toBe(488 - (100 - 16));
    expect(page.scrollTop).toBe(5020 - (800 - 40));
  });
});
