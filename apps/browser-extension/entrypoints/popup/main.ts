import { normalizeLoopbackBaseUrl } from "@opensesame/api-client";
import { openFromRest, sealForRest } from "@opensesame/browser-at-rest";
import {
  type BoundaryValue,
  ENDPOINTS,
  isString,
  overlapCast,
} from "@opensesame/os-domain";

type HealthResponse = {
  health?: { ok?: boolean };
  daemon?: { available?: boolean };
  cursor?: { deviceId?: string; epoch?: number };
  hostBase?: string;
  error?: string;
};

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
    hint.textContent = `Enter a loopback URL such as ${DEFAULT_HOST}.`;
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
      hint.textContent = "This browser cannot keep the Host API setting.";
      return;
    }
    await browser.storage.local.set({ hostApiBase: sealed });
    input.value = value;
    hint.textContent = "Host API saved.";
    void loadStatus();
  } catch {
    hint.textContent = "Could not save the Host API. Try saving again.";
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
    const cursor = res.cursor
      ? `${res.cursor.deviceId ?? "?"} @ epoch ${res.cursor.epoch ?? 0}`
      : "n/a";
    const base = res.hostBase ?? DEFAULT_HOST;
    setStatusItems(list, [
      `Host API (${base}): ${host}`,
      `Daemon: ${daemon}`,
      `Sync cursor: ${cursor}`,
    ]);
    if (host === "down" && hint) {
      hint.hidden = false;
      hint.textContent = `Start the Host API on ${base}, then retry.`;
    }
  } catch {
    if (check !== latestCheck) return;
    setStatusItems(list, ["Could not load status"]);
    if (hint) {
      hint.hidden = false;
      hint.textContent = "Background worker unavailable. Retry to check again.";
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
