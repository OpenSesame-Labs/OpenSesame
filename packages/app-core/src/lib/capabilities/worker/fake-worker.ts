import type {
  CompositionSnapshotForWorker,
  CompositionStoreForWorker,
} from "./types.js";

/** A worker the fake registration holds (`test-harness.ts`); `set` is the browser moving it on. */
export class FakeWorker {
  private readonly listeners = new Set<() => void>();
  constructor(
    readonly scriptURL: string,
    public state: ServiceWorkerState = "installing",
  ) {}
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener);
  }
  set(state: ServiceWorkerState): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}

/** What a replacement script does once registered. */
export type InstallOutcome = "activate" | "redundant" | "hang";

/** What the seams did, for a test to assert on. */
export type HarnessEnv = {
  reloads: number;
  timers: { run: () => void; ms: number; live: boolean }[];
  /** Run every timer of at most `upToMs` still waiting, as if its time had come. */
  elapse: (upToMs?: number) => void;
};

export const env: HarnessEnv = {
  reloads: 0,
  timers: [],
  elapse(upToMs = Number.POSITIVE_INFINITY) {
    for (const timer of [...env.timers]) {
      if (!timer.live || timer.ms > upToMs) continue;
      timer.live = false;
      timer.run();
    }
  },
};

export class FakeStore implements CompositionStoreForWorker {
  private snapshot: CompositionSnapshotForWorker;
  private readonly listeners = new Set<() => void>();

  constructor(snapshot: CompositionSnapshotForWorker) {
    this.snapshot = snapshot;
  }

  getSnapshot(): CompositionSnapshotForWorker {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  set(snapshot: CompositionSnapshotForWorker): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  /** Every `setOfflineSaved` report, in order. */
  readonly savedReports: (readonly string[])[] = [];

  setOfflineSaved(moduleIds: readonly string[]): void {
    this.savedReports.push(moduleIds);
  }
}
