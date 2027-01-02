// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type {
  ErrorReply,
  FillStatus,
  OutcomeReply,
  PairState,
} from "../fill/wire";
import { DAEMON_PATTERN } from "../sites/patterns";
import { type PanelElements, type PanelPorts, mountPanel } from "./panel";
import { describeOutcome, toneOf } from "./say";

function byId<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`missing #${id}`);
  return found;
}

const popup = readFileSync(
  join(__dirname, "../../entrypoints/popup/index.html"),
  "utf8",
);

function elements(): PanelElements {
  document.body.innerHTML = new DOMParser().parseFromString(
    popup,
    "text/html",
  ).body.innerHTML;
  return {
    origin: byId("origin", HTMLParagraphElement),
    site: byId("site", HTMLButtonElement),
    pair: byId("pair", HTMLButtonElement),
    code: byId("code", HTMLOutputElement),
    refs: byId("refs", HTMLFieldSetElement),
    go: byId("go", HTMLButtonElement),
    mark: byId("mark", HTMLSpanElement),
  };
}

const ON: FillStatus = {
  origin: "https://example.com",
  enabled: true,
  references: ["Web/example.com"],
  passkey: false,
};
const OFF: FillStatus = { ...ON, enabled: false };

async function panel(
  status: FillStatus | ErrorReply,
  {
    pair,
    request,
    els = elements(),
  }: {
    pair?: PairState;
    request?: PanelPorts["request"];
    els?: PanelElements;
  } = {},
) {
  const calls: string[] = [];
  const asked: string[][] = [];
  async function answer<T>(call: string, reply: T) {
    calls.push(call);
    return reply;
  }
  const ports: PanelPorts = {
    status: () => answer("status", status),
    trigger: (ref) =>
      answer<OutcomeReply>(`trigger ${ref ?? ""}`, { outcome: "filled" }),
    enable: (origin) => answer(`enable ${origin}`, ON),
    disable: () => answer("disable", OFF),
    pair: () => answer<PairState>("pair", pair ?? { state: "paired" }),
    request: async (origins) => {
      asked.push([...origins]);
      return request ? request(origins) : true;
    },
  };
  await mountPanel(els, ports);
  return { ...els, calls, asked, ports };
}

async function click(button: HTMLButtonElement) {
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("the companion popup", () => {
  it("offers no fill or pairing shortcut while independent local approval is pending", async () => {
    const { go, pair, mark, calls } = await panel({
      ...ON,
      references: [],
      error: "approval_required",
    });
    expect(go.hidden).toBe(true);
    expect(pair.hidden).toBe(true);
    expect(mark.getAttribute("aria-label")).toContain(
      "opensesame daemon fill authorize",
    );
    expect(calls).toEqual(["status"]);
  });
  it("puts a passkey first: the fill key is disabled and the mark says so", async () => {
    const { go, mark } = await panel({ ...ON, passkey: true });
    expect(go.disabled).toBe(true);
    expect(mark.getAttribute("aria-label")).toContain("passkey");
    expect(mark.dataset.tone).toBe("warn");
  });

  it("switching a site on asks the browser for that one host, then tells the background", async () => {
    const { site, calls, asked } = await panel(OFF);
    expect(site.getAttribute("aria-checked")).toBe("false");
    await click(site);
    expect(asked).toEqual([["https://example.com/*", DAEMON_PATTERN]]);
    expect(calls.at(-1)).toBe("enable https://example.com");
    expect(site.getAttribute("aria-checked")).toBe("true");
  });

  it("a grant the browser refused switches nothing on", async () => {
    const { site, calls, mark } = await panel(OFF, {
      request: async () => false,
    });
    await click(site);
    expect(calls).toEqual(["status"]);
    expect(mark.getAttribute("aria-label")).toBe(
      "Allow site access in your browser",
    );
  });

  it("recovers after a rejected browser prompt", async () => {
    const { site, calls, mark, ports } = await panel(OFF, {
      request: async () => {
        throw new Error("prompt closed");
      },
    });
    await click(site);
    expect(calls).toEqual(["status"]);
    expect(mark.dataset.tone).toBe("warn");
    ports.request = async () => true;
    await click(site);
    expect(site.getAttribute("aria-checked")).toBe("true");
  });

  it("ignores a repeated fill while waiting for the first result", async () => {
    const { go, calls } = await panel(ON);
    go.click();
    await click(go);
    expect(calls).toEqual(["status", "trigger Web/example.com"]);
    await click(go);
    expect(calls).toHaveLength(3);
  });

  it("switching off tells the background and asks the browser for nothing", async () => {
    const { site, calls, asked, go } = await panel(ON);
    await click(site);
    expect(asked).toEqual([]);
    expect(calls.at(-1)).toBe("disable");
    expect(go.hidden).toBe(true);
  });

  it("offers pairing only when unpaired, asks for the daemon's host, and shows the code", async () => {
    const { pair, site, asked, code } = await panel(
      { ...ON, references: [], error: "not_paired" },
      { pair: { state: "pending", code: "ABCDEFGH" } },
    );
    expect(pair.hidden).toBe(false);
    await click(pair);
    expect(asked).toEqual([[DAEMON_PATTERN]]);
    expect(code.value).toBe("ABCD-EFGH");
    await click(site);
    expect(code.value).toBe("");
    expect(pair.hidden).toBe(true);
  });

  it("says the plugin is off, and offers no fill", async () => {
    const { go, pair, mark } = await panel({
      ...ON,
      references: [],
      error: "plugin_off",
    });
    expect(go.hidden).toBe(true);
    expect(pair.hidden).toBe(true);
    expect(mark.dataset.tone).toBe("off");
  });

  it("fills with the chosen entry and reports only an outcome", async () => {
    const { refs, go, calls, mark } = await panel({
      ...ON,
      references: ["Web/a", "Web/b"],
    });
    expect(refs.hidden).toBe(false);
    refs.querySelector<HTMLInputElement>('input[value="Web/b"]')?.click();
    await click(go);
    expect(calls.at(-1)).toBe("trigger Web/b");
    expect(mark.dataset.tone).toBe("ok");
  });

  it("offers no switch for a tab with no web page", async () => {
    const { site, go, mark } = await panel({
      ...OFF,
      origin: null,
      references: [],
    });
    expect(site.hidden).toBe(true);
    expect(go.hidden).toBe(true);
    expect(mark.getAttribute("aria-label")).toBe(
      "This tab has no web page to fill",
    );
  });

  it("marks a background it cannot reach", async () => {
    const { go, mark } = await panel({ error: "daemon_unreachable" });
    expect(mark.dataset.tone).toBe("warn");
    expect(go.hidden).toBe(true);
  });
});

it("names each icon key and hides unavailable entries with their legend", async () => {
  const els = elements();
  for (const button of document.querySelectorAll("button")) {
    expect(button.title).toBeTruthy();
    expect(button.getAttribute("aria-label")).toBe(button.title);
    expect(button.textContent?.trim()).toBe("");
    expect(button.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
  }
  await panel(OFF, { els });
  expect(els.refs.hidden).toBe(true);
  expect(els.go.hidden).toBe(true);
});

describe("the popup's words for an outcome", () => {
  it("directs approval to the independent local operator channel before retrying", () => {
    for (const phrase of [
      "opensesame daemon fill requests",
      "opensesame daemon fill authorize",
      "Reopen this popup and retry Fill",
    ]) {
      expect(describeOutcome("approval_required")).toContain(phrase);
    }
    expect(toneOf("approval_required")).toBe("warn");
  });
  it("says a password with a pepper slot was filled as far as the slot, and names no secret", () => {
    expect(describeOutcome("pepper_next")).toBe(
      "Filled. Type your part of the password now",
    );
    expect(toneOf("pepper_next")).toBe("ok");
  });

  it("sends an earlier pepper's password to be converted, as a warning", () => {
    expect(describeOutcome("legacy_password")).toBe(
      "Open this login in your vault to update the password",
    );
    expect(toneOf("legacy_password")).toBe("warn");
  });
});
