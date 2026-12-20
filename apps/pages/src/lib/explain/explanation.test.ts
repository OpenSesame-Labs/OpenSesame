/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { explainTarget, explanationFor } from "./explanation.js";

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) throw new Error(`no #${id}`);
  return element;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("explainTarget", () => {
  it("lands on the control around what was pointed at", () => {
    mount(
      '<a href="/vault" id="row" role="treeitem"><span id="in">vault/</span></a>',
    );
    expect(explainTarget(document.getElementById("in"))?.id).toBe("row");
  });

  it("is nothing for plain text, a menu or the explanation itself", () => {
    mount(
      '<p id="p">text</p><div class="ctxmenu"><button id="m">Open</button></div><div class="explain-card"><button id="c">x</button></div>',
    );
    expect(explainTarget(document.getElementById("p"))).toBeNull();
    expect(explainTarget(document.getElementById("m"))).toBeNull();
    expect(explainTarget(document.getElementById("c"))).toBeNull();
  });
});

describe("explanationFor", () => {
  it("reads the authored sentence first, keeping the row's key", () => {
    mount(
      '<a href="/vault" id="r" role="treeitem" aria-label="Vault" aria-description="Press g then v" data-explain="Your encrypted items.">vault/</a>',
    );
    const row = byId("r");
    expect(explanationFor(row)).toEqual({
      subject: "Vault",
      text: "Your encrypted items. Press g then v.",
      keys: undefined,
    });
  });

  it("explains a directory row by its role when nothing is authored", () => {
    mount(
      '<a href="/x" id="r" role="treeitem" aria-expanded="false" aria-label="Grants">grants</a>',
    );
    const row = byId("r");
    expect(explanationFor(row).text).toBe(
      "Grants is a directory. Right arrow opens it; Enter goes there.",
    );
  });

  it("adds a tooltip that says more than the name", () => {
    mount(
      '<button id="b" aria-label="Revoke" title="Revoke every session">x</button>',
    );
    const button = byId("b");
    expect(explanationFor(button)).toMatchObject({
      subject: "Revoke",
      text: "Revoke. Revoke every session.",
    });
  });

  it("says a switch's state and how to change it", () => {
    mount(
      '<button id="s" role="switch" aria-checked="true" aria-label="Sync">s</button>',
    );
    expect(explanationFor(byId("s")).text).toBe(
      "Sync is on. Space changes it.",
    );
  });
});
