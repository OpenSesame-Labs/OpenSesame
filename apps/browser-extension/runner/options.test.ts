// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useClientAtRestKeys } from "@opensesame/browser-at-rest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recoveryAccess } from "../entrypoints/options/recovery";
import { routeKey } from "./public-navigation";
import { createRunnerService } from "./service";
import { RunnerSettings } from "./settings";
import { SealedKv } from "./store";
import { MemoryStore } from "./test-support/memory";
import { RunnerVault } from "./vault";

// Key generation and sealed storage are real here; a loaded CI runner needs more than
// vi.waitFor's 1s default before the page has settled.
const eventually = (assertion: () => void) =>
  vi.waitFor(assertion, { timeout: 10_000 });

const html = readFileSync(
  join(__dirname, "../entrypoints/options/index.html"),
  "utf8",
);
const RP = "https://rp.example";

/** One device key for the page and the service, which load as separate module instances. */
const deviceKey = crypto.subtle.generateKey(
  { name: "AES-GCM", length: 256 },
  false,
  ["encrypt", "decrypt"],
);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

interface Wired {
  store: MemoryStore;
  requested: { permissions?: string[]; origins?: string[] }[];
  messages: { type: string; origin?: string }[];
  granted: Set<string>;
}

/** The options page over a real runner service, with the browser stubbed under it. */
async function openPage(accept = true): Promise<Wired> {
  useClientAtRestKeys(() => deviceKey);
  const store = new MemoryStore();
  const kv = new SealedKv(store);
  const settings = new RunnerSettings(kv);
  const vault = new RunnerVault(kv);
  const granted = new Set<string>();
  const service = createRunnerService({
    settings,
    vault,
    grants: {
      has: async (origin) => granted.has(origin),
      revoke: async (origin) => void granted.delete(origin),
      privateAllowed: async () => true,
    },
    pagesFor: async () => null,
    closePage: async () => undefined,
    connect: async () => null,
  });
  const wired: Wired = { store, requested: [], messages: [], granted };
  vi.stubGlobal("browser", {
    storage: {
      local: {
        get: async (key: string | null) =>
          key === null
            ? Object.fromEntries(store.rows)
            : Object.fromEntries(
                [...store.rows].filter(([name]) => name === key),
              ),
        set: async (rows: Record<string, string>) => {
          for (const [k, v] of Object.entries(rows)) store.rows.set(k, v);
        },
        remove: async (key: string) => void store.rows.delete(key),
      },
    },
    runtime: {
      sendMessage: async (message: { type: string; origin?: string }) => {
        wired.messages.push(message);
        if (message.type === "opensesame.runner.status")
          return service.status();
        if (message.type === "opensesame.runner.arm") {
          return { result: await service.arm(message.origin ?? "") };
        }
        await service.disarm(message.origin ?? "");
        return { result: "disarmed" };
      },
    },
    permissions: {
      request: async (want: { permissions?: string[]; origins?: string[] }) => {
        wired.requested.push(want);
        if (!accept) return false;
        for (const origin of want.origins ?? [])
          granted.add(origin.replace("/*", ""));
        return true;
      },
    },
  });
  document.documentElement.innerHTML = html;
  vi.resetModules();
  const fresh = await import("@opensesame/browser-at-rest");
  fresh.useClientAtRestKeys(() => deviceKey);
  await import("../entrypoints/options/main");
  await settle();
  return wired;
}

const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`[name="${name}"]`);

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => vi.unstubAllGlobals());

describe("the options page", () => {
  it("says nothing is ready on a bare install", async () => {
    await openPage();
    const ready = [...document.querySelectorAll("#ready li")].map((li) => ({
      text: li.textContent,
      ok: li.getAttribute("data-ok"),
    }));
    expect(
      document.querySelector<HTMLButtonElement>("#drive-arm")?.disabled,
    ).toBe(true);
    expect(document.querySelector("#drive-origin")?.textContent).toContain(
      "Save a credential first",
    );
    expect(ready).toEqual([
      { text: "Server connection", ok: "false" },
      { text: "Private window allowed (to prove a login)", ok: "true" },
      { text: "Recovery key for backups", ok: "false" },
      { text: "Saved logins: 0", ok: "false" },
    ]);
  });

  it("saves a credential sealed, never in the clear, and clears the form", async () => {
    const wired = await openPage();
    const form = document.querySelector<HTMLFormElement>("#credential");
    for (const [name, value] of [
      ["origin", RP],
      ["username", "ada"],
      ["password", "hunter2-hunter2"],
    ] as const) {
      const input = field(name);
      if (input) input.value = value;
    }
    form?.dispatchEvent(new Event("submit", { cancelable: true }));
    await eventually(() => {
      expect(document.querySelector("#credentials")?.textContent).toContain(RP);
    });
    expect(field("password")?.value).toBe("");
    for (const [key, value] of wired.store.rows) {
      expect(value.startsWith("osc2."), key).toBe(true);
      expect(value).not.toContain("hunter2");
    }
  });

  it("refuses a credential for an origin the runner would not drive", async () => {
    const wired = await openPage();
    const input = field("origin");
    if (input) input.value = "http://rp.example";
    const pw = field("password");
    if (pw) pw.value = "x";
    document
      .querySelector("#credential")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    expect(document.querySelector("#hint")?.textContent).toContain(
      "site address",
    );
    expect(document.activeElement).toBe(input);
    expect(wired.store.rows.size).toBe(0);
  });

  it("saves the Host session sealed and clears the field", async () => {
    const wired = await openPage();
    const token = document.querySelector<HTMLInputElement>("#token");
    if (token) token.value = "session-token-value";
    document.querySelector<HTMLButtonElement>("#token-save")?.click();
    await eventually(() => {
      expect(document.querySelector("#ready li")?.getAttribute("data-ok")).toBe(
        "true",
      );
    });
    expect(token?.value).toBe("");
    for (const value of wired.store.rows.values()) {
      expect(value).not.toContain("session-token-value");
      expect(value.startsWith("osc2.")).toBe(true);
    }
    expect(document.querySelector("#ready li")?.getAttribute("data-ok")).toBe(
      "true",
    );
  });

  it("asks the browser for one origin and scripting on the click, then arms it", async () => {
    const wired = await openPage();
    const input = field("origin");
    if (input) input.value = RP;
    const pw = field("password");
    if (pw) pw.value = "pw";
    document
      .querySelector("#credential")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    await eventually(() => {
      expect(
        document.querySelector<HTMLSelectElement>("#drive-origin")?.value,
      ).toBe(RP);
    });
    document.querySelector<HTMLButtonElement>("#drive-arm")?.click();
    await eventually(() => {
      expect(document.querySelector("#armed")?.textContent).toContain(RP);
    });
    expect(wired.requested).toEqual([
      { permissions: ["scripting"], origins: [`${RP}/*`] },
    ]);
    expect(
      wired.messages.some(
        (m) => m.type === "opensesame.runner.arm" && m.origin === RP,
      ),
    ).toBe(true);
    expect(document.querySelector("#armed")?.textContent).toContain(RP);
  });

  it.each(["allow", "decline", "mismatch", "save only"])(
    "standard setup handles %s",
    async (action) => {
      const wired = await openPage(action !== "decline");
      const origin = action === "mismatch" ? "https://another.example" : "";
      for (const [name, value] of Object.entries({
        origin,
        username: "test",
        password: "test password",
        loginUrl: `${RP}/login`,
        changeUrl: `${RP}/change`,
        accountUrl: `${RP}/account`,
      })) {
        const input = field(name);
        if (input) input.value = value;
      }
      field("loginUrl")?.dispatchEvent(new Event("change", { bubbles: true }));
      expect(field("origin")?.value).toBe(origin || RP);
      expect(wired.requested).toEqual([]);
      document
        .querySelector<HTMLButtonElement>(
          action === "save only" ? "#credential button" : "#save-allow",
        )
        ?.click();
      if (action === "allow") {
        await eventually(() =>
          expect(document.querySelector("#armed")?.textContent).toContain(RP),
        );
      } else if (action === "save only") {
        await eventually(() =>
          expect(document.querySelector("#credentials")?.textContent).toContain(
            RP,
          ),
        );
      } else {
        await settle();
        expect(wired.store.rows.size).toBe(0);
        expect(field("password")?.value).toBe("test password");
      }
      expect(wired.requested).toEqual(
        action === "allow" || action === "decline"
          ? [{ permissions: ["scripting"], origins: [`${RP}/*`] }]
          : [],
      );
      expect(
        wired.messages.filter((m) => m.type === "opensesame.runner.arm"),
      ).toHaveLength(action === "allow" ? 1 : 0);
    },
  );

  it("pins a created recovery key and shows its private half once", async () => {
    await openPage();
    document.querySelector<HTMLButtonElement>("#recovery-create")?.click();
    await eventually(() => {
      expect(
        document.querySelector<HTMLElement>("#recovery-private-field")?.hidden,
      ).toBe(false);
    });
    const privateKey = JSON.parse(
      document.querySelector<HTMLTextAreaElement>("#recovery-private")?.value ??
        "{}",
    );
    expect(privateKey.d).toBeDefined();
    await eventually(() => {
      expect(
        document.querySelectorAll("#ready li")[2]?.getAttribute("data-ok"),
      ).toBe("true");
    });
  });

  it("refuses a recovery key that is not a usable public key", async () => {
    await openPage();
    const area =
      document.querySelector<HTMLTextAreaElement>("#recovery-public");
    if (area) area.value = '{"kty":"oct","k":"AAAA"}';
    document.querySelector<HTMLButtonElement>("#recovery-pin")?.click();
    await eventually(() => {
      expect(document.querySelector("#hint")?.textContent).toContain(
        "public RSA-OAEP key",
      );
    });
  });
});

describe("recovery site access", () => {
  it.each([true, false])(
    "rechecks previously granted access at confirmation (still allowed: %s)",
    async (allowed) => {
      const contains = vi
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(allowed);
      vi.stubGlobal("browser", { permissions: { contains } });
      const request = vi.fn();
      const confirm = await recoveryAccess(RP, request);
      expect(contains).toHaveBeenCalledOnce();
      expect(await confirm()).toBe(allowed);
      expect(contains).toHaveBeenCalledTimes(2);
      expect(contains).toHaveBeenLastCalledWith({
        permissions: ["scripting"],
        origins: [`${RP}/*`],
      });
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("requests missing access only on confirmation and respects refusal", async () => {
    vi.stubGlobal("browser", { permissions: { contains: async () => false } });
    const request = vi.fn().mockResolvedValue(false);
    const confirm = await recoveryAccess(RP, request);
    expect(request).not.toHaveBeenCalled();
    const result = confirm();
    expect(request).toHaveBeenCalledExactlyOnceWith(RP);
    expect(await result).toBe(false);
  });
});

describe("forgetting a route", () => {
  it.each([
    ["/login", "Forgot routes between these pages.", true],
    ["/", "Enter a permanent HTTPS address", false],
    ["/login?query=1", "Enter a permanent HTTPS address", false],
  ] as const)(
    "validates %s before changing local history",
    async (path, notice, removed) => {
      const { store, requested } = await openPage();
      const kv = new SealedKv(store);
      const start = `${RP}/`;
      const goal = `${RP}${path}`;
      const key = await routeKey(start, goal);
      await kv.set(key, "selected");
      await kv.set(await routeKey(start, ""), "other");
      const from = field("start");
      const to = field("goal");
      if (!from || !to) throw new Error("Missing navigation fields");
      from.value = start;
      to.value = goal;
      document
        .querySelector<HTMLButtonElement>('button[name="forget"]')
        ?.click();
      await eventually(() =>
        expect(document.querySelector("#route-review")?.textContent).toContain(
          notice,
        ),
      );
      expect(await kv.names("navigation.")).toHaveLength(removed ? 1 : 2);
      expect(await kv.get(await routeKey(start, ""))).toBe("other");
      expect(requested).toEqual([]);
    },
  );
});
