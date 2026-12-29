/**
 * The runner's ports over the browser: the tab a run is driven in, the page
 * functions injected into it, and the per-origin grants that let it.
 *
 * Least privilege, spelled out:
 *
 * - The manifest's standing permissions are unchanged. `scripting` and every
 *   host but this machine's loopback are *optional*: the person's own click on
 *   the options page asks the browser for exactly one origin, and the grant is
 *   given back when the run ends or the arm expires (`loop.ts`).
 * - No content script is declared. Page functions are injected on demand with
 *   `scripting.executeScript` into the top frame of the run's own tab, in the
 *   extension's isolated world, and only while the tab is on the run's origin.
 * - A tab that has left the origin is not driven: the injection is refused
 *   before it is attempted, and the browser would refuse it anyway for want of
 *   a grant.
 */
import { isNumber, isString } from "@opensesame/os-domain";
import { pfHandoff } from "./handoff";
import { matchPattern, withinOrigin } from "./origin";
import {
  pfBoard,
  pfControl,
  pfFill,
  pfLayout,
  pfPresence,
  pfReadDom,
  pfWaitFor,
} from "./page-fns";
import type { Grants, Landed, PagesFactory, StepPages } from "./ports";
import type { RunnerSettings } from "./settings";
import {
  pfAccount,
  pfChangeFinished,
  pfFormReader,
  pfStandard,
} from "./standard-page";
import {
  type Injector,
  type Tab,
  delay,
  injectorFor,
  loaded,
  press,
  stillOf,
} from "./tab";

const LOAD_MS = 30_000;
const SCRIPTING = "scripting" as const;

export function browserGrants(): Grants {
  return {
    async has(origin) {
      return browser.permissions.contains({
        permissions: [SCRIPTING],
        origins: [matchPattern(origin)],
      });
    },
    async revoke(origin) {
      try {
        await browser.permissions.remove({ origins: [matchPattern(origin)] });
        const rest = await browser.permissions.getAll();
        const optional = (rest.origins ?? []).filter(
          (pattern) => !/^https?:\/\/(127\.0\.0\.1|localhost)\//.test(pattern),
        );
        if (optional.length === 0) {
          await browser.permissions.remove({ permissions: [SCRIPTING] });
        }
      } catch {
        // A manifest-declared host (this machine's loopback) is not removable.
      }
    },
    async privateAllowed() {
      return (
        !!browser.windows?.create &&
        browser.extension.isAllowedIncognitoAccess()
      );
    },
  };
}

async function settled(tabId: number, origin: string) {
  const until = Date.now() + LOAD_MS;
  while (Date.now() < until) {
    const tab = await browser.tabs.get(tabId);
    if (tab.status === "complete" && tab.url && withinOrigin(tab.url, origin))
      return true;
    await delay(50);
  }
  return false;
}

// Start the login navigation with the private window. Updating an
// unloaded about:blank tab can leave Chrome waiting indefinitely.
async function privateWindow(url: string, origin: string): Promise<Tab | null> {
  const window = await browser.windows.create({
    incognito: true,
    url,
    focused: false,
  });
  if (window?.id === undefined) return null;
  const windowId = window.id;
  const tabId = window.tabs?.[0]?.id;
  let ready = false;
  try {
    ready = tabId !== undefined && (await settled(tabId, origin));
    return ready && tabId !== undefined
      ? { tabId, dispose: () => browser.windows.remove(windowId) }
      : null;
  } finally {
    if (!ready) await browser.windows.remove(windowId).catch(() => undefined);
  }
}

async function waitForChange(
  tabId: number,
  origin: string,
  inject: Injector["inject"],
  from: number | null,
): Promise<"ok" | "stop"> {
  const until = Date.now() + 8000;
  while (Date.now() < until) {
    // Never repeat a credential write or click. Only repeat the
    // observation when the old document is replaced during injection.
    const current = await browser.tabs.get(tabId);
    if (
      !current.url ||
      current.url === "about:blank" ||
      current.status === "loading"
    ) {
      await delay(70);
      continue;
    }
    if (!withinOrigin(current.url, origin)) return "stop";
    if (await inject(pfChangeFinished, [origin, from], 0).catch(() => false))
      return "ok";
    await delay(70);
  }
  return "stop";
}

function pagesForTab(tab: Tab, origin: string): StepPages {
  const { tabId } = tab;
  const injector = injectorFor(tabId, origin);
  const { inject, onOrigin } = injector;
  return {
    captureSupported: false,
    async standard(url, task, action) {
      await inject(pfFormReader, [], 0);
      if (action?.type !== "click" || task !== "change") {
        const result = action
          ? await inject(pfStandard, [url, task, action], 0)
          : await inject(pfStandard, [url, task], 0);
        return result && !isString(result) && !Array.isArray(result)
          ? "stop"
          : result;
      }
      // A document can disappear before Firefox delivers the isolated-world
      // click result. Capture its identity first, then dispatch exactly once.
      const before = await inject(
        (expected: string) =>
          document.URL === expected && window === top
            ? performance.timeOrigin
            : null,
        [url],
        0,
      );
      if (!isNumber(before)) return "stop";
      const result = await inject(pfStandard, [url, task, action], 0).catch(
        () => undefined,
      );
      if (result != null && (isString(result) || Array.isArray(result)))
        return "stop";
      // No receipt requires a *new* document. Never interpret an explicit
      // refusal as a lost receipt, or a missing receipt as an AJAX success.
      const from = result == null ? before : result.navigationFrom;
      return waitForChange(tabId, origin, inject, from);
    },
    handoff: () => inject(pfHandoff, [origin], 0),
    async focusForUser() {
      const current = await browser.tabs.get(tabId);
      if (!current.incognito || !(await onOrigin())) return;
      await browser.windows.update(current.windowId, { focused: true });
    },
    account: (url, username) => inject(pfAccount, [url, username], 0),
    async navigate(url) {
      const done = await loaded(tabId, LOAD_MS, async () => {
        await browser.tabs.update(tabId, { url });
      });
      if (!(await onOrigin())) return "navigation";
      return done ? "ok" : "timeout";
    },
    async waitFor(
      selector,
      timeoutMs = 15_000,
      enabled = false,
    ): Promise<Landed> {
      if (enabled)
        return inject(pfWaitFor, [selector, timeoutMs, origin, true], 0);
      return inject(pfWaitFor, [selector, timeoutMs, origin], 2);
    },
    fill: (selector, value, expected) =>
      inject(
        pfFill,
        expected
          ? [selector, value, origin, expected]
          : [selector, value, origin],
        expected ? 0 : 2,
      ),
    presence: (selector, expected) =>
      inject(pfPresence, [selector, expected, origin], 2),
    board: (selector) => inject(pfBoard, [selector, origin], 0),
    control: (selector, login) =>
      login
        ? inject(pfControl, [selector, origin, login], 0)
        : inject(pfControl, [selector, origin], 0),
    submit: (selector, expected) =>
      press(tabId, injector, selector, origin, expected),
    readDom: (strip) => inject(pfReadDom, [strip, origin], 1),
    layout: () => inject(pfLayout, [origin], 1),
    capture: (maskSelectors) => stillOf(tabId, injector, maskSelectors),
    async fresh(url) {
      if (!withinOrigin(url, origin)) return null;
      if (
        !browser.windows?.create ||
        !(await browser.extension.isAllowedIncognitoAccess())
      )
        return null;
      // Chromium shares the cookie jar across private windows.
      if ((await browser.windows.getAll()).some((w) => w.incognito))
        return null;
      const opened = await privateWindow(url, origin);
      return opened && pagesForTab(opened, origin);
    },
    close: () => tab.dispose(),
  };
}

/**
 * The factory the loop opens a run's page with: the run's own tab, found again
 * after a worker restart, or a new background one on the run's origin.
 */
export function browserPages(settings: RunnerSettings): PagesFactory {
  return async (run) => {
    const held = (await settings.active()).get(run.id);
    let tabId: number | null = null;
    if (held?.tabId != null) {
      tabId = await browser.tabs
        .get(held.tabId)
        .then((tab) => tab.id ?? null)
        .catch(() => null);
    }
    if (tabId === null) {
      const created = await browser.tabs.create({
        url: "about:blank",
        active: false,
      });
      tabId = created.id ?? null;
      if (tabId === null) return null;
      await settings.markActive(run.id, { origin: run.origin, tabId });
    }
    const id = tabId;
    return pagesForTab(
      { tabId: id, dispose: () => browser.tabs.remove(id) },
      run.origin,
    );
  };
}

/** Close a run's tab once the run is over. A tab already gone is already closed. */
export async function closeRunTab(tabId: number | null): Promise<void> {
  if (tabId !== null) await browser.tabs.remove(tabId).catch(() => undefined);
}
