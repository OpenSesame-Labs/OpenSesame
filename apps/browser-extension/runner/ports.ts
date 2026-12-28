import type { FormAction, FormTask, Observation } from "./standard-page";
/**
 * What the runner needs from the browser, as ports.
 *
 * The step logic never names `chrome.*`: it drives a `StepPages` and asks a
 * `Grants`, so the same logic runs under the real browser (`browser.ts`) and
 * under a jsdom page in the pact tests.
 */

/** A verdict from one page function; `invalid` is a selector that does not parse. */
export type Landed = "ok" | "timeout" | "invalid";

/** The page a run is driven in. Every operation is confined to the run's origin. */
export interface StepPages {
  /** Whether this adapter can prove that a screenshot contains the masked page. */
  readonly captureSupported: boolean;
  standard?(
    url: string,
    task: FormTask,
    action?: FormAction,
  ): Promise<Observation>;
  handoff?(): Promise<"verification" | "authenticator" | "provider" | null>;
  focusForUser?(): Promise<void>;
  account?(url: string, username: string): Promise<boolean>;
  /** Load `url` in the run's tab. `navigation` when it ended anywhere but the run's origin. */
  navigate(url: string): Promise<"ok" | "navigation" | "timeout">;
  waitFor(
    selector: string,
    timeoutMs?: number,
    enabled?: boolean,
  ): Promise<Landed>;
  fill(
    selector: string,
    value: string,
    expected?: { kind: string; label: string; autocomplete?: string },
  ): Promise<"ok" | "no_such_field" | "invalid" | "off_origin">;
  presence(
    selector: string,
    expected: string,
  ): Promise<"present" | "absent" | "mismatch" | "invalid">;
  board?(selector: string): Promise<{
    fields: {
      kind: string;
      label: string;
      filled: boolean;
      autocomplete?: string;
    }[];
    approved: number;
  } | null>;
  control?(
    selector: string,
    login?: string[],
  ): Promise<{ kind: string; label: string; loginSubmit?: boolean } | null>;
  submit(
    selector: string,
    expected?: string,
  ): Promise<"ok" | "no_such_element" | "invalid">;
  /** Markup with values stripped. */
  readDom(strip: string[]): Promise<string>;
  /** The page's layout signature (see `pfLayout`). */
  layout(): Promise<string>;
  /**
   * A still with the selectors covered, null on a capture failure, or
   * "unsupported" when the adapter cannot bind pixels to a masked document.
   * `before` and `after` are layout signatures around the captured frame.
   */
  capture(maskSelectors: string[]): Promise<Capture | null | "unsupported">;
  /** A clean, private browsing context for `verify_login`; null when there is none. */
  fresh(url: string): Promise<StepPages | null>;
  close(): Promise<void>;
}

export interface Capture {
  image: Uint8Array;
  /** How many of the requested selectors were covered. */
  covered: number;
  before: string;
  after: string;
}

/** The browser's per-origin grants. */
export interface Grants {
  /** Whether the browser still lets the runner act on `origin`. */
  has(origin: string): Promise<boolean>;
  /** Give the grant back. */
  revoke(origin: string): Promise<void>;
  /** Whether the person let this extension open a private window (for `verify_login`). */
  privateAllowed(): Promise<boolean>;
}

/** A run, as far as the runner needs to know it. */
export interface RunRef {
  id: string;
  origin: string;
}

export type PagesFactory = (run: RunRef) => Promise<StepPages | null>;
