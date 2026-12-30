import { afterEach, expect, it, vi } from "vitest";
import { createBrowserOriginFileProvider } from "./origin-file-provider.js";

afterEach(() => vi.unstubAllGlobals());

it("shares only in-flight directory requests and checks ownership on every call", async () => {
  const getDirectory = vi.fn(async () => ({}));
  const storage = { getDirectory };
  vi.stubGlobal("navigator", { storage });
  const open = createBrowserOriginFileProvider()();
  if (!open) throw new Error("Missing native storage");
  const batch = Array.from({ length: 32 }, () => open());
  expect(getDirectory).toHaveBeenCalledTimes(1);
  storage.getDirectory = vi.fn(async () => ({}));
  expect(() => open()).toThrow("Original browser storage provider changed");
  storage.getDirectory = getDirectory;
  await Promise.all(batch);
  await open();
  expect(getDirectory).toHaveBeenCalledTimes(2);
});

it("retries the next directory request after a shared rejection", async () => {
  const getDirectory = vi
    .fn(async () => ({}))
    .mockRejectedValueOnce(new Error("unavailable"));
  vi.stubGlobal("navigator", { storage: { getDirectory } });
  const open = createBrowserOriginFileProvider()();
  if (!open) throw new Error("Missing native storage");
  await expect(Promise.all([open(), open()])).rejects.toThrow("unavailable");
  await open();
  expect(getDirectory).toHaveBeenCalledTimes(2);
});
