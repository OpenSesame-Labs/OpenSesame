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
  // Only recognize the boundary. Never read a field value or operate a form.
  if (terminal) {
    const passwords = doc.querySelectorAll('input[type="password" i]');
    const form = passwords[0]?.closest('form[method="post" i]');
    if (
      passwords.length === 1 &&
      form &&
      !form.querySelector('[autocomplete~="new-password"], [formaction]') &&
      form.querySelector(
        'input:not([type]),input[type="email"],input[type="text"],input[autocomplete~="username"]',
      ) &&
      publicPage(
        new URL(form.getAttribute("action") || page, page).href,
        new URL(page).origin,
      )
    )
      return [];
    if (terminal === true) throw Error("handoff");
  }
  if (
    doc.querySelector(
      "form,input,textarea,select,script,button,[contenteditable]",
    )
  )
    throw Error("handoff");
  return checkedLinks(doc, page);
}

function checkedLinks(doc: DocumentFragment, page: string) {
  const links: Choice[] = [];
  for (const a of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (
      a.closest(
        "[hidden],[inert],[aria-hidden=true],[style], [download],[onclick],[target]",
      )
    )
      continue;
    const label = a.textContent?.trim().replace(/\s+/g, " ");
    if (
      !label ||
      label.length > 80 ||
      /[\u202a-\u202e\u2066-\u2069]/u.test(label)
    )
      continue;
    try {
      const url = new URL(a.getAttribute("href") ?? "", page).href;
      if (url !== page && publicPage(url, new URL(page).origin))
        links.push({ url, label });
    } catch {
      /* malformed links are unavailable */
    }
  }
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
  // Only an empty Gone response can retire an edge. A denial, redirect,
  // challenge, transient failure or response containing a page always stops.
  if (
    response.status === 410 &&
    response.url === page &&
    (await response.text()) === ""
  )
    return null;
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
export function localChoice(links: Choice[]) {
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

export async function navigatePublic(
  kv: SealedKv,
  start: string,
  goal: string,
  teach: boolean,
  ask: Ask,
  signal: AbortSignal,
  report: (source: Source, url: string) => void,
) {
  assertScope(start, goal);
  const key = await routeKey(start, goal);
  const saved = await loadChoices(kv, key);
  const visited = new Set<string>();
  const updates = new Map<string, number>();
  let current = start;
  const observe = (url: string) =>
    read(url, goal ? url === goal : "discover", signal);
  let links = await observe(start);
  while (true) {
    checkVisit(visited, current, links);
    if (!links.length) {
      await noteDestination(current, saved, updates);
      break;
    }
    if (visited.size > 6) throw Error("depth");
    const fingerprint = await sha256Hex(JSON.stringify([current, links]));
    const known = saved.get(fingerprint);
    const cached = known === undefined ? undefined : links[known];
    let available = links;
    if (!teach && cached && !visited.has(cached.url)) {
      report("Saved", cached.url);
      const page = await observe(cached.url);
      if (page) {
        current = cached.url;
        links = page;
        continue;
      }
      // Only re-evaluate this menu once. Never try the retired URL twice.
      available = links.filter((link) => link.url !== cached.url);
      if (!available.length) throw Error("gone");
    }
    const inferred = teach ? undefined : localChoice(available);
    const index = inferred ?? (await ask(current, available));
    signal.throwIfAborted();
    const next = available[index];
    if (!next || visited.has(next.url)) throw Error("loop");
    updates.set(fingerprint, links.indexOf(next));
    current = next.url;
    report(inferred === undefined ? "Your choice" : "Local model", current);
    links = await observe(current);
  }

  signal.throwIfAborted();
  return {
    destination: current,
    save: pendingSave(kv, key, signal, saved, updates),
  };
}

function pendingSave(
  kv: SealedKv,
  key: string,
  signal: AbortSignal,
  saved: Map<string, number>,
  updates: Map<string, number>,
) {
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
  return updates.size ? save : null;
}

function assertScope(start: string, goal: string) {
  const origin = new URL(start).origin;
  if (
    !publicPage(start, origin) ||
    (goal && !publicPage(goal, origin)) ||
    start === goal
  )
    throw Error("scope");
}

async function loadChoices(kv: SealedKv, key: string) {
  const raw = await kv.getJson(key);
  const saved = new Map<string, number>();
  if (Array.isArray(raw))
    for (const row of raw.slice(0, 64)) {
      if (!isString(row) || !/^[a-f0-9]{64}:\d{1,2}$/.test(row)) continue;
      saved.set(row.slice(0, 64), Number(row.slice(65)));
    }
  return saved;
}

function checkVisit(
  visited: Set<string>,
  current: string,
  links: Choice[] | null | undefined,
): asserts links is Choice[] {
  if (!links || visited.has(current) || visited.size > 6) throw Error("stop");
  visited.add(current);
}

async function noteDestination(
  current: string,
  saved: ReadonlyMap<string, number>,
  updates: Map<string, number>,
) {
  const terminal = await sha256Hex(JSON.stringify(["terminal", current]));
  if (saved.get(terminal) !== 99) updates.set(terminal, 99);
}
