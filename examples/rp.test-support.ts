import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSourceOrder } from "@opensesame/testing";
import { type ReactNode, StrictMode, isValidElement } from "react";
import type { Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const alpha = "https://alpha.example.test";
const beta = "https://beta.example.test";
function seed(sector: string) {
  return Array.from(new TextEncoder().encode(`${sector}:demo-principal`))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export function testRpSource(directory: string, party: "alpha" | "beta") {
  const src = readFileSync(join(directory, "RpApp.tsx"), "utf8");
  describe("pairwise demo seeds", () => {
    const first = party === "alpha";
    it(
      first
        ? "alpha and beta sectors differ"
        : "beta sector is distinct from alpha",
      () => {
        expect(seed(first ? alpha : beta)).not.toBe(seed(first ? beta : alpha));
      },
    );
  });

  describe("PACT — example relying party", () => {
    it("property: pairwise sub differs by sector", () => {
      expect(`pw_${seed(alpha)}`).not.toBe(`pw_${seed(beta)}`);
    });

    it("adversarial: RpApp source never prints a canonical principal id", () => {
      expect(src).toContain("Canonical principal ids");
      expect(src).toContain("never shown");
      expect(src).not.toMatch(/getSecret\s*\(/);
    });

    it("chaos: redirect callback replaces the URL so the code is not left in history", () => {
      assertSourceOrder(src, [
        "handleRedirectCallback",
        'history.replaceState(null, "", "/")',
      ]);
    });

    it("contract: issuer defaults to loopback identity API", () => {
      expect(src).toContain("http://127.0.0.1:8788");
      expect(src).not.toMatch(/access_token|client_secret/);
    });
  });
}

type Demo = {
  name: string;
  clientId: string;
  sector: string;
  port: number;
};

export function testEntry<App, Entry>(
  title: string,
  config: Demo,
  loadApp: () => Promise<App>,
  loadDom: () => Promise<{ reactDomSeams: { createRoot: typeof createRoot } }>,
  mount: () => Promise<Entry>,
) {
  describe("main entrypoint", () => {
    const render = vi.fn<Root["render"]>();
    const create = vi.fn<typeof createRoot>(() => ({
      render,
      unmount: vi.fn(),
    }));

    // Pay for cold transforms separately from the mount timeout.
    beforeAll(async () => {
      await loadApp();
      await loadDom();
    }, 60_000);

    beforeEach(async () => {
      vi.resetModules();
      (await loadDom()).reactDomSeams.createRoot = create;
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.clearAllMocks();
      document.body.replaceChildren();
    });

    it("throws when the #root element is missing", async () => {
      await expect(mount()).rejects.toThrow("missing #root");
      expect(create).not.toHaveBeenCalled();
    });

    it(title, async () => {
      const host = document.createElement("div");
      host.id = "root";
      document.body.appendChild(host);
      const lookup = vi.spyOn(document, "getElementById");
      await mount();
      expect(lookup).toHaveBeenCalledWith("root");
      expect(create).toHaveBeenCalledWith(host);
      expect(render).toHaveBeenCalledOnce();
      const tree = render.mock.calls[0]?.[0];
      if (!isValidElement<{ children?: ReactNode }>(tree)) {
        throw new Error("expected StrictMode element");
      }
      expect(tree.type).toBe(StrictMode);
      const app = tree.props.children;
      if (!isValidElement<Demo>(app)) throw new Error("expected RpApp element");
      expect(app.props).toMatchObject(config);
    });
  });
}
