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
  function reset() {
    running?.abort();
    review?.replaceChildren();
    history?.replaceChildren();
  }
  form.oninput = reset;
  form.onsubmit = async (event) => {
    event.preventDefault();
    reset();
    const session = new AbortController();
    running = session;
    const { signal } = session;
    const data = new FormData(form);
    const start = new URL(String(data.get("start"))).href;
    const goal = new URL(String(data.get("goal"))).href;
    const mode = event.submitter?.getAttribute("name");
    let release: string | undefined;
    const button = (label: string, action: () => void) => {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.onclick = action;
      review.append(control);
    };
    try {
      const origin = new URL(start).origin;
      if (
        !publicPage(start, origin) ||
        !publicPage(goal, origin) ||
        start === goal
      ) {
        review.textContent =
          "Enter two different permanent pages on the same HTTPS site, without query strings or fragments.";
        return;
      }
      if (mode === "forget") {
        await kv.remove(await routeKey(start, goal));
        if (!signal.aborted)
          review.textContent = "Forgot routes between these pages.";
        return;
      }
      const pattern = matchPattern(origin);
      const access = { origins: [pattern] };
      const existing = browser.permissions.contains(access);
      if (!(await browser.permissions.request(access)))
        throw Error("permission");
      if (!(await existing)) release = pattern;
      signal.throwIfAborted();
      review.textContent = "Checking public pages…";
      const save = await navigatePublic(
        kv,
        start,
        goal,
        mode === "teach",
        async (page, links) => {
          signal.throwIfAborted();
          review.textContent =
            mode === "teach"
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
              button(`${link.label} — ${link.url}`, () => {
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
        link.href = goal;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open sign-in page";
        review.append(link);
      };
      if (!save) return finish("Saved route checked. ");
      review.textContent =
        "Check the pages above. Remember this route on this device? ";
      button("Confirm and save", () => {
        review.textContent = "Saving…";
        void save().then(
          () => {
            if (!signal.aborted) finish("Route saved. ");
          },
          () => {
            if (!signal.aborted) finish("Could not save. ");
          },
        );
      });
      button("Do not save", () => finish("Route discarded. "));
    } catch {
      if (!signal.aborted)
        review.textContent =
          "Stopped. Continue on the site yourself for verification or an unsupported page. No route was saved.";
    } finally {
      if (release)
        await browser.permissions
          .remove({ origins: [release] })
          .catch(() => false);
    }
  };
}
