import model from "./reset-policy.json" with { type: "json" };

export const RESET_MODEL = "reset-cua/deepsets-int8-v1";
export type Control = { kind: string; label: string; filled?: boolean };
export type Task = "request" | "change" | "login";
const verbs = [
  "identifier",
  "current",
  "new",
  "password",
  "request",
  "save",
  "login",
] as const;
export type Goal = (typeof verbs)[number];
export type Move = { index: number; action: Goal };
const weights = Int8Array.from(atob(model.data), (c) => c.charCodeAt(0));
const h = model.hidden;
function layer(x: number[], offset: number, width: number, activate = true) {
  const out = Array<number>(width).fill(0);
  for (const [i, a] of x.entries()) {
    if (!a) continue;
    for (let j = 0; j < width; j++)
      out[j] =
        (out[j] ?? 0) +
        a * (weights[offset + i * width + j] ?? 0) * model.scale;
  }
  return activate ? out.map(Math.tanh) : out;
}

const allowed = {
  change: ["new", "current", "save"],
  login: ["password", "identifier", "login"],
  request: ["identifier", "request"],
};

function kindsFor(action: Goal) {
  if (action === "identifier") return ["email", "text"];
  return ["new", "current", "password"].includes(action)
    ? ["password"]
    : ["button", "link"];
}

// What the network picked still has to be a control this task may use: empty,
// named in words the model knows, and not one that cancels or signs out.
function permitted(task: Task, action: Goal, target: Control | undefined) {
  if (
    !target ||
    target.filled ||
    !target.label.trim() ||
    target.label.length > 200 ||
    /\b(cancel|delete|remove|discard|abort|logout|back|stop|disable|unknown)\b|sign out|log out/i.test(
      target.label,
    )
  )
    return false;
  const known = target.label
    .toLowerCase()
    .match(/[a-z]+/g)
    ?.some((w) => model.tokens.includes(w));
  return (
    known === true &&
    allowed[task].includes(action) &&
    kindsFor(action).includes(target.kind)
  );
}

// The network scores all (element, verb) pairs jointly against a stop
// logit. No selectors, expected action, recipe position or values enter it.
function predict(task: Task, page: readonly Control[]) {
  if (
    !page.length ||
    page.length > 64 ||
    page.some(
      (c) =>
        c.kind === "otp" ||
        /\b(captcha|otp|passkey|verification code|one.time code)\b/i.test(
          c.label,
        ),
    )
  )
    return null;
  const enc = page.map((c) => {
    const words = new Set(
      c.label
        .slice(0, 200)
        .toLowerCase()
        .match(/[a-z]+/g),
    );
    words.add(`#${c.kind}`);
    words.add(`@${task}`);
    words.add("bias!");
    if (c.filled) words.add("filled?");
    return layer(
      model.tokens.map((t) => Number(words.has(t))),
      0,
      h,
    );
  });
  const pool = Array.from({ length: h }, (_, i) =>
    enc.reduce((s, v) => s + (v[i] ?? 0), 0),
  );
  const base = model.tokens.length * h;
  const choices = enc
    .flatMap((x, index) => {
      const state = layer([...x, ...pool], base, h);
      const scores = layer(state, base + 2 * h * h, verbs.length, false);
      return verbs.map((action, j) => ({
        index,
        action,
        score: scores[j] ?? Number.NEGATIVE_INFINITY,
      }));
    })
    .sort((a, b) => b.score - a.score);
  const best = choices[0];
  if (!best || best.score < 2 || best.score - (choices[1]?.score ?? 0) < 1)
    return null;
  const { index, action } = best;
  if (!permitted(task, action, page[index])) return null;
  return { index, action, score: best.score };
}

export function decide(task: Task, page: readonly Control[]): Move | null {
  const move = predict(task, page);
  return move ? { index: move.index, action: move.action } : null;
}

// For blind evaluation only. Do not let the site or the evaluator supply
// the current task. Compare the supported predictions of the frozen heads.
export function unprompted(page: readonly Control[]): Move | null {
  const tasks: Task[] = ["request", "change", "login"];
  const predictions = tasks
    .flatMap((task) => {
      const move = predict(task, page);
      return move ? [move] : [];
    })
    .sort((a, b) => b.score - a.score);
  const first = predictions[0];
  if (!first) return null;
  const other = predictions.find(
    (p) => p.index !== first.index || p.action !== first.action,
  );
  if (other && first.score - other.score < 1) return null;
  return { index: first.index, action: first.action };
}

export interface ControlPort {
  observe(): Promise<Control | null>;
  fill(): Promise<boolean>;
  press(label: string): Promise<boolean>;
}

interface PermittedControl {
  port: ControlPort;
  permit: Goal;
}

// Re-observe after every action. The capability map guards the prediction
// after inference and cannot supply a fallback action.
export async function runForm(task: Task, ports: PermittedControl[]) {
  const used = new Set<number>();
  for (let step = 0; step < Math.min(12, ports.length); step++) {
    const observed = await Promise.all(ports.map((p) => p.port.observe()));
    const page: Control[] = [];
    for (const [i, c] of observed.entries()) {
      if (!c) return false;
      // A prefilled value has no proof of ownership. A cleared field
      // invalidates our earlier action. Defer both cases to the person.
      if (c.filled !== undefined && c.filled !== used.has(i)) return false;
      page.push({ ...c, filled: used.has(i) });
    }
    const next = decide(task, page);
    if (!next) return false;
    const capability = ports[next.index];
    const target = page[next.index];
    if (
      !target ||
      !capability ||
      next.action !== capability.permit ||
      used.has(next.index)
    )
      return false;
    if (["request", "save", "login"].includes(next.action)) {
      if (
        ports.some(
          (p, i) =>
            !["request", "save", "login"].includes(p.permit) && !used.has(i),
        )
      )
        return false;
      return capability.port.press(target.label);
    }
    if (!(await capability.port.fill())) return false;
    used.add(next.index);
  }
  return false;
}

export function driveLogin(
  identifier: ControlPort | null,
  password: ControlPort,
  login: ControlPort,
) {
  return runForm("login", [
    { port: login, permit: "login" },
    { port: password, permit: "password" },
    ...(identifier
      ? [{ port: identifier, permit: "identifier" as const }]
      : []),
  ]);
}
