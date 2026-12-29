import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLIPBOARD_READ_NOTICE,
  clearCopiedSecret,
  useCopySecret,
  useSessionGuards,
} from "./hooks.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: Error) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function flushClipboard() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

type ClipboardStub = {
  readText: ReturnType<typeof vi.fn>;
  writeText: ReturnType<typeof vi.fn>;
};

function stubClipboard(overrides: Partial<ClipboardStub> = {}): ClipboardStub {
  const clipboard: ClipboardStub = {
    readText: vi.fn().mockResolvedValue(""),
    writeText: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  Object.defineProperty(navigator, "permissions", {
    value: {
      query: vi.fn().mockResolvedValue({ state: "granted" }),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis.navigator, "clipboard", {
    value: clipboard,
    configurable: true,
  });
  return clipboard;
}

function promptClipboard(
  pending?: [value: string, write: Promise<void>],
  firstPermission?: Promise<{ state: string }>,
) {
  let contents = "";
  const clipboard = stubClipboard({
    writeText: vi.fn(async (value: string) => {
      if (pending?.[0] === value) await pending[1];
      contents = value;
    }),
  });
  const query = vi.fn().mockResolvedValue({ state: "prompt" });
  if (firstPermission) query.mockReturnValueOnce(firstPermission);
  Object.defineProperty(navigator, "permissions", {
    value: { query },
    configurable: true,
  });
  return { ...clipboard, contents: () => contents };
}

const initialDelay = vaultStore.getSnapshot().prefs?.clipboardClearSeconds ?? 0;

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
  clearNotices();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("clipboard lifecycle races", () => {
  beforeEach(() => {
    act(() => vaultStore.setPrefs({ clipboardClearSeconds: 0 }));
  });

  it("keeps a newer identical copy tracked when an old read finishes", async () => {
    const oldRead = deferred<string>();
    let contents = "";
    const clipboard = stubClipboard({
      readText: vi.fn().mockImplementation(async () => contents),
      writeText: vi.fn().mockImplementation(async (value: string) => {
        contents = value;
      }),
    });
    const { result } = renderHook(() => useCopySecret());
    await expect(result.current("same-secret")).resolves.toBe("copied");
    contents = "replaced externally";
    clipboard.readText.mockImplementationOnce(() => oldRead.promise);

    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.readText).toHaveBeenCalledTimes(1);
    await expect(result.current("same-secret")).resolves.toBe("copied");
    oldRead.resolve("replaced externally");
    await flushClipboard();
    expect(contents).toBe("same-secret");

    clearCopiedSecret();
    await flushClipboard();
    expect(contents).toBe("");
  });

  it("does not let a stale permission check erase a newer copy", async () => {
    const oldPermission = deferred<{ state: string }>();
    const clipboard = promptClipboard(undefined, oldPermission.promise);
    const { result } = renderHook(() => useCopySecret());
    await result.current("old-secret");
    clearCopiedSecret();
    await expect(result.current("new-secret")).resolves.toBe("copied");
    oldPermission.resolve({ state: "prompt" });
    await flushClipboard();
    expect(clipboard.contents()).toBe("new-secret");
    expect(clipboard.readText).not.toHaveBeenCalled();

    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.contents()).toBe("");
  });

  it("prevents a late write and its cleanup from erasing a newer copy", async () => {
    const firstWrite = deferred<void>();
    const oldPermission = deferred<{ state: string }>();
    const clipboard = promptClipboard(
      ["old-secret", firstWrite.promise],
      oldPermission.promise,
    );
    const { result } = renderHook(() => useCopySecret());
    const lateCopy = result.current("old-secret");
    clearCopiedSecret();
    await expect(result.current("new-secret")).resolves.toBe("unavailable");
    expect(clipboard.writeText).not.toHaveBeenCalledWith("new-secret");

    firstWrite.resolve();
    await flushClipboard();
    expect(clipboard.contents()).toBe("old-secret");
    await expect(result.current("new-secret")).resolves.toBe("copied");
    oldPermission.resolve({ state: "prompt" });
    await expect(lateCopy).resolves.toBe("unavailable");
    expect(clipboard.contents()).toBe("new-secret");

    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.contents()).toBe("");
  });

  it("does not start a copy while a clipboard clear write is pending", async () => {
    const clearWrite = deferred<void>();
    const clipboard = promptClipboard(["", clearWrite.promise]);
    const { result } = renderHook(() => useCopySecret());
    await result.current("old-secret");
    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
    await expect(result.current("new-secret")).resolves.toBe("unavailable");
    expect(clipboard.writeText).not.toHaveBeenCalledWith("new-secret");
    clearWrite.resolve();
    await flushClipboard();
    await expect(result.current("new-secret")).resolves.toBe("copied");
    expect(clipboard.contents()).toBe("new-secret");
    clearCopiedSecret();
    await flushClipboard();
  });

  it("still clears the old copy if a newer write fails during lock", async () => {
    const newWrite = deferred<void>();
    const clipboard = promptClipboard(["new-secret", newWrite.promise]);
    const { result } = renderHook(() => useCopySecret());
    await result.current("old-secret");
    const failedCopy = result.current("new-secret");
    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.contents()).toBe("old-secret");
    expect(clipboard.writeText).not.toHaveBeenCalledWith("");
    newWrite.reject(new Error("denied"));
    await expect(failedCopy).resolves.toBe("unavailable");
    await flushClipboard();
    expect(clipboard.contents()).toBe("");
  });

  it("keeps the clipboard notice through lock and overlapping reads", async () => {
    const firstRead = deferred<string>();
    const secondRead = deferred<string>();
    const clipboard = stubClipboard({
      readText: vi
        .fn()
        .mockReturnValueOnce(firstRead.promise)
        .mockReturnValueOnce(secondRead.promise),
    });
    const { result } = renderHook(() => {
      useSessionGuards();
      return useCopySecret();
    });
    const hasNotice = () =>
      listNotices().some((notice) => notice.id === CLIPBOARD_READ_NOTICE.id);
    await result.current("secret");
    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.readText).toHaveBeenCalledTimes(1);
    expect(hasNotice()).toBe(true);

    act(() => vaultStore.lock());
    expect(hasNotice()).toBe(true);
    await flushClipboard();
    expect(clipboard.readText).toHaveBeenCalledTimes(2);
    secondRead.resolve("a newer external value");
    await flushClipboard();
    expect(hasNotice()).toBe(true);
    firstRead.resolve("a newer external value");
    await flushClipboard();
    expect(hasNotice()).toBe(false);
  });
});

describe("sensitive clipboard races", () => {
  beforeEach(() => {
    act(() => vaultStore.setPrefs({ clipboardClearSeconds: initialDelay }));
  });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }
  function timedCopy() {
    act(() => vaultStore.setPrefs({ clipboardClearSeconds: 10 }));
    return renderHook(() => useCopySecret());
  }

  it("finishes a copy begun before lock by attempting to clear that value", async () => {
    const write = deferred<void>();
    const clipboard = stubClipboard({
      readText: vi.fn().mockResolvedValue("pending-secret"),
      writeText: vi
        .fn()
        .mockReturnValueOnce(write.promise)
        .mockResolvedValue(undefined),
    });
    const { result } = renderHook(() => useCopySecret());
    const copy = result.current("pending-secret");
    clearCopiedSecret();
    await act(async () => {
      write.resolve();
      await expect(copy).resolves.toBe("unavailable");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
  });

  it("keeps a newer copy when the previous clear's read completes", async () => {
    const read = deferred<string>();
    const clipboard = stubClipboard();
    clipboard.readText.mockReturnValue(read.promise);
    const { result } = renderHook(() => useCopySecret());
    await result.current("first");
    clearCopiedSecret();
    await flushClipboard();
    await expect(result.current("second")).resolves.toBe("copied");
    await act(async () => {
      read.resolve("first");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(clipboard.writeText).toHaveBeenLastCalledWith("second");
    clipboard.readText.mockResolvedValue("second");
    clearCopiedSecret();
    await flushClipboard();
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
  });

  it("preserves the previous clear deadline if a second copy is denied", async () => {
    vi.useFakeTimers();
    const clipboard = stubClipboard({
      readText: vi.fn().mockResolvedValue("first"),
      writeText: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("denied"))
        .mockResolvedValue(undefined),
    });
    const { result } = timedCopy();
    await result.current("first");
    vi.advanceTimersByTime(5_000);
    await expect(result.current("second")).resolves.toBe("unavailable");
    await advance(5_000);
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
  });

  it("retries as a lock clear if locking occurs during a denied timed read", async () => {
    vi.useFakeTimers();
    const read = deferred<string>();
    const clipboard = stubClipboard();
    clipboard.readText.mockReturnValue(read.promise);
    const { result } = timedCopy();
    await result.current("first");
    await advance(10_000);
    clearCopiedSecret();
    // Both reads fail, so lock falls back to writing an empty clipboard.
    clipboard.readText.mockRejectedValue(new Error("denied"));
    await act(async () => {
      read.reject(new Error("denied"));
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
  });

  it("warns when a timed read fails and retains the copy for a lock attempt", async () => {
    vi.useFakeTimers();
    const clipboard = stubClipboard({
      readText: vi.fn().mockRejectedValue(new Error("denied")),
    });
    const { result } = timedCopy();
    await result.current("secret");
    await advance(10_000);
    expect(clipboard.writeText).not.toHaveBeenCalledWith("");
    expect(
      listNotices().some((notice) => notice.id === "clipboard-clear-failed"),
    ).toBe(true);
    clearCopiedSecret();
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(clipboard.writeText).toHaveBeenLastCalledWith("");
    expect(
      listNotices().some((notice) => notice.id === "clipboard-clear-failed"),
    ).toBe(false);
  });
});
