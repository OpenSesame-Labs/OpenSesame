import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_SAVE_MS,
  anyDirtyEdit,
  hasDraftSaver,
  holdDirtyEdit,
  holdReload,
  registerDraftSaver,
  reloadIsHeld,
  resetDirtyEdits,
  saveDirtyDrafts,
  subscribeDirtyEdit,
  subscribeDraftSavers,
} from "./dirty-edit.js";

afterEach(resetDirtyEdits);

describe("dirty edits", () => {
  it("is clean until an editor holds, and clean again when that hold ends", () => {
    expect(anyDirtyEdit()).toBe(false);
    const release = holdDirtyEdit("item");
    expect(anyDirtyEdit()).toBe(true);
    release();
    expect(anyDirtyEdit()).toBe(false);
    release();
    expect(anyDirtyEdit()).toBe(false);
  });

  it("puts off a reload without calling anything unsaved", () => {
    let heard = 0;
    const stop = subscribeDirtyEdit(() => {
      heard += 1;
    });
    const release = holdReload();
    expect(reloadIsHeld()).toBe(true);
    // An unsaved edit would keep every tour off the page.
    expect(anyDirtyEdit()).toBe(false);
    release();
    release();
    expect(reloadIsHeld()).toBe(false);
    expect(heard).toBe(1);
    stop();
  });

  it("stays dirty while any one hold remains", () => {
    const first = holdDirtyEdit("a");
    const second = holdDirtyEdit("b");
    first();
    expect(anyDirtyEdit()).toBe(true);
    second();
    expect(anyDirtyEdit()).toBe(false);
  });

  it("tells subscribers when the page becomes clean", () => {
    const seen: boolean[] = [];
    const stop = subscribeDirtyEdit(() => {
      seen.push(anyDirtyEdit());
    });
    const release = holdDirtyEdit("item");
    release();
    stop();
    expect(seen).toEqual([true, false]);
  });

  it("tells subscribers when the first editor opens and the last closes", () => {
    const seen: boolean[] = [];
    const stop = subscribeDraftSavers(() => seen.push(hasDraftSaver()));
    const first = registerDraftSaver("first", () => true);
    const second = registerDraftSaver("second", () => true);
    first();
    second();
    stop();
    expect(seen).toEqual([true, false]);
  });

  it("runs every saver and keeps going when one fails", async () => {
    const order: string[] = [];
    registerDraftSaver("ok", async () => {
      order.push("ok");
      return true;
    });
    registerDraftSaver("no", () => {
      order.push("no");
      throw new Error("cannot");
    });
    expect(hasDraftSaver()).toBe(true);
    await saveDirtyDrafts();
    expect(order.sort()).toEqual(["no", "ok"]);
  });

  it("stops waiting for a saver that never answers", async () => {
    vi.useFakeTimers();
    registerDraftSaver("stuck", () => new Promise(() => {}));
    const saved = vi.fn();
    void saveDirtyDrafts().then(saved);
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS - 1);
    expect(saved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("drops a saver when its editor unmounts", async () => {
    const release = registerDraftSaver("item", () => {
      throw new Error("should have been dropped");
    });
    release();
    await saveDirtyDrafts();
    expect(hasDraftSaver()).toBe(false);
  });
});
