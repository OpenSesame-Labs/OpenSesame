/**
 * Queued walkthroughs and the session pause beside them (ADR 0221).
 *
 * The device KV keeps registry goal ids only — the same shape as
 * `guidance.v1`, and the same line: no question, no route, no transcript.
 * A pause lasts for this document only. In-memory state also works when
 * private browsing blocks session storage.
 */

import {
  type BoundaryValue,
  isJsonObject,
  isNumber,
  isString,
} from "@opensesame/os-domain";
import type { GuideGoalDescriptor } from "../tutorial/registry/goal-types.js";
import { guideGoal } from "../tutorial/registry/goals.js";
import { subscribeContributions } from "./contributions.js";
import { kvDelete, kvGet, kvSet, kvSetDurable } from "./kv.js";
import { hideToast } from "./notice-toast.js";
import { dismissNotice } from "./notices.js";

import {
  TUTORIAL_HANDOFF_KEY,
  TUTORIAL_PAUSE_NOTICE,
  TUTORIAL_QUEUE_KEY,
} from "./tutorial-queue-keys.js";

export { TUTORIAL_HANDOFF_KEY, TUTORIAL_PAUSE_NOTICE, TUTORIAL_QUEUE_KEY };

const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
export const TUTORIAL_QUEUE_LIMIT = 80;
const LIMIT = TUTORIAL_QUEUE_LIMIT;
const TITLE_LIMIT = 400;

export type QueuedTutorial = Readonly<{ goalId: string }>;

/** Accepted at the boundary and not stored. A huge title is refused. */
export type TutorialQueueMeta = Readonly<{ title: string }>;

export type TutorialResumeStart = (
  goalId: string,
  guide: string,
  homeRoute: string,
) => boolean | "pending";

type PauseListener = () => void;

const pauseListeners = new Set<PauseListener>();
let cache: { raw: string | null; goals: readonly string[] } | null = null;

// Optional tutorial goals register after first read; invalidate so parse reruns.
subscribeContributions(() => {
  cache = null;
});

let documentPause: string | null = null;

function resumeUnwired(): boolean {
  return false;
}

function writeQueue(value: string): void {
  kvSet(TUTORIAL_QUEUE_KEY, value);
  void kvSetDurable(TUTORIAL_QUEUE_KEY, value).catch(() => {
    /* memory stays until the tab goes */
  });
}

export const tutorialQueueSeams = {
  read: (): string | null => kvGet(TUTORIAL_QUEUE_KEY),
  write: writeQueue,
  sessionGet: () => documentPause,
  sessionSet: (value: string | null) => {
    documentPause = value;
  },
};

type TutorialResumeSeams = { start: TutorialResumeStart };

export const tutorialResumeSeams: TutorialResumeSeams = {
  start: resumeUnwired,
};

const resumeBindings: TutorialResumeStart[] = [];

function syncResumeBinding(): void {
  const active = resumeBindings[resumeBindings.length - 1] ?? resumeUnwired;
  tutorialResumeSeams.start = active;
}

/** Install the support controller's resume. The returned function detaches it. */
export function bindTutorialResume(start: TutorialResumeStart): () => void {
  resumeBindings.push(start);
  syncResumeBinding();
  return () => {
    const index = resumeBindings.lastIndexOf(start);
    if (index === -1) return;
    resumeBindings.splice(index, 1);
    syncResumeBinding();
  };
}

function readStoredIds(value: BoundaryValue | undefined): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (!isString(entry) || !ID.test(entry) || ids.includes(entry)) continue;
    ids.push(entry);
  }
  return ids.slice(-LIMIT);
}

function parseStoredGoalIds(raw: string | null): readonly string[] {
  if (!raw) return [];
  try {
    const parsed: BoundaryValue = JSON.parse(raw);
    if (!isJsonObject(parsed)) return [];
    return readStoredIds(parsed.goals);
  } catch {
    return [];
  }
}

function loadStoredGoalIds(): readonly string[] {
  let raw: string | null = null;
  try {
    raw = tutorialQueueSeams.read();
  } catch {
    raw = null;
  }
  if (cache !== null && cache.raw === raw) return cache.goals;
  const goals = parseStoredGoalIds(raw);
  cache = { raw, goals };
  return goals;
}

/** Goals the live registry still exposes — presentation and resume only. */
function loadGoals(): readonly string[] {
  return loadStoredGoalIds().filter((goalId) => guideGoal(goalId) !== null);
}

export function dropQueueNotice(goalId: string): void {
  const id = tutorialQueueNoticeId(goalId);
  dismissNotice(id);
  hideToast(id);
}

function store(goals: readonly string[]): void {
  const previous = loadStoredGoalIds();
  const raw = JSON.stringify({ goals });
  cache = { raw, goals };
  try {
    tutorialQueueSeams.write(raw);
  } catch {
    // A browser that cannot keep the queue offers the tour from the library.
  }
  for (const goalId of previous) {
    if (!goals.includes(goalId)) dropQueueNotice(goalId);
  }
}

/**
 * Where a resumed tour should be standing. Feature and integration tours
 * belong to their settings pages; every other tour uses its first route.
 */
export function tutorialHomeRoute(goal: GuideGoalDescriptor): string {
  if (goal.id.startsWith("feature.")) return "/settings/features";
  if (goal.id.startsWith("integration.")) return "/settings/integrations";
  return goal.routes[0] ?? "";
}

export function tutorialQueueNoticeId(goalId: string): string {
  return `tutorial.queue.${goalId}`;
}

/**
 * Remember a registry goal. Already queued is success; a full queue refuses
 * rather than evicting the oldest. Titles are not kept.
 */
export function queueTutorial(
  goalId: string,
  meta: TutorialQueueMeta,
): boolean {
  if (meta.title.length > TITLE_LIMIT) return false;
  if (!ID.test(goalId) || guideGoal(goalId) === null) return false;
  const current = loadStoredGoalIds();
  if (current.includes(goalId)) return true;
  if (current.length >= LIMIT) return false;
  store([...current, goalId]);
  return true;
}

export function dequeueTutorial(goalId: string): void {
  if (!ID.test(goalId)) return;
  const current = loadStoredGoalIds();
  if (!current.includes(goalId)) return;
  store(current.filter((id) => id !== goalId));
}

/** Clear only saved walkthroughs, including old bulk queues from pause-all. */
export function dismissQueuedTutorials(): void {
  store([]);
}

export function listQueuedTutorials(): readonly QueuedTutorial[] {
  return loadGoals().map((goalId) => ({ goalId }));
}

/** Durable ids in storage, including optional goals not currently registered. */
export function storedQueuedGoalIds(): readonly string[] {
  return loadStoredGoalIds();
}

/**
 * Replace or extend the queue; keeps stored ids when contributions are
 * unloaded. At the limit, ids not already stored are refused rather than
 * evicting the oldest.
 */
export function setQueuedTutorials(goalIds: readonly string[]): void {
  const prior = loadStoredGoalIds();
  const merged = new Set(prior);
  for (const goalId of goalIds) {
    if (!ID.test(goalId)) continue;
    if (guideGoal(goalId) === null && !prior.includes(goalId)) continue;
    if (merged.size >= LIMIT && !merged.has(goalId)) continue;
    merged.add(goalId);
  }
  store([...merged]);
}

export function sessionTutorialsPaused(): boolean {
  return tutorialQueueSeams.sessionGet() === "1";
}

export function setSessionTutorialsPaused(paused: boolean): void {
  if (sessionTutorialsPaused() === paused) return;
  tutorialQueueSeams.sessionSet(paused ? "1" : null);
  for (const listener of [...pauseListeners]) listener();
}

/**
 * A new document ends the pause. Navigation inside the tab does not load
 * this again, so the flag survives there and a reload lets tours speak.
 */
export function forgetSessionTutorialPause(): void {
  const wasPaused = tutorialQueueSeams.sessionGet() === "1";
  tutorialQueueSeams.sessionSet(null);
  if (wasPaused) {
    for (const listener of [...pauseListeners]) listener();
  }
}

export function subscribeSessionTutorialsPaused(
  listener: PauseListener,
): () => void {
  pauseListeners.add(listener);
  return () => {
    pauseListeners.delete(listener);
  };
}

/** Auto and offer stay quiet while guidance is off or this session is paused. */
export function tutorialsMaySpeak(mode: string, paused: boolean): boolean {
  return mode !== "off" && !paused;
}

/**
 * The notification's resume: drop the queue row and hand the tour to whoever
 * bound `tutorialResumeSeams`. Allowed while paused and while guidance is off.
 */
export function resumeTutorialFromNotice(goalId: string): boolean {
  const goal = guideGoal(goalId);
  if (goal === null || !loadGoals().includes(goalId)) return false;
  const accepted = tutorialResumeSeams.start(
    goal.id,
    goal.guide,
    tutorialHomeRoute(goal),
  );
  if (!accepted) return false;
  // Navigation or engine loading can still fail. The controller removes
  // this reminder only after it is ready to start the requested tour.
  if (accepted === "pending") return true;
  dequeueTutorial(goalId);
  dropQueueNotice(goalId);
  return true;
}

/**
 * Completed elsewhere — drop the queue row when the tour is finished.
 * The contribution may already be unloaded, so this follows the stored id,
 * not the live registry.
 */
export function completeQueuedTutorial(goalId: string): void {
  dequeueTutorial(goalId);
  dropQueueNotice(goalId);
}

/**
 * A tour that hands the page to another site — the GitHub App manifest form,
 * a broker sign-in — leaves its goal id, the page it left and a deadline
 * here, sealed like the queue. Only that page's return picks the walk back
 * up; a stale note resumes nothing.
 */

export const TUTORIAL_HANDOFF_TTL_MS = 30 * 60_000;
const ROUTE = /^\/[A-Za-z0-9._~/-]{0,199}$/;

/** Settles once the note is on disk (or cannot be), so the caller may leave. */
export async function noteTutorialHandoff(
  goalId: string,
  route: string,
  now = Date.now(),
): Promise<void> {
  if (!ID.test(goalId) || !ROUTE.test(route)) return;
  const value = JSON.stringify({
    goal: goalId,
    route,
    until: now + TUTORIAL_HANDOFF_TTL_MS,
  });
  kvSet(TUTORIAL_HANDOFF_KEY, value);
  await kvSetDurable(TUTORIAL_HANDOFF_KEY, value).catch(() => {
    /* memory only: the return starts no tour */
  });
}

type Handoff = { goal: string; route: string; until: number };

function readHandoff(raw: string): Handoff | null {
  try {
    const parsed: BoundaryValue = JSON.parse(raw);
    if (!isJsonObject(parsed)) return null;
    const { goal, route, until } = parsed;
    if (goal === undefined || !isString(goal) || !ID.test(goal)) return null;
    if (route === undefined || !isString(route)) return null;
    if (until === undefined || !isNumber(until)) return null;
    return { goal, route, until };
  } catch {
    return null;
  }
}

/**
 * The noted goal, once, when `route` is the page it left and the note is
 * fresh. Another page leaves the note for its own return; a stale or
 * unreadable note is dropped.
 */
export function takeTutorialHandoff(
  route: string,
  now = Date.now(),
): string | null {
  const raw = kvGet(TUTORIAL_HANDOFF_KEY);
  if (raw === null) return null;
  const note = readHandoff(raw);
  if (note !== null && now <= note.until && note.route !== route) return null;
  kvDelete(TUTORIAL_HANDOFF_KEY);
  return note !== null && now <= note.until ? note.goal : null;
}

/** A walk that finishes a provider waits here; a handed-off walk resumes here. */
export const CONNECTED_WAIT = 'wait state "connections.page-connected"';

/** The running tour's goal, when it walks a connection to its confirmation. */
export function connectorHandoffGoal(
  guide: Readonly<{ goal: string | null; status: string }> | null | undefined,
): string | null {
  if (!guide?.goal) return null;
  if (!["running", "waiting", "paused"].includes(guide.status)) return null;
  const goal = guideGoal(guide.goal);
  return goal?.guide.includes(CONNECTED_WAIT) ? goal.id : null;
}

/**
 * Take a handed-off connector walk back up from its wait for the page's
 * word that the provider is connected, on `route`, after one `welcome` line.
 */
export function resumeConnectorHandoff(
  route: string,
  welcome: string,
): boolean {
  const id = takeTutorialHandoff(route);
  const goal = id ? guideGoal(id) : null;
  if (!goal) return false;
  const lines = goal.guide.split("\n");
  const wait = lines.findIndex((line) => line.startsWith(CONNECTED_WAIT));
  if (wait < 0 || !lines[1]?.startsWith("goal ")) return false;
  const guide = [
    ...lines.slice(0, 2),
    `say ${JSON.stringify(welcome)}`,
    ...lines.slice(wait),
  ].join("\n");
  return tutorialResumeSeams.start(goal.id, guide, route) !== false;
}
