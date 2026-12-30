import { isString } from "@opensesame/os-domain";
import { type Action, actionKey } from "../../runner/action-key";
import { sha256Hex } from "../../runner/bytes";
import { liveMenu } from "../../runner/live-menu";
import { matchPattern } from "../../runner/origin";
import { localChoice, publicPage } from "../../runner/public-navigation";
import { RunnerSettings } from "../../runner/settings";
import type { SealedKv } from "../../runner/store";
import { type Injector, delay, injectorFor } from "../../runner/tab";
import { grantCleanup } from "../../runner/temporary-grant";

type Ui = {
  signal: AbortSignal;
  say: (message: string) => void;
  choose: (
    message: string,
    choices: Action[] | { pages: string[] },
  ) => Promise<number>;
};

export function bindLive(kv: SealedKv) {
  const form = document.querySelector<HTMLFormElement>("#live");
  const review = document.querySelector<HTMLElement>("#live-review");
  if (!form || !review) return;
  let active: AbortController | undefined;
  form.oninput = () => active?.abort();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (active) return;
    const session = new AbortController();
    active = session;
    const timer = setTimeout(() => session.abort(), 180000);
    const cancel = document.createElement("button");
    cancel.type = "button";
    actionKey(cancel, "End guide");
    cancel.onclick = () => session.abort();
    form.append(cancel);
    const startButton = form.querySelector("button[type=submit]");
    startButton?.setAttribute("disabled", "");
    const ui = reviewUi(review, session.signal);
    let release: (() => Promise<void>) | undefined;
    try {
      const start = new URL(String(new FormData(form).get("address")));
      if (!publicPage(start.href, start.origin))
        return ui.say(
          "Use a permanent HTTPS address without a query or fragment.",
        );
      if (event.submitter?.getAttribute("name") === "forget") {
        await kv.remove(`guide.${await sha256Hex(start.href)}`);
        return ui.say("Forgot guide steps for this address.");
      }
      // Nothing may be awaited before this: the request needs the click.
      release = await requestAccess(kv, start.origin);
      if (!release) return ui.say("Site access declined.");
      ui.signal.throwIfAborted();
      await guide(kv, start, ui);
    } catch {
      ui.say(
        "Guide ended. Continue manually if needed. No new route was saved.",
      );
    } finally {
      clearTimeout(timer);
      cancel.remove();
      await release?.().catch(() =>
        ui.say("Check this site’s permissions in your browser."),
      );
      active = undefined;
      startButton?.removeAttribute("disabled");
    }
  };
}

export function reviewUi(review: HTMLElement, signal: AbortSignal): Ui {
  const say = (message: string) => {
    review.textContent = message;
  };
  const choose = (message: string, choices: Action[] | { pages: string[] }) =>
    new Promise<number>((resolve, reject) => {
      signal.throwIfAborted();
      say(message);
      const stop = () => reject(Error("cancelled"));
      signal.addEventListener("abort", stop, { once: true });
      const labels = Array.isArray(choices)
        ? choices
        : choices.pages.map((page) => ({ page }));
      labels.forEach((label, i) => {
        const button = document.createElement("button");
        if (isString(label)) {
          actionKey(button, label);
          review.append(label, " ");
        } else {
          button.className = "choice";
          button.textContent = label.page;
        }
        button.type = "button";
        button.onclick = () => {
          signal.removeEventListener("abort", stop);
          say("Checking…");
          resolve(i);
        };
        review.append(button);
      });
    });
  return { signal, say, choose };
}

/** The way to give the access back, or nothing when the person declines. */
async function requestAccess(kv: SealedKv, origin: string) {
  const [cleanup, allowed] = await Promise.all([
    grantCleanup(origin, new RunnerSettings(kv)),
    browser.permissions.request({
      origins: [matchPattern(origin)],
      permissions: ["scripting"],
    }),
  ]);
  return allowed ? cleanup : undefined;
}

/** The menu once two reads in a row agree, with the address it was read at. */
async function settledMenu(
  page: Injector,
  tabId: number,
  origin: string,
  signal: AbortSignal,
) {
  let previous = "";
  for (let i = 0; i < 40; i++) {
    await delay(100);
    signal.throwIfAborted();
    const tab = await browser.tabs.get(tabId);
    if (tab.status === "loading") continue;
    const next = await page.inject(liveMenu, [origin], 0);
    if (next === "stop" || next === "form" || next === "request") return next;
    const current = JSON.stringify([tab.url, next]);
    if (Array.isArray(next) && tab.url && current === previous)
      return { labels: next, pageUrl: tab.url };
    previous = current;
  }
  return "stop" as const;
}

function suggestion(labels: string[], remembered: string | undefined) {
  const index = remembered
    ? Number(remembered.slice(65))
    : localChoice(labels.map((label) => ({ label, url: "" })));
  return index !== undefined && labels[index]
    ? `${remembered ? "Saved" : "Local model"} suggests ${labels[index]}. Select a step to highlight it. `
    : "Choose the next step to highlight. ";
}

async function finishAtForm(ui: Ui, path: string[], save: () => Promise<void>) {
  const remember =
    path.length > 0 &&
    (await ui.choose("Password form reached. Was this the right route?", [
      "Remember these steps",
      "Discard",
    ])) === 0;
  if (!remember)
    return ui.say("Complete the form yourself. Nothing was saved.");
  ui.signal.throwIfAborted();
  await save();
  ui.say("Route saved. Complete the form yourself.");
}

/** Offer the site's own request form to the recovery section, if it matches. */
async function useRequestPage(
  { signal, say, choose }: Ui,
  page: Injector,
  tabId: number,
  origin: string,
  save: () => Promise<void>,
) {
  const { url } = await browser.tabs.get(tabId);
  const selected = document.querySelector<HTMLSelectElement>("#drive-origin");
  const field = document.querySelector<HTMLInputElement>("#forgot-url");
  const section = document.querySelector<HTMLDetailsElement>("#email-recovery");
  if (
    !url ||
    !publicPage(url, origin) ||
    selected?.value !== origin ||
    !field ||
    !section
  ) {
    say(
      "Use the request form on the site. No matching saved login is selected.",
    );
    await browser.tabs.update(tabId, { active: true });
    return;
  }
  const answer = await choose(
    `Found the request form at ${url}. Check the address before using it. `,
    ["Use page and remember steps", "Use page once", "Discard"],
  );
  if (answer === 2) return say("No route saved.");
  if (
    selected.value !== origin ||
    (await browser.tabs.get(tabId)).url !== url ||
    (await page.inject(liveMenu, [origin], 0)) !== "request"
  )
    throw Error("stale");
  signal.throwIfAborted();
  if (answer === 0) await save();
  signal.throwIfAborted();
  if (selected.value !== origin) throw Error("changed");
  field.value = url;
  section.open = true;
  field.focus();
  say("Review the request page below. Choose Request reset email when ready.");
}

async function guide(kv: SealedKv, start: URL, ui: Ui) {
  const { signal, say, choose } = ui;
  const { origin } = start;
  const key = `guide.${await sha256Hex(start.href)}`;
  const known = await kv.getJson(key);
  const saved = Array.isArray(known)
    ? known.flatMap((row) => (isString(row) ? [row] : []))
    : [];
  const path: string[] = [];
  const { id } = await browser.tabs.create({ active: false, url: start.href });
  if (id === undefined) throw Error("tab");
  const page = injectorFor(id, origin);
  const show = () => browser.tabs.update(id, { active: true });
  const save = async () => {
    if (path.length)
      await kv.setJson(key, [...new Set([...path, ...saved])].slice(0, 64));
  };
  let last = "";
  for (let count = 0; count <= 8; count++) {
    say("Waiting for the site menu…");
    const menu = await settledMenu(page, id, origin, signal);
    signal.throwIfAborted();
    if (menu === "request") return useRequestPage(ui, page, id, origin, save);
    if (menu === "stop" || menu === "form") {
      if (menu === "form") await finishAtForm(ui, path, save);
      else
        say("Guide paused. Continue on the site yourself. Nothing was saved.");
      await show();
      return;
    }
    const { labels, pageUrl } = menu;
    const progress = JSON.stringify([pageUrl, labels]);
    if (count === 8 || last === progress) throw Error("no progress");
    last = progress;
    const fingerprint = await sha256Hex(JSON.stringify([path, progress]));
    const remembered = saved.find((v) => v.startsWith(`${fingerprint}:`));
    const index = await choose(suggestion(labels, remembered), {
      pages: labels,
    });
    const check = await page.inject(
      liveMenu,
      [origin, { labels, index, pageUrl }],
      0,
    );
    if (!Array.isArray(check)) throw Error("stale");
    path.push(`${fingerprint}:${index}`);
    await show();
    await choose(
      "Use the highlighted control on the site. Return here after the page changes. ",
      ["Check next page"],
    );
  }
}
