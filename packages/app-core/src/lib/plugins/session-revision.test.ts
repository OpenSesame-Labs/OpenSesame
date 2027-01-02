/**
 * A session follows the pairing, not just the daemon's host: a re-pair on the
 * same host reads again, an answer for an older pairing is never drawn, and a
 * switch is bound to the pairing it was issued for.
 */
import type { BoundaryValue } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { pluginById } from "./catalog.js";
import type {
  PluginDaemon,
  PluginDaemonRequest,
  PluginDaemonTarget,
} from "./client.js";
import { createPluginSession } from "./session.js";

const json = (body: BoundaryValue, status = 200) =>
  new Response(JSON.stringify(body), { status });

const state = (enabled: boolean) => ({
  id: "surrogate-proxy",
  capability: "agents.surrogate-credentials",
  installed: true,
  version: "0.1.0",
  enabled,
  forced_off: false,
  active: enabled,
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const at = (host: string, revision: number): PluginDaemonTarget => ({
  label: host,
  host,
  revision,
});

const desk = (revision: number) => at("desk.tail.ts.net", revision);

type Held = {
  path: string;
  /** The pairing this request was issued under, as the port resolved it. */
  sentTo: PluginDaemonTarget | null;
  init: PluginDaemonRequest;
  answer: (response: Response) => void;
};

/** A port whose answers the test releases by hand, and whose pairing it moves. */
function heldDaemon(
  initial: PluginDaemonTarget | null,
  { notify = true, rejectOnAbort = false } = {},
) {
  let target = initial;
  const listeners = new Set<() => void>();
  const held: Held[] = [];
  const port: PluginDaemon = {
    target: () => target,
    request: (path, init) =>
      new Promise<Response>((resolve, reject) => {
        held.push({ path, sentTo: target, init, answer: resolve });
        if (rejectOnAbort) {
          init.signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }
      }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    port,
    held,
    listeners,
    get paths() {
      return held.map(({ init, path }) => `${init.method} ${path}`);
    },
    async answerRead(index: number, enabled: boolean) {
      held[index]?.answer(json({ plugins: [state(enabled)] }));
      await settle();
      held[index + 1]?.answer(json({ notices: [] }));
      await settle();
    },
    move(next: PluginDaemonTarget | null) {
      target = next;
      if (notify) for (const listener of listeners) listener();
    },
    pending: (path: string) => held.filter((entry) => entry.path === path),
  };
}

const session = (port: PluginDaemon) =>
  createPluginSession(pluginById("surrogate-proxy"), port);

describe("a session across pairings of the same daemon", () => {
  it("reads again after a re-pair on the same host, and clears 'unauthorized'", async () => {
    const daemon = heldDaemon(desk(1));
    const open = session(daemon.port);
    open.ensure();
    daemon.held[0]?.answer(json({ error: "operator_unauthorized" }, 401));
    await settle();
    expect(open.view().error).toBe("unauthorized");
    daemon.move(desk(2));
    await settle();
    expect(open.view()).toMatchObject({ busy: true, error: null });
    await daemon.answerRead(1, false);
    expect(open.view().error).toBeNull();
    expect(open.view().state?.enabled).toBe(false);
    expect(open.view().daemon?.revision).toBe(2);
  });

  it("does not read again when nothing about the pairing moved", async () => {
    const daemon = heldDaemon(desk(1));
    const open = session(daemon.port);
    open.ensure();
    open.ensure();
    expect(daemon.held).toHaveLength(1);
    daemon.move(desk(1));
    expect(daemon.held).toHaveLength(1);
  });

  it.each([
    [
      "drops an old read that answers after a re-pair",
      () => json({ plugins: [state(true)] }),
    ],
    [
      "drops an old refusal that arrives after a re-pair",
      () => json({ error: "operator_unauthorized" }, 401),
    ],
  ] as const)("%s", async (_, lateAnswer) => {
    const daemon = heldDaemon(desk(1));
    const open = session(daemon.port);
    open.ensure();
    daemon.move(desk(2));
    await daemon.answerRead(1, false);
    expect(open.view().state?.enabled).toBe(false);
    daemon.held[0]?.answer(lateAnswer());
    await settle();
    expect(open.view().error).toBeNull();
    expect(open.view().state?.enabled).toBe(false);
    expect(open.view().daemon?.revision).toBe(2);
    expect(daemon.held).toHaveLength(3);
  });
});

async function loadedOn(daemon: ReturnType<typeof heldDaemon>) {
  const open = session(daemon.port);
  open.ensure();
  await daemon.answerRead(0, true);
  expect(open.view().state?.enabled).toBe(true);
  return open;
}

describe("a switch is bound to the pairing it was issued for", () => {
  it("discards the answer of a switch whose target moved while it was out", async () => {
    const daemon = heldDaemon(desk(1));
    const open = await loadedOn(daemon);
    const switched = open.toggle();
    expect(daemon.pending("/v1/plugins/surrogate-proxy")).toHaveLength(1);
    daemon.move(at("lab.tail.ts.net", 2));
    // The new target is read; its answer is what the view shows.
    daemon.pending("/v1/plugins")[1]?.answer(json({ plugins: [state(true)] }));
    await settle();
    daemon
      .pending("/v1/plugins/surrogate-proxy/notices")[1]
      ?.answer(json({ notices: [] }));
    await settle();
    const put = daemon.pending("/v1/plugins/surrogate-proxy")[0];
    put?.answer(json(state(false)));
    await switched;
    await settle();
    expect(open.view().daemon?.host).toBe("lab.tail.ts.net");
    expect(open.view().state?.enabled).toBe(true);
    expect(open.view().busy).toBe(false);
    expect(open.view().error).toBeNull();
  });

  it("refuses a switch after the target changed, and sends nothing to the new daemon", async () => {
    // A port whose listeners were not told: the view still holds the old state.
    const daemon = heldDaemon(desk(1), { notify: false });
    const open = await loadedOn(daemon);
    const before = daemon.held.length;
    daemon.move(at("lab.tail.ts.net", 2));
    await open.toggle();
    const sent = daemon.held.slice(before).map((entry) => entry.path);
    expect(sent).not.toContain("/v1/plugins/surrogate-proxy");
    for (const entry of daemon.held.slice(before))
      expect(entry.init.method).toBe("GET");
  });

  it("reads the new target after refusing, instead of drawing the old state", async () => {
    const daemon = heldDaemon(desk(1), { notify: false });
    const open = await loadedOn(daemon);
    const before = daemon.held.length;
    daemon.move(desk(2));
    await open.toggle();
    expect(daemon.held.length).toBeGreaterThan(before);
    await daemon.answerRead(before, false);
    expect(open.view().state?.enabled).toBe(false);
    expect(open.view().daemon?.revision).toBe(2);
    expect(open.view().busy).toBe(false);
  });

  it("tells the port which pairing each request was issued for", async () => {
    const daemon = heldDaemon(desk(7));
    const open = await loadedOn(daemon);
    void open.toggle();
    const put = daemon.pending("/v1/plugins/surrogate-proxy")[0];
    expect(put?.init.expect).toEqual(desk(7));
    expect(daemon.held[0]?.init.expect).toEqual(desk(7));
  });
});

const DESK = { ...desk(1), label: "desk" };
const abortableDaemon = () => heldDaemon(DESK, { rejectOnAbort: true });

describe("superseded requests", () => {
  it("aborts a read the pairing outlived, and not the read that replaced it", async () => {
    const daemon = abortableDaemon();
    const open = session(daemon.port);
    open.ensure();
    expect(daemon.held[0]?.init.signal.aborted).toBe(false);
    daemon.move({ ...desk(2), label: "desk" });
    await settle();
    expect(daemon.held[0]?.init.signal.aborted).toBe(true);
    expect(daemon.held[1]?.init.signal.aborted).toBe(false);
    open.dispose();
    expect(daemon.held[1]?.init.signal.aborted).toBe(true);
  });

  it("aborts a switch the pairing outlived", async () => {
    const daemon = abortableDaemon();
    const open = session(daemon.port);
    open.ensure();
    await daemon.answerRead(0, false);
    const toggling = open.toggle();
    await settle();
    const put = daemon.held.find((entry) => entry.init.method === "PUT");
    expect(put?.init.signal.aborted).toBe(false);
    daemon.move({ ...desk(2), label: "desk" });
    await toggling;
    expect(put?.init.signal.aborted).toBe(true);
  });

  it("leaves a pairing call to finish when the pairing it caused moves", async () => {
    const daemon = abortableDaemon();
    const seen: AbortSignal[] = [];
    const port: PluginDaemon = {
      ...daemon.port,
      pair: (_code, signal) =>
        new Promise<void>((resolve) => {
          seen.push(signal);
          daemon.move({ ...desk(2), label: "desk" });
          resolve();
        }),
    };
    const open = session(port);
    await open.pair("code");
    expect(seen.map((signal) => signal.aborted)).toEqual([false]);
  });
});

describe("a plugin session", () => {
  it("sends nothing until asked, and nothing with no daemon paired", async () => {
    const daemon = heldDaemon(null);
    const open = session(daemon.port);
    expect(daemon.paths).toEqual([]);
    open.ensure();
    await settle();
    expect(daemon.paths).toEqual([]);
    expect(open.view().daemon).toBeNull();
  });

  it("reads state and tripwires once per daemon, and again when the pairing moves", async () => {
    const daemon = heldDaemon(DESK);
    const open = session(daemon.port);
    open.ensure();
    open.ensure();
    await daemon.answerRead(0, true);
    expect(daemon.paths).toEqual([
      "GET /v1/plugins",
      "GET /v1/plugins/surrogate-proxy/notices",
    ]);
    expect(open.view().state?.active).toBe(true);
    daemon.move({ label: "lab", host: "lab.tail.ts.net", revision: 1 });
    await daemon.answerRead(2, true);
    expect(daemon.paths).toHaveLength(4);
    daemon.move(null);
    expect(open.view()).toMatchObject({ daemon: null, state: null });
  });

  it("switches through the daemon and draws what it answered", async () => {
    const daemon = heldDaemon(DESK);
    const open = await loadedOn(daemon);
    const switched = open.toggle();
    daemon.held[2]?.answer(json(state(false)));
    await switched;
    expect(daemon.paths.at(-1)).toBe("PUT /v1/plugins/surrogate-proxy");
    expect(open.view().state?.enabled).toBe(false);
    expect(open.view().error).toBeNull();
  });

  it("keeps the standing it had when the switch is refused, and says why", async () => {
    const daemon = heldDaemon(DESK);
    const open = await loadedOn(daemon);
    const switched = open.toggle();
    daemon.held[2]?.answer(json({ error: "operator_unauthorized" }, 401));
    await switched;
    expect(open.view().state?.enabled).toBe(true);
    expect(open.view().error).toBe("unauthorized");
  });

  it("dispose aborts what is in flight, stops listening and sends nothing", async () => {
    const daemon = abortableDaemon();
    const open = session(daemon.port);
    const aborted = vi.fn();
    const seen = vi.fn();
    open.subscribe(seen);
    open.ensure();
    daemon.held[0]?.init.signal.addEventListener("abort", aborted);
    seen.mockClear();
    open.dispose();
    await settle();
    expect(aborted).toHaveBeenCalledOnce();
    expect(daemon.listeners.size).toBe(0);
    expect(seen).not.toHaveBeenCalled();
    expect(daemon.paths).toEqual(["GET /v1/plugins"]);
  });

  it("gives up on a daemon that never answers", async () => {
    vi.useFakeTimers();
    try {
      const open = session(abortableDaemon().port);
      open.ensure();
      await vi.advanceTimersByTimeAsync(10_001);
      expect(open.view().error).toBe("unreachable");
      expect(open.view().busy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
