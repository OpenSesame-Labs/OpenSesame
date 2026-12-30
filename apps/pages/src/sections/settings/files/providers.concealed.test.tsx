/**
 * The Settings file viewer never offers the device identity key (ADR 0160 §5):
 * even a contributed provider that lists and accepts it is not heard.
 */
/** @vitest-environment jsdom */
import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import { kvDelete, kvGet } from "@opensesame/app-core/lib/kv.js";
import { TRAVEL_SAFE_KEY } from "@opensesame/app-core/lib/travel/safe-flags.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VirtualFileProvider } from "@opensesame/app-core/sections/settings/virtual-files.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { vaultHooksSeams } from "../../../lib/vault/hooks.js";
import { useCategoryFiles } from "./providers.js";

afterEach(cleanup);

const INSTALLATION = "settings/features/installation-selection.yaml";
const PATH = "settings/features/plugins/surrogate-proxy.json";

const readOnly = () => ({ ok: false as const, message: "read-only" });
const files: VirtualFileProvider = {
  list: () => [
    { path: PATH, language: "json", readOnly: true, removable: false },
  ],
  read: async () => '{"id":"surrogate-proxy"}\n',
  check: readOnly,
  write: async () => readOnly(),
  remove: async () => readOnly(),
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
    expect(paths).toContain(INSTALLATION);
    expect(paths).toContain(PATH);
    expect(await first?.read(PATH)).toContain("surrogate-proxy");
    rerender();
    expect(result.current).toBe(first);
  });

  it("lists the capability documents when no panel adds a file", () => {
    const { result } = renderHook(() => useCategoryFiles("features"));
    const paths = () => result.current?.list().map((file) => file.path);
    expect(paths()).toContain(INSTALLATION);
    expect(paths()).not.toContain(PATH);
    act(() => contribute(plugin));
    expect(paths()).toContain(PATH);
  });

  it("does not list a panel's file under a category it is not drawn in", () => {
    contribute(plugin);
    const { result } = renderHook(() => useCategoryFiles("general"));
    expect(result.current).toBeNull();
  });
});

describe("the files a category offers (ADR 0134)", () => {
  it("leaves out the device identity key whoever lists it, and will not read or overwrite it", async () => {
    const publicPath = "settings/features/plugins/x.json";
    const KEY = "config/device-identity-key";

    const write = vi.fn(async (path: string) => ({ ok: true as const, path }));
    const read = vi.fn(async () => "PRIVATE KEY MATERIAL");

    const careless: VirtualFileProvider = {
      list: () => [
        { path: KEY, language: "json", readOnly: false, removable: true },
        {
          path: publicPath,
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
    expect(provider?.list().map((file) => file.path)).toContain(publicPath);
    await expect(provider?.read(KEY)).rejects.toThrow();
    await expect(provider?.write(KEY, "{}")).resolves.toMatchObject({
      ok: false,
    });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

const TRAVEL = "settings/security/travel/safe.json";
const DURESS = "settings/security/duress/status.json";
const originalHooks = { ...vaultHooksSeams };

function renderSecurityFiles(
  status: "unlocked" | "locked" = "unlocked",
  guest = false,
) {
  kvDelete(TRAVEL_SAFE_KEY);
  onTestFinished(() => {
    Object.assign(vaultHooksSeams, originalHooks);
    kvDelete(TRAVEL_SAFE_KEY);
  });
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ ...vaultStore.getSnapshot(), status, guest }),
  });
  return renderHook(() => useCategoryFiles("security"));
}

describe("Security's files in Settings' viewer (ADR 0134)", () => {
  it("lists the travel and duress files to the owner of an open vault", async () => {
    const { result } = renderSecurityFiles();
    const files = result.current;
    expect(files?.list().map((file) => file.path)).toEqual([TRAVEL, DURESS]);
    expect(files?.list().find((file) => file.path === DURESS)?.readOnly).toBe(
      true,
    );
    expect(JSON.parse((await files?.read(DURESS)) ?? "null")).toMatchObject({
      armed: false,
    });
  });

  it("writes a mark through the Travel sheet's store", async () => {
    const { result } = renderSecurityFiles();
    const outcome = await result.current?.write(
      TRAVEL,
      '{"safe":["personal"]}',
    );
    expect(outcome?.ok).toBe(true);
    expect(JSON.parse(kvGet(TRAVEL_SAFE_KEY) ?? "null")).toEqual({
      safe: ["personal"],
    });
  });

  it("draws no file for a guest or a locked device", () => {
    for (const [status, guest] of [
      ["unlocked", true],
      ["locked", false],
    ] as const) {
      const { result } = renderSecurityFiles(status, guest);
      expect(result.current).toBeNull();
    }
  });

  it("is one provider across renders", () => {
    const { result, rerender } = renderSecurityFiles();
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
