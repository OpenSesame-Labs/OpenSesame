/** @vitest-environment jsdom */

import {
  offerRecoveryKey,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useVaultFocus } from "./use-vault-focus.js";

function pane(html: string): HTMLElement {
  const node = document.createElement("div");
  node.innerHTML = html;
  document.body.append(node);
  return node;
}

const wrapper = ({ children }: { children?: ReactNode }) => (
  <MemoryRouter>{children}</MemoryRouter>
);

function mount(prepare?: (pane: HTMLElement) => void) {
  const tree = pane('<div role="tree" tabindex="0">tree</div>');
  prepare?.(tree);
  const list = pane("<div></div>");
  const detail = pane("<div></div>");
  renderHook(
    () =>
      useVaultFocus({
        tree: { current: tree },
        list: { current: list },
        detail: { current: detail },
        newItem: { current: null },
      }),
    { wrapper },
  );
  return tree;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("the vault's arrival focus", () => {
  it("lands on the tree when nothing else holds the caret", () => {
    const tree = mount();
    expect(document.activeElement).toBe(tree.querySelector('[role="tree"]'));
  });

  it("reveals the phone tree below a session banner without discarding its cursor", () => {
    const section = mount((pane) => {
      pane.getBoundingClientRect = () => new DOMRect(0, 108, 390, 478);
      const tree = pane.querySelector<HTMLElement>('[role="tree"]');
      if (tree)
        tree.getBoundingClientRect = () => new DOMRect(10, 350, 370, 314);
    });
    expect(document.activeElement).toBe(section.querySelector('[role="tree"]'));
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
    expect(document.activeElement).toBe(tree.querySelector('[role="tree"]'));
  });
});
