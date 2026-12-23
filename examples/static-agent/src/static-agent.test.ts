import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

describe("static AgentAuth example", () => {
  it("contains no confidential secrets", () => {
    const files = walk(root);
    expect(files.some((f) => f.endsWith("auth.md"))).toBe(true);
    for (const file of files) {
      if (!/\.(html|md|json)$/u.test(file) && !file.endsWith("main.ts"))
        continue;
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(
        /sk_live|BEGIN PRIVATE KEY|client_secret\s*[:=]/u,
      );
    }
  });

  it("publishes PRM pointing at the Identity API, not a local backend", () => {
    // SAFETY: this checked-in PRM fixture's authorization server list is asserted below.
    const prm = JSON.parse(
      readFileSync(
        join(root, "public/.well-known/oauth-protected-resource"),
        "utf8",
      ),
    ) as { authorization_servers: string[] };
    expect(prm.authorization_servers).toEqual(["http://127.0.0.1:8788"]);
  });
});

describe("the page script", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** The page's three elements; `press` is a person clicking Register. */
  async function openPage(issuer: string) {
    const out = { textContent: "" };
    let press = async (): Promise<void> => {
      throw new Error("the button has no click handler");
    };
    const elements = new Map<string, object>([
      ["#issuer", { value: issuer }],
      ["#out", out],
      [
        "#register",
        {
          addEventListener: (_type: "click", run: () => Promise<void>) => {
            press = run;
          },
        },
      ],
    ]);
    vi.stubGlobal("document", {
      querySelector: (selector: string) => elements.get(selector) ?? null,
    });
    await import("./main.js");
    return { out, press: () => press() };
  }

  it("asks the issuer in the box for an anonymous identity and shows the answer", async () => {
    const page = await openPage("http://127.0.0.1:8788///");
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push(new Request(url, init));
      expect(page.out.textContent).toBe("registering…");
      return Response.json({ registration_id: "reg_1" });
    });
    await page.press();
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "POST http://127.0.0.1:8788/agent/identity",
    ]);
    expect(requests[0]?.headers.get("content-type")).toBe("application/json");
    expect(await requests[0]?.json()).toEqual({ type: "anonymous" });
    expect(JSON.parse(page.out.textContent)).toEqual({
      registration_id: "reg_1",
    });
  });

  it("asks for nothing until the button is pressed", async () => {
    let asked = 0;
    vi.stubGlobal("fetch", async () => {
      asked += 1;
      return Response.json({});
    });
    const page = await openPage("http://127.0.0.1:8788");
    expect(asked).toBe(0);
    expect(page.out.textContent).toBe("");
  });
});
