import { normalizeLoopbackBaseUrl } from "@opensesame/api-client";
import { openFromRest, sealForRest } from "@opensesame/browser-at-rest";
import {
  type BoundaryValue,
  ENDPOINTS,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import { mountKeys } from "../../runner/action-key";

type HealthResponse = {
  health?: { ok?: boolean };
  daemon?: { available?: boolean };
  cursor?: { deviceId?: string; epoch?: number };
  hostBase?: string;
  error?: string;
};

mountKeys(document);

const DEFAULT_HOST = ENDPOINTS.host.default;
/** Where `hostApiBase` rests, sealed (ADR 0149). */
const STORE = "chrome.storage.local";

async function loadHostInput() {
  const input: HTMLInputElement | null = overlapCast(
    document.getElementById("host"),
  );
  if (!input) return;
  try {
    const stored = await browser.storage.local.get("hostApiBase");
    // SAFETY: extension storage values are JSON boundary values.
    const raw = stored.hostApiBase as BoundaryValue;
    // Sealed at rest (ADR 0149); a value from an older build reads as it is.
    const value = isString(raw)
      ? await openFromRest(STORE, "hostApiBase", raw)
      : null;
    input.value = value?.trim() ? value : DEFAULT_HOST;
  } catch {
    input.value = DEFAULT_HOST;
  } finally {
    input.disabled = false;
    const save = document.querySelector<HTMLButtonElement>("#save");
    if (save) save.disabled = false;
  }
}

async function saveHost() {
  const input = document.querySelector<HTMLInputElement>("#host");
  const save = document.querySelector<HTMLButtonElement>("#save");
  const hint = document.getElementById("save-hint");
  if (!input || !save || !hint || save.disabled) return;
  const raw = input.value.trim() || DEFAULT_HOST;
  const value = normalizeLoopbackBaseUrl(raw);
  if (!value) {
    input.setAttribute("aria-invalid", "true");
    hint.textContent = `Enter an address on this computer, such as ${DEFAULT_HOST}.`;
    input.focus();
    return;
  }
  input.removeAttribute("aria-invalid");
  input.readOnly = true;
  save.disabled = true;
  hint.textContent = "Saving…";
  try {
    const sealed = await sealForRest(STORE, "hostApiBase", value);
    if (sealed === null) {
      hint.textContent = "This browser can’t save the address.";
      return;
    }
    await browser.storage.local.set({ hostApiBase: sealed });
    input.value = value;
    hint.textContent = "Address saved.";
    void loadStatus();
  } catch {
    hint.textContent = "Couldn’t save the address. Try again.";
  } finally {
    input.readOnly = false;
    save.disabled = false;
  }
}

function setStatusItems(list: HTMLElement, items: string[]) {
  list.replaceChildren(
    ...items.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
}

let latestCheck = 0;
async function loadStatus() {
  const check = ++latestCheck;
  const list = document.getElementById("status");
  const hint = document.getElementById("hint");
  if (!list) return;
  setStatusItems(list, ["Checking…"]);
  if (hint) {
    hint.hidden = true;
    hint.textContent = "";
  }
  try {
    const res: HealthResponse = overlapCast(
      await browser.runtime.sendMessage({
        type: "opensesame.health",
      }),
    );
    if (check !== latestCheck) return;
    if (res?.error) {
      throw new Error(res.error);
    }
    const host = res.health?.ok ? "up" : "down";
    const daemon = res.daemon?.available
      ? "available"
      : "unavailable (optional)";
    const cursor = res.cursor ? "saved on this device" : "no saved progress";
    const base = res.hostBase ?? DEFAULT_HOST;
    setStatusItems(list, [
      `Local server: ${host === "up" ? "connected" : "offline"}`,
      `OpenSesame app: ${daemon}`,
      `Sync: ${cursor}`,
    ]);
    if (host === "down" && hint) {
      hint.hidden = false;
      hint.textContent = `Start the local server at ${base} and try again.`;
    }
  } catch {
    if (check !== latestCheck) return;
    setStatusItems(list, ["Could not load status"]);
    if (hint) {
      hint.hidden = false;
      hint.textContent = "Reopen the extension and try again.";
    }
  }
}

document.getElementById("retry")?.addEventListener("click", () => {
  void loadStatus();
});
document.getElementById("host")?.addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement)
    event.target.removeAttribute("aria-invalid");
  const hint = document.getElementById("save-hint");
  if (hint) hint.textContent = "";
});
document.getElementById("host-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  void saveHost();
});

void (async () => {
  await loadHostInput();
  await loadStatus();
})();
