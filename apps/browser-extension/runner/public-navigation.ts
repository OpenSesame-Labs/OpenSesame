import {
  RESET_MODEL,
  decide,
} from "@opensesame/cua-password-reset/control-decision";
import { isString } from "@opensesame/os-domain";
import { sha256Hex } from "./bytes";
import { drivable } from "./origin";
import type { SealedKv } from "./store";

type Choice = { label: string; url: string };
export type Source = "Saved" | "Local model" | "Your choice";
type Ask = (page: string, links: Choice[]) => Promise<number>;
type Chosen = { index: number; source: Source };

export function publicPage(value: string, origin: string) {
  try {
    const url = new URL(value);
    return (
      drivable(origin) &&
      url.origin === origin &&
      !url.username &&
      !url.password &&
      url.href === value &&
      !/[?#]/.test(value) &&
      /^\/(?:[a-zA-Z][a-zA-Z0-9_-]{0,39}\/){0,5}(?:[a-zA-Z][a-zA-Z0-9_-]{0,39})?$/.test(
        url.pathname,
      ) &&
      !/(?:delete|remove|logout|sign[-_]?out|unsubscribe|revoke|confirm|token|callback|verify|approve|activate|purchase)/i.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

// Only recognize the boundary. Never read a field value or operate a form.
function signInForm(doc: DocumentFragment, page: string) {
  const passwords = doc.querySelectorAll('input[type="password" i]');
  const form = passwords[0]?.closest('form[method="post" i]');
  return (
    passwords.length === 1 &&
    form !== null &&
    form !== undefined &&
    !form.querySelector('[autocomplete~="new-password"], [formaction]') &&
    form.querySelector(
      'input[type="email"],input[type="text"],input[autocomplete~="username"]',
    ) !== null &&
    publicPage(
      new URL(form.getAttribute("action") || page, page).href,
      new URL(page).origin,
    )
  );
}

function publicLink(a: HTMLAnchorElement, page: string): Choice | null {
  if (
    a.closest(
      "[hidden],[inert],[aria-hidden=true],[style], [download],[onclick],[target]",
    )
  )
    return null;
  const label = a.textContent?.trim().replace(/\s+/g, " ");
  if (
    !label ||
    label.length > 80 ||
    /[\u202a-\u202e\u2066-\u2069]/u.test(label)
  )
    return null;
  try {
    const url = new URL(a.getAttribute("href") ?? "", page).href;
    return url !== page && publicPage(url, new URL(page).origin)
      ? { url, label }
      : null;
  } catch {
    return null; // malformed links are unavailable
  }
}

// Detached template contents stay inert. Never attach provider markup to the
// options document. No script execution, cookies, form data or redirects.
export function readPublicLinks(
  html: string,
  page: string,
  terminal: boolean | "discover",
) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const doc = template.content;
  if (
    doc.querySelector(
      'iframe,object,embed,base,meta[http-equiv="refresh" i],input[autocomplete~="one-time-code"],[data-sitekey]',
    ) ||
    /captcha|turnstile|challenge-platform|verify (?:that )?you|human verification|security check|verification code|one.time code|passkey|checking your browser|robot check/i.test(
      html,
    )
  )
    throw Error("handoff");
  if (terminal) {
    if (signInForm(doc, page)) return [];
    if (terminal === true) throw Error("handoff");
  }
  if (
    doc.querySelector(
      "form,input,textarea,select,script,button,[contenteditable]",
    )
  )
    throw Error("handoff");
  const links = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")].flatMap(
    (a) => publicLink(a, page) ?? [],
  );
  if (!links.length || links.length > 32) throw Error("handoff");
  return links;
}

async function read(
  page: string,
  terminal: boolean | "discover",
  signal: AbortSignal,
) {
  const response = await fetch(page, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (
    !response.ok ||
    response.url !== page ||
    !/^text\/html\b/i.test(response.headers.get("content-type") ?? "")
  )
    throw Error("handoff");
  const html = await response.text();
  if (html.length > 500000) throw Error("handoff");
  return readPublicLinks(html, page, terminal);
}

export async function routeKey(start: string, goal: string) {
  return `navigation.${await sha256Hex(JSON.stringify([1, RESET_MODEL, start, goal]))}`;
}

// The local control model was trained on small forms. Score each link
// separately as well, so extra navigation chrome cannot break a tie.
function localChoice(links: Choice[]) {
  const controls = links.map(({ label }) => ({ kind: "link", label }));
  const board = decide("login", controls);
  const candidates = controls.flatMap((control, i) =>
    decide("login", [control])?.action === "login" ? [i] : [],
  );
  if (
    candidates.length !== 1 ||
    (board && (board.action !== "login" || board.index !== candidates[0]))
  )
    return undefined;
  return candidates[0];
}

async function savedRoutes(kv: SealedKv, key: string) {
  const raw = await kv.getJson(key);
  const saved = new Map<string, number>();
  if (Array.isArray(raw))
    for (const row of raw.slice(0, 64)) {
      if (!isString(row) || !/^[a-f0-9]{64}:\d{1,2}$/.test(row)) continue;
      saved.set(row.slice(0, 64), Number(row.slice(65)));
    }
  return saved;
}

// A saved choice first, then the local model, then the person.
async function chooseLink(
  page: string,
  links: Choice[],
  known: number | undefined,
  teach: boolean,
  ask: Ask,
): Promise<Chosen> {
  if (!teach) {
    if (known !== undefined && links[known])
      return { index: known, source: "Saved" };
    const index = localChoice(links);
    if (index !== undefined) return { index, source: "Local model" };
  }
  return { index: await ask(page, links), source: "Your choice" };
}

function inScope(start: string, goal: string) {
  const origin = new URL(start).origin;
  return (
    publicPage(start, origin) &&
    (!goal || publicPage(goal, origin)) &&
    start !== goal
  );
}

export async function navigatePublic(
  kv: SealedKv,
  start: string,
  goal: string,
  teach: boolean,
  ask: Ask,
  signal: AbortSignal,
  report: (source: Source, url: string) => void,
) {
  if (!inScope(start, goal)) throw Error("scope");
  const key = await routeKey(start, goal);
  const saved = await savedRoutes(kv, key);
  const visited = new Set<string>();
  const updates = new Map<string, number>();
  let current = start;
  while (true) {
    if (visited.has(current) || visited.size > 6) throw Error("loop");
    visited.add(current);
    const links = await read(
      current,
      goal ? current === goal : "discover",
      signal,
    );
    if (!links.length) {
      const terminal = await sha256Hex(JSON.stringify(["terminal", current]));
      if (saved.get(terminal) !== 99) updates.set(terminal, 99);
      break;
    }
    if (visited.size > 6) throw Error("depth");
    const fingerprint = await sha256Hex(JSON.stringify([current, links]));
    const { index, source } = await chooseLink(
      current,
      links,
      saved.get(fingerprint),
      teach,
      ask,
    );
    signal.throwIfAborted();
    const next = links[index];
    if (!next || visited.has(next.url)) throw Error("loop");
    if (source !== "Saved") updates.set(fingerprint, index);
    current = next.url;
    report(source, current);
  }

  signal.throwIfAborted();
  const save = async () => {
    signal.throwIfAborted();
    for (const [id, index] of updates) {
      saved.delete(id);
      saved.set(id, index);
    }
    await kv.setJson(
      key,
      [...saved].slice(-64).map(([id, index]) => `${id}:${index}`),
    );
  };
  return { destination: current, save: updates.size ? save : null };
}
