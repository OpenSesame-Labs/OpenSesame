/**
 * The popup (ADR 0199). It reads the status from the background and draws it;
 * every change is the person's own click. Asking the browser for a permission
 * has to happen here, in the gesture, so the popup makes the request and the
 * background reads the browser's answer back.
 */
import { renderPanel } from "../../lib/popup/panel";
import {
  POPUP_MESSAGE,
  type PopupAction,
  type PopupReply,
  type PopupStatus,
} from "../../lib/popup-api";
import { webOrigin } from "../../lib/sites";

async function ask(action: PopupAction): Promise<PopupReply> {
  return browser.runtime.sendMessage({ type: POPUP_MESSAGE, ...action });
}

async function activeOrigin(): Promise<string | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.url ? webOrigin(tab.url) : null;
}

async function status(origin: string | null): Promise<PopupStatus> {
  const reply = await ask({ action: "status", origin });
  if (!("status" in reply)) throw new Error("The bridge did not answer");
  return reply.status;
}

async function draw(root: HTMLElement, notice: HTMLElement) {
  try {
    const origin = await activeOrigin();
    const current = await status(origin);
    let busy = false;

    async function change(action: PopupAction, pattern?: string) {
      if (busy) return;
      busy = true;
      root.setAttribute("aria-busy", "true");
      notice.textContent = "";
      try {
        if (
          pattern &&
          !(await browser.permissions.request({ origins: [pattern] }))
        ) {
          notice.textContent = "Permission declined. No changes made.";
          return;
        }
        const reply = await ask(action);
        if (!("outcome" in reply)) throw new Error("No outcome");
        if (reply.outcome === "permission_not_granted") {
          notice.textContent = "Allow site access in the browser and retry.";
        } else if (reply.outcome === "invalid_origin") {
          notice.textContent = "Open the OpenSesame app in this tab.";
        }
        await draw(root, notice);
      } catch {
        // Unregistering the relay can succeed even if the browser then
        // refuses to remove a grant. Never leave the old toggle in place.
        notice.textContent =
          "Could not confirm every change. Check site permissions in your browser.";
        await draw(root, notice);
      } finally {
        root.removeAttribute("aria-busy");
        busy = false;
      }
    }

    renderPanel(root, current, {
      toggleSite: () => {
        if (!origin) return;
        if (current.enabled) void change({ action: "disable", origin });
        else void change({ action: "enable", origin }, `${origin}/*`);
      },
      allow: (host) => void change({ action: "granted" }, `https://${host}/*`),
      revoke: (host) => void change({ action: "revoke", host }),
    });
    root.querySelector<HTMLButtonElement>("button")?.focus();
  } catch {
    notice.textContent = "Could not load bridge status.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      notice.textContent = "";
      retry.disabled = true;
      void draw(root, notice);
    });
    root.replaceChildren(retry);
    retry.focus();
  }
}

const root = document.getElementById("panel");
const notice = document.getElementById("notice");
if (root && notice) void draw(root, notice);
