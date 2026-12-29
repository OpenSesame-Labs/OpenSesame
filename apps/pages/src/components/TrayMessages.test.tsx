/** @vitest-environment jsdom */
import {
  clearNotices,
  dismissNotice,
  listNotices,
} from "@opensesame/app-core/lib/notices.js";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FailureNotice } from "./FailureNotice.js";
import { StatusNote } from "./StatusNote.js";

afterEach(() => {
  cleanup();
  clearNotices();
});
const item = { id: "area:thing", title: "Thing" };
const failure = (message: string | null) => (
  <FailureNotice {...item} message={message} />
);
const status = (text: string | null) => (
  <StatusNote message={text === null ? null : { tone: "err", text }} />
);
function dismiss() {
  act(() => dismissNotice(listNotices()[0]?.id ?? ""));
  expect(listNotices()).toHaveLength(0);
}

describe.each([
  { name: "FailureNotice", view: failure, retained: 1, metadata: item },
  { name: "StatusNote", view: status, retained: 0, metadata: {} },
])("$name", ({ view, retained, metadata }) => {
  it("shows nothing without a message", () => {
    expect(render(view(null)).container.firstChild).toBeNull();
    expect(listNotices()).toHaveLength(0);
  });
  it("sends errors to the tray without inline alerts", () => {
    expect(render(view("Failed.")).container.firstChild).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(listNotices()).toMatchObject([
      { ...metadata, kind: "status", tone: "err", body: "Failed." },
    ]);
  });
  it("replaces the previous sentence", () => {
    render(view("First.")).rerender(view("Second."));
    expect(listNotices()).toMatchObject([{ body: "Second." }]);
  });
  it("clears a resolved failure while mounted", () => {
    const page = render(view("Failed."));
    expect(listNotices()).toHaveLength(1);
    page.rerender(view(null));
    expect(listNotices()).toHaveLength(0);
  });
  it("applies its unmount policy", () => {
    const page = render(view("Failed."));
    expect(listNotices()).toHaveLength(1);
    page.unmount();
    expect(listNotices()).toHaveLength(retained);
  });
  it("keeps a dismissed sentence dismissed on rerender", () => {
    const page = render(view("Failed."));
    dismiss();
    page.rerender(view("Failed."));
    expect(listNotices()).toHaveLength(0);
  });
});

const warning = { tone: "warn", text: "Careful." } as const;
it.each([
  [
    "FailureNotice",
    () => <FailureNotice {...item} message={warning.text} tone="warn" />,
    "Thing",
  ],
  ["StatusNote", () => <StatusNote title="Host" message={warning} />, "Host"],
] as const)("%s sends warnings to the tray", (_, element, title) => {
  expect(render(element()).container.firstChild).toBeNull();
  expect(listNotices()).toMatchObject([
    { tone: "warn", title, body: "Careful." },
  ]);
});

it("ignores empty failure text", () => {
  render(failure(""));
  expect(listNotices()).toHaveLength(0);
});
it("clears an inline failure on unmount when requested", () => {
  const page = render(
    <FailureNotice {...item} message="Failed." clearOnUnmount />,
  );
  expect(listNotices()).toHaveLength(1);
  page.unmount();
  expect(listNotices()).toHaveLength(0);
});
it("leaves another screen's failure alone on mount", () => {
  render(failure("Failed.")).unmount();
  render(failure(null));
  expect(listNotices()).toHaveLength(1);
});
it("raises a new occurrence after dismissal", () => {
  const next = () => (
    <FailureNotice {...item} message="Failed." occurrence={{}} />
  );
  const page = render(next());
  dismiss();
  page.rerender(next());
  expect(listNotices()).toMatchObject([{ body: "Failed." }]);
});
it.each(["Failed.", null])(
  "retires the previous id when switching to %s",
  (message) => {
    render(failure("Failed.")).rerender(
      <FailureNotice id="item:b" title="Item" message={message} />,
    );
    expect(listNotices().map((n) => n.id)).toEqual(message ? ["item:b"] : []);
  },
);
it("shows success inline and out of the tray", () => {
  render(<StatusNote message={{ tone: "ok", text: "Saved." }} />);
  const note = screen.getByRole("status");
  expect(note.textContent).toContain("Saved.");
  expect(note.className).toContain("note--ok");
  expect(listNotices()).toHaveLength(0);
});
it("raises the same status after it clears", () => {
  const page = render(status("Failed."));
  dismiss();
  page.rerender(status(null));
  page.rerender(status("Failed."));
  expect(listNotices()).toMatchObject([{ body: "Failed." }]);
});
it("tracks conditional StatusNote mounts without stacking", () => {
  const page = render(null);
  expect(listNotices()).toHaveLength(0);
  for (const visible of [true, false, true]) {
    page.rerender(visible ? status("Failed.") : null);
    expect(listNotices()).toHaveLength(visible ? 1 : 0);
  }
});
