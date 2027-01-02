/** @vitest-environment jsdom */

import {
  offerRecoveryKey,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitToConsumer,
  publishSearch,
} from "../../lib/command-bar/search.js";
import { useVaultFocus } from "./use-vault-focus.js";
import { useVaultSearch } from "./use-vault-search.js";

function pane(html = "<div></div>") {
  const node = document.createElement("div");
  node.innerHTML = html;
  document.body.append(node);
  return node;
}

function mountPage(child: ReactNode, at = "/") {
  render(<MemoryRouter initialEntries={[at]}>{child}</MemoryRouter>);
}

function mount(prepare?: (pane: HTMLElement) => void) {
  const tree = { current: pane('<div role="tree" tabindex="0">tree</div>') };
  prepare?.(tree.current);
  const list = { current: pane() };
  const detail = { current: pane() };
  function Focus() {
    useVaultFocus({ tree, list, detail, newItem: { current: null } });
    return null;
  }
  mountPage(<Focus />);
  return tree.current;
}

function expectTreeFocus(section: HTMLElement) {
  expect(document.activeElement).toBe(section.querySelector('[role="tree"]'));
}

afterEach(() => {
  cleanup();
  publishSearch(null);
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("the vault's arrival focus", () => {
  it("skips focus when the tree pane was detached before arrival", () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    mount((section) => section.remove());
    expect(focus).not.toHaveBeenCalled();
  });

  it("lands on the tree when nothing else holds the caret", () => {
    expectTreeFocus(mount());
  });

  it("reveals the phone tree below a session banner without discarding its cursor", () => {
    const section = mount((pane) => {
      pane.getBoundingClientRect = () => new DOMRect(0, 108, 390, 478);
      const tree = pane.querySelector<HTMLElement>('[role="tree"]');
      if (tree)
        tree.getBoundingClientRect = () => new DOMRect(10, 350, 370, 314);
    });
    expectTreeFocus(section);
    expect(section.scrollTop).toBe(78);
  });

  it("yields to a dialog that already holds the caret", () => {
    const dialog = pane(
      '<section role="dialog" aria-modal="false"><button type="button">Next</button></section>',
    );
    const next = dialog.querySelector("button");
    next?.focus();
    mount();
    expect(document.activeElement).toBe(next);
  });

  it("takes the caret once a new vault's recovery-key sheet is answered", () => {
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...vaultStore.getSnapshot(),
      status: "unlocked",
    });
    offerRecoveryKey();
    const dialog = pane(
      '<section role="dialog"><button type="button">Remind me later</button></section>',
    );
    dialog.querySelector("button")?.focus();
    const tree = mount();
    dialog.remove();
    act(() => settleRecoveryOffer());
    expectTreeFocus(tree);
  });
});

// jsdom has no layout. The hook needs only the count of visible rectangles.
type ListState = "visible" | "hidden" | "empty";
function SearchPane({ state }: { state: ListState }) {
  const list = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const { query, close } = useVaultSearch(list, rows);
  const { search } = useLocation();
  function attach(node: HTMLDivElement | null) {
    list.current = node;
    if (node)
      Object.defineProperty(node, "getClientRects", {
        configurable: true,
        value: () => ({ length: Number(state !== "hidden") }),
      });
  }
  const empty = state === "empty";
  return (
    <div ref={attach}>
      <div ref={rows} tabIndex={empty ? undefined : 0} hidden={empty}>
        rows
      </div>
      <output data-testid="query">{query ?? "none"}</output>
      <output data-testid="address">{search}</output>
      <button type="button" onClick={close}>
        close
      </button>
    </div>
  );
}
function renderList(state: ListState = "visible", at = "/vault") {
  mountPage(<SearchPane state={state} />, at);
}

const output = (id: string) => screen.getByTestId(id).textContent;

describe("the vault list's search", () => {
  it("takes the keyboard when its pane is on screen", () => {
    renderList();
    expect(commitToConsumer()).toBe("took");
    expect(document.activeElement?.textContent).toBe("rows");
  });

  it("is skipped while a phone has it mounted under the tree", () => {
    renderList("hidden");
    expect(commitToConsumer()).toBe("none");
  });

  it("leaves the caret in the field when an empty list has nothing to land on", () => {
    renderList("empty");
    expect(commitToConsumer()).toBe("seen");
  });

  it("narrows to the words typed in the prompt", () => {
    renderList();
    act(() => publishSearch("bank"));
    expect(output("query")).toBe("bank");
  });

  it("seeds from an address q, and the prompt owns the words once there are any", () => {
    renderList("visible", "/vault?f=all&q=web");
    expect(output("query")).toBe("web");
    act(() => publishSearch("git"));
    expect(output("query")).toBe("git");
    // The stale q is gone from the address, so emptying the prompt cannot
    // fall back to a filter nobody can see.
    expect(output("address")).toBe("?f=all");
    act(() => publishSearch(null));
    expect(output("query")).toBe("none");
  });

  it("clears an address q from the tree's Esc", () => {
    renderList("visible", "/vault?f=all&q=web");
    act(() => screen.getByRole("button", { name: "close" }).click());
    expect(output("address")).toBe("?f=all");
  });
});
