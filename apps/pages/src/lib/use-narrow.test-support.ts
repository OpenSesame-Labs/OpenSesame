import { vi } from "vitest";

/**
 * A typed `MediaQueryList` for tests: it answers `matches` for the queries it
 * was given as true and fires `change` to whoever subscribed, so a pointer
 * that changes mid-session can be walked. Built on `EventTarget`, so no
 * member is asserted into place.
 */
export class FakeMediaQueryList extends EventTarget implements MediaQueryList {
  onchange: ((this: MediaQueryList, ev: MediaQueryListEvent) => void) | null =
    null;

  constructor(
    readonly media: string,
    private on: boolean,
  ) {
    super();
  }

  get matches(): boolean {
    return this.on;
  }

  /** Flip the answer and tell every subscriber. */
  set(on: boolean): void {
    this.on = on;
    this.dispatchEvent(new Event("change"));
  }

  addListener(listener: EventListener | null): void {
    if (listener) this.addEventListener("change", listener);
  }

  removeListener(listener: EventListener | null): void {
    if (listener) this.removeEventListener("change", listener);
  }
}

/** `window.matchMedia` for a device where a query holds when `holds` says so. */
export function stubMatchMedia(holds: (query: string) => boolean): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      new FakeMediaQueryList(query, holds(query)),
  );
}

/**
 * A screen by the two questions the shell asks of it: is it narrow
 * (`max-width: 900px`), and is its pointer a finger (`pointer: coarse`).
 */
type TestScreen = { narrow: boolean; coarse: boolean };

export function stubScreen(screen: TestScreen): void {
  stubMatchMedia(
    (query) =>
      (screen.narrow && query.includes("max-width: 900px")) ||
      (screen.coarse && query.includes("pointer: coarse")),
  );
}

/** The default layout, with a mouse or a primary touch pointer. */
export function stubPointer(coarse: boolean) {
  stubScreen({ coarse, narrow: false });
}
