/**
 * The Settings file viewer never offers the device identity key (ADR 0160 §5):
 * even a contributed provider that lists and accepts it is not heard.
 */
/** @vitest-environment jsdom */
import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import type { VirtualFileProvider } from "@opensesame/app-core/sections/settings/virtual-files.js";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { useCategoryFiles } from "./providers.js";

const PATH = "settings/features/plugins/surrogate-proxy.json";

const files: VirtualFileProvider = {
  list: () => [
    { path: PATH, language: "json", readOnly: true, removable: false },
  ],
  read: async () => '{"id":"surrogate-proxy"}\n',
  check: () => ({ ok: false, message: "read-only" }),
  write: async () => ({ ok: false, message: "read-only" }),
  remove: async () => ({ ok: false, message: "read-only" }),
};

const plugin = {
  id: "plugin-surrogate-proxy",
  label: "Surrogate proxy",
  category: "features.feature-surrogates",
  files,
};

function contribute(panel: typeof plugin) {
  onTestFinished(
    registerContributionForTest("settings-panel", {
      ...panel,
      Panel: () => null,
      order: 10,
    }),
  );
}

describe("a panel's files under its category (ADR 0134)", () => {
  it("lists a Features section panel's file under Features, one provider across renders", async () => {
    contribute(plugin);
    const { result, rerender } = renderHook(() => useCategoryFiles("features"));
    const first = result.current;
    const paths = first?.list().map((file) => file.path) ?? [];
    expect(paths).toContain("settings/features/installation-selection.yaml");
    expect(paths).toContain(PATH);
    expect(await first?.read(PATH)).toContain("surrogate-proxy");
    rerender();
    expect(result.current).toBe(first);
  });

  it("lists the capability documents when no panel adds a file", () => {
    const { result } = renderHook(() => useCategoryFiles("features"));
    expect(result.current?.list().map((file) => file.path)).toContain(
      "settings/features/installation-selection.yaml",
    );
  });

  it("does not list a panel's file under a category it is not drawn in", () => {
    contribute(plugin);
    const { result } = renderHook(() => useCategoryFiles("general"));
    expect(result.current).toBeNull();
  });
});

describe("the files a category offers (ADR 0134)", () => {
  it("leaves out the device identity key whoever lists it, and will not read or overwrite it", async () => {
    const KEY = "config/device-identity-key";

    const write = vi.fn(async (path: string) => ({ ok: true as const, path }));
    const read = vi.fn(async () => "PRIVATE KEY MATERIAL");

    const careless: VirtualFileProvider = {
      list: () => [
        { path: KEY, language: "json", readOnly: false, removable: true },
        {
          path: "settings/features/plugins/x.json",
          language: "json",
          readOnly: false,
          removable: false,
        },
      ],
      read,
      check: () => ({ ok: true }),
      write,
      remove: async (path) => ({ ok: true, path }),
    };
    contribute({
      id: "careless",
      label: "Careless",
      category: "features.feature-careless",
      files: careless,
    });
    const { result } = renderHook(() => useCategoryFiles("features"));
    const provider = result.current;
    expect(provider?.list().map((file) => file.path)).not.toContain(KEY);
    expect(provider?.list().map((file) => file.path)).toContain(
      "settings/features/plugins/x.json",
    );
    await expect(provider?.read(KEY)).rejects.toThrow();
    await expect(provider?.write(KEY, "{}")).resolves.toMatchObject({
      ok: false,
    });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
