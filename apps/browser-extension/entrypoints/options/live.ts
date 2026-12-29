import { isString } from "@opensesame/os-domain";
import { sha256Hex } from "../../runner/bytes";
import { liveMenu } from "../../runner/live-menu";
import { matchPattern } from "../../runner/origin";
import { localChoice, publicPage } from "../../runner/public-navigation";
import { RunnerSettings } from "../../runner/settings";
import type { SealedKv } from "../../runner/store";
import { delay, injectorFor } from "../../runner/tab";
import { grantCleanup } from "../../runner/temporary-grant";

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
    const signal = session.signal;
    active = session;
    const timer = setTimeout(() => session.abort(), 180000);
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "End guide";
    cancel.onclick = () => session.abort();
    form.append(cancel);
    const startButton = form.querySelector("button[type=submit]");
    startButton?.setAttribute("disabled", "");
    const say = (message: string) => {
      review.textContent = message;
    };
    const choose = (message: string, choices: string[]) =>
      new Promise<number>((resolve, reject) => {
        signal.throwIfAborted();
        say(message);
        const stop = () => reject(Error("cancelled"));
        signal.addEventListener("abort", stop, { once: true });
        choices.forEach((label, i) => {
          const button = document.createElement("button");
          button.textContent = label;
          button.type = "button";
          button.onclick = () => {
            signal.removeEventListener("abort", stop);
            say("Checking…");
            resolve(i);
          };
          review.append(button);
        });
      });
    let release: (() => Promise<void>) | undefined;
    try {
      const start = new URL(String(new FormData(form).get("address")));
      const origin = start.origin;
      if (!publicPage(start.href, origin))
        return say(
          "Use a permanent HTTPS address without a query or fragment.",
        );
      const pattern = matchPattern(origin);
      const site = { origins: [pattern] };
      const code = { permissions: ["scripting" as const] };
      const [cleanup, allowed] = await Promise.all([
        grantCleanup(origin, new RunnerSettings(kv)),
        browser.permissions.request({ ...site, ...code }),
      ]);
      if (!allowed) return say("Site access declined.");
      release = cleanup;
      signal.throwIfAborted();
      const key = `guide.${await sha256Hex(start.href)}`;
      const known = await kv.getJson(key);
      const saved = Array.isArray(known)
        ? known.filter((v) => isString(v))
        : [];
      const path: string[] = [];
      const { id } = await browser.tabs.create({
        active: false,
        url: start.href,
      });
      if (id === undefined) throw Error("tab");
      const page = injectorFor(id, origin);
      const show = () => browser.tabs.update(id, { active: true });
      let pageUrl = "";
      const inspect = async () => {
        let previous = "";
        for (let i = 0; i < 40; i++) {
          await delay(100);
          signal.throwIfAborted();
          const tab = await browser.tabs.get(id);
          if (tab.status === "loading") continue;
          const next = await page.inject(liveMenu, [origin], 0);
          if (next === "stop" || next === "form" || next === "request")
            return next;
          const current = JSON.stringify([tab.url, next]);
          if (Array.isArray(next) && tab.url && current === previous) {
            pageUrl = tab.url;
            return next;
          }
          previous = current;
        }
        return "stop" as const;
      };
      let last = "";
      for (let count = 0; count <= 8; count++) {
        say("Waiting for the site menu…");
        const labels = await inspect();
        signal.throwIfAborted();
        if (labels === "stop") {
          say(
            "Guide paused. Continue on the site yourself. Nothing was saved.",
          );
          await show();
          return;
        }
        if (labels === "request") {
          const url = (await browser.tabs.get(id)).url;
          const selected =
            document.querySelector<HTMLSelectElement>("#drive-origin");
          const field = document.querySelector<HTMLInputElement>("#forgot-url");
          const section =
            document.querySelector<HTMLDetailsElement>("#email-recovery");
          if (
            !url ||
            !publicPage(url, origin) ||
            !selected ||
            selected.value !== origin ||
            !field ||
            !section
          ) {
            say(
              "Use the request form on the site. No matching saved login is selected.",
            );
            await show();
            return;
          }
          const answer = await choose(
            `Found the request form at ${url}. Check the address before using it. `,
            ["Use page and remember steps", "Use page once", "Discard"],
          );
          if (answer === 2) return say("No route saved.");
          if (
            selected.value !== origin ||
            (await browser.tabs.get(id)).url !== url ||
            (await page.inject(liveMenu, [origin], 0)) !== "request"
          )
            throw Error("stale");
          signal.throwIfAborted();
          if (answer === 0 && path.length)
            await kv.setJson(
              key,
              [...new Set([...path, ...saved])].slice(0, 64),
            );
          signal.throwIfAborted();
          if (selected.value !== origin) throw Error("changed");
          field.value = url;
          section.open = true;
          field.focus();
          say(
            "Review the request page below. Choose Request reset email when ready.",
          );
          return;
        }
        if (labels === "form") {
          if (
            path.length &&
            (await choose("Password form reached. Was this the right route?", [
              "Remember these steps",
              "Discard",
            ])) === 0
          ) {
            signal.throwIfAborted();
            await kv.setJson(
              key,
              [...new Set([...path, ...saved])].slice(0, 64),
            );
            say("Route saved. Complete the form yourself.");
          } else say("Complete the form yourself. Nothing was saved.");
          await show();
          return;
        }
        const progress = JSON.stringify([pageUrl, labels]);
        if (count === 8 || last === progress) throw Error("no progress");
        last = progress;
        const fingerprint = await sha256Hex(JSON.stringify([path, progress]));
        const remembered = saved.find(
          (v) => isString(v) && v.startsWith(`${fingerprint}:`),
        );
        const index = isString(remembered)
          ? Number(remembered.slice(65))
          : localChoice(labels.map((label) => ({ label, url: "" })));
        const prompt =
          index !== undefined && labels[index]
            ? `${remembered ? "Saved" : "Local model"} suggests ${labels[index]}. Select a step to highlight it. `
            : "Choose the next step to highlight. ";
        const selected = await choose(prompt, labels);
        const check = await page.inject(
          liveMenu,
          [origin, { labels, index: selected, pageUrl }],
          0,
        );
        if (!Array.isArray(check)) throw Error("stale");
        path.push(`${fingerprint}:${selected}`);
        await show();
        await choose(
          "Use the highlighted control on the site. Return here after the page changes. ",
          ["Check next page"],
        );
      }
    } catch {
      say("Guide ended. Continue manually if needed. No new route was saved.");
    } finally {
      clearTimeout(timer);
      cancel.remove();
      await release?.().catch(() =>
        say("Check this site’s permissions in your browser."),
      );
      active = undefined;
      startButton?.removeAttribute("disabled");
    }
  };
}
