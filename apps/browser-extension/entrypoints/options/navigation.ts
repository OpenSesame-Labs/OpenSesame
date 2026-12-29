import { isString } from "@opensesame/os-domain";
import { type Action, actionKey } from "../../runner/action-key";
import { matchPattern } from "../../runner/origin";
import {
  navigatePublic,
  publicPage,
  routeKey,
} from "../../runner/public-navigation";
import type { SealedKv } from "../../runner/store";

export function bindNavigation(kv: SealedKv) {
  const form = document.querySelector<HTMLFormElement>("#navigation");
  const review = document.querySelector<HTMLElement>("#route-review");
  const history = document.querySelector<HTMLElement>("#route-history");
  if (!form || !review || !history) return;
  let running: AbortController | undefined;
  let pending: Promise<void> | undefined;
  const state: SaveState = {};
  function reset() {
    running?.abort();
    review?.replaceChildren();
    history?.replaceChildren();
  }
  const checkAccess = bindSiteAccess(form, review, reset);
  form.onsubmit = async (event) => {
    event.preventDefault();
    reset();
    running = new AbortController();
    const { signal } = running;
    const data = new FormData(form);

    const mode = event.submitter?.getAttribute("name");
    let release: string | undefined;
    const previous = pending;
    let done: (() => void) | undefined;
    pending = new Promise<void>((resolve) => {
      done = resolve;
    });
    const current = pending;
    try {
      if (previous) await previous;
      if (state.saving) await state.saving;
      signal.throwIfAborted();
      const pages = validatedPages(data, review);
      if (!pages) return;
      const { start, goal, origin } = pages;
      if (mode === "forget") {
        await forgetRoute(kv, start, goal, signal, review);
        return;
      }
      const grant = await checkAccess(origin);
      if (grant === false) return;
      release = grant;
      signal.throwIfAborted();
      review.textContent = "Checking public pages…";
      await showRoute(kv, start, goal, mode === "teach", signal, {
        review,
        history,
        reset,
        state,
      });
    } catch {
      if (!signal.aborted)
        review.textContent =
          "Stopped. Continue on the site yourself for verification or an unsupported page. No route was saved.";
    } finally {
      if (release)
        await browser.permissions
          .remove({ origins: [release] })
          .catch(() => false);
      if (pending === current) pending = undefined;
      done?.();
    }
  };
}

async function forgetRoute(
  kv: SealedKv,
  start: string,
  goal: string,
  signal: AbortSignal,
  review: HTMLElement,
) {
  await kv.remove(await routeKey(start, goal));
  if (!signal.aborted)
    review.textContent = "Forgot routes between these pages.";
}

type SaveState = { saving?: Promise<void> };
type RouteUI = {
  review: HTMLElement;
  history: HTMLElement;
  reset: () => void;
  state: SaveState;
};

async function showRoute(
  kv: SealedKv,
  start: string,
  goal: string,
  teach: boolean,
  signal: AbortSignal,
  ui: RouteUI,
) {
  const { review, history, reset, state } = ui;
  const button = (label: Action | { page: string }, action: () => void) => {
    const control = document.createElement("button");
    control.type = "button";
    if (isString(label)) actionKey(control, label);
    else {
      control.className = "choice";
      control.textContent = label.page;
    }
    control.onclick = action;
    review.append(control);
  };

  const { save, destination } = await navigatePublic(
    kv,
    start,
    goal,
    teach,
    async (page, links) => {
      signal.throwIfAborted();
      review.textContent = teach
        ? "Choose the next public page."
        : "The local model needs your help. Choose the next public page.";
      const line = document.createElement("p");
      line.textContent = page;
      review.append(line);
      return new Promise<number>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(Error("cancel")), {
          once: true,
        });
        links.forEach((link, i) => {
          button({ page: `${link.label} — ${link.url}` }, () => {
            review.textContent = "Checking your choice…";
            resolve(i);
          });
        });
        button("Cancel", reset);
      });
    },
    signal,
    (source, url) => {
      signal.throwIfAborted();
      const row = document.createElement("li");
      row.textContent = `${source} → ${url}`;
      history.append(row);
    },
  );
  const finish = (text: string) => {
    review.textContent = text;
    const link = document.createElement("a");
    link.href = destination;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = ` Open sign-in page at ${destination}`;
    review.append(link);
  };
  if (!save) return finish("Saved route checked. ");
  review.textContent = `Found a sign-in form at ${destination}. Check the pages above. Remember this route on this device? `;
  button("Confirm and save", () => {
    review.textContent = "Saving…";
    if (signal.aborted) return;
    state.saving = save()
      .then(
        () => {
          if (!signal.aborted) finish("Route saved. ");
        },
        () => {
          if (!signal.aborted) finish("Could not save. ");
        },
      )
      .finally(() => {
        state.saving = undefined;
      });
  });
  button("Do not save", () => finish("Route discarded. "));
}

function validatedPages(data: FormData, review: HTMLElement) {
  const start = new URL(String(data.get("start"))).href;
  const goal = data.get("goal") ? new URL(String(data.get("goal"))).href : "";
  const origin = new URL(start).origin;
  if (
    !publicPage(start, origin) ||
    (goal && !publicPage(goal, origin)) ||
    start === goal
  ) {
    review.textContent =
      "Enter a permanent HTTPS address. An optional destination must be a different page on the same site. Leave out queries and fragments.";
    return null;
  }
  return { start, goal, origin };
}

function bindSiteAccess(
  form: HTMLFormElement,
  review: HTMLElement,
  reset: () => void,
) {
  // Firefox requires a fresh user gesture for a new grant. Check early
  // and revalidate the hint on submit. A hint never confers authority.
  let granted = "";
  let revision = 0;
  form.oninput = () => {
    reset();
    granted = "";
    const current = ++revision;
    const text = String(new FormData(form).get("start"));
    if (!URL.canParse?.(text)) return;
    const page = new URL(text);
    if (!publicPage(page.href, page.origin)) return;
    const pattern = matchPattern(page.origin);
    void browser.permissions.contains({ origins: [pattern] }).then(
      (ok) => {
        if (ok && current === revision) granted = pattern;
      },
      () => {},
    );
  };
  return async (origin: string): Promise<string | false | undefined> => {
    const pattern = matchPattern(origin);
    const access = { origins: [pattern] };
    const existing = browser.permissions.contains(access);
    if (granted === pattern) {
      if (!(await existing)) {
        granted = "";
        review.textContent =
          "Site access changed. Choose Check route again to request permission.";
        return false;
      }
    } else {
      if (!(await browser.permissions.request(access))) {
        review.textContent = "Site access declined. No route was checked.";
        return false;
      }
      if (!(await existing)) return pattern;
    }
    return undefined;
  };
}
