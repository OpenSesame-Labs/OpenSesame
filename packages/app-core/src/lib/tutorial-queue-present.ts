/**
 * How a queued walkthrough and the session-pause question are shown.
 *
 * A sticky toast carries the worded keys. The same words are a status notice,
 * so the tray keeps them and a reload can put the resume key back. Nothing
 * here is a transcript.
 */

import {
  type LibraryOptions,
  goalOffered,
} from "../tutorial/registry/areas.js";
import { guideGoal, guideGoalIds } from "../tutorial/registry/goals.js";
import { GUIDE_OVERLAY_ROUTES } from "../tutorial/registry/routes.js";
import { loadGuidance } from "./guidance.js";
import { hideToast, showToast } from "./notice-toast.js";
import {
  dismissNotice,
  listNotices,
  removeStatusNotice,
  setStatusNotice,
} from "./notices.js";
import {
  TUTORIAL_PAUSE_NOTICE,
  TUTORIAL_QUEUE_LIMIT,
  completeQueuedTutorial,
  dequeueTutorial,
  dropQueueNotice,
  listQueuedTutorials,
  queueTutorial,
  resumeTutorialFromNotice,
  sessionTutorialsPaused,
  setQueuedTutorials,
  setSessionTutorialsPaused,
  storedQueuedGoalIds,
  tutorialHomeRoute,
  tutorialQueueNoticeId,
} from "./tutorial-queue.js";

export const RESUME_WALKTHROUGH = "Resume walkthrough";
export const PAUSE_ALL_FOR_SESSION = "Pause tutorials";
export const ONLY_THIS_TUTORIAL = "Keep tutorials on";

type QueuedTutorialNoticeOptions = Readonly<{ toast?: boolean }>;

const TRAY_ONLY_NOTICE: QueuedTutorialNoticeOptions = { toast: false };

function suppressQueueNoticePresentation(goalId: string): void {
  const id = tutorialQueueNoticeId(goalId);
  hideToast(id);
  removeStatusNotice(id);
}

let queueLibraryOptions: LibraryOptions = {};

/** Pages wires the same predicates the tutorial library uses before pause-all queues. */
export function installTutorialQueueLibraryOptions(
  options: LibraryOptions,
): void {
  queueLibraryOptions = options;
}

function dismissPausePrompt(): void {
  hideToast(TUTORIAL_PAUSE_NOTICE);
  dismissNotice(TUTORIAL_PAUSE_NOTICE);
}

function queueableGoal(goalId: string): boolean {
  const goal = guideGoal(goalId);
  if (goal === null) return false;
  const home = tutorialHomeRoute(goal);
  if (GUIDE_OVERLAY_ROUTES.has(home)) return false;
  if (
    goal.routes.length > 0 &&
    goal.routes.every((route) => GUIDE_OVERLAY_ROUTES.has(route))
  ) {
    return false;
  }
  return goalOffered(goal, queueLibraryOptions);
}

/**
 * Every walkthrough this device has not answered yet, except ones already
 * queued. The tour just left is usually already in the queue.
 */
export function queueUnansweredWalkthroughs(): number {
  const answered = new Set(loadGuidance().tours);
  const stored = storedQueuedGoalIds();
  const existingSet = new Set(stored);
  const pending: string[] = [];
  for (const goalId of guideGoalIds()) {
    if (answered.has(goalId) && !existingSet.has(goalId)) continue;
    if (existingSet.has(goalId)) continue;
    if (!queueableGoal(goalId)) continue;
    pending.push(goalId);
  }
  const room = Math.max(0, TUTORIAL_QUEUE_LIMIT - stored.length);
  const accepted = pending.slice(0, room);
  setQueuedTutorials([...stored, ...accepted]);
  for (const goalId of accepted) {
    postQueuedTutorialNotice(goalId, TRAY_ONLY_NOTICE);
  }
  return accepted.length;
}

/** The tray row and, unless `toast` is false, the matching page toast. */
export function postQueuedTutorialNotice(
  goalId: string,
  options: QueuedTutorialNoticeOptions = {},
): void {
  const goal = guideGoal(goalId);
  if (goal === null) return;
  const id = tutorialQueueNoticeId(goalId);
  const resume = () => {
    if (!queueableGoal(goalId)) {
      suppressQueueNoticePresentation(goalId);
      return;
    }
    resumeTutorialFromNotice(goalId);
  };
  if (options.toast !== false) {
    showToast({
      id,
      tone: "info",
      title: goal.title,
      body: "Queued.",
      sticky: true,
      choice: { label: RESUME_WALKTHROUGH, run: resume },
      onDismiss: () => {
        dequeueTutorial(goalId);
        dropQueueNotice(goalId);
      },
    });
  }
  setStatusNotice({
    id,
    tone: "info",
    title: goal.title,
    body: "Queued.",
    act: {
      label: RESUME_WALKTHROUGH,
      worded: true,
      opens: true,
      run: resume,
    },
  });
}

/**
 * Ask whether the rest of this session stays quiet. Skipped when it already
 * is: the queue row is enough. The alt key's words are a promise about what
 * its handler does: it keeps tutorials on for the session, queueing nothing
 * and pausing nothing, so the copy and `onlyThis` move together.
 */
export function postTutorialPausePrompt(): void {
  if (sessionTutorialsPaused() || loadGuidance().mode === "off") return;
  const pauseAll = () => {
    queueUnansweredWalkthroughs();
    setSessionTutorialsPaused(true);
    dismissPausePrompt();
  };
  const onlyThis = () => {
    dismissPausePrompt();
  };
  showToast({
    id: TUTORIAL_PAUSE_NOTICE,
    tone: "warn",
    title: "Tutorials",
    body: "Pause tutorials for this session?",
    sticky: true,
    choice: { label: PAUSE_ALL_FOR_SESSION, run: pauseAll },
    alt: { label: ONLY_THIS_TUTORIAL, run: onlyThis },
  });
  setStatusNotice({
    id: TUTORIAL_PAUSE_NOTICE,
    tone: "warn",
    title: "Tutorials",
    body: "Pause tutorials for this session?",
    act: { label: PAUSE_ALL_FOR_SESSION, worded: true, run: pauseAll },
    alt: { label: ONLY_THIS_TUTORIAL, worded: true, run: onlyThis },
  });
}

/**
 * The person declined or left this tour. The title is checked for size and
 * then dropped: the registry is what the notice says.
 */
export function noteTutorialDeclined(goalId: string, title: string): boolean {
  let queued = false;
  if (queueableGoal(goalId) && queueTutorial(goalId, { title })) {
    postQueuedTutorialNotice(goalId);
    queued = true;
  }
  postTutorialPausePrompt();
  return queued;
}

/** Tray rows for queued goals only — does not touch the session pause question. */
export function refreshQueuedTutorialTrayNotices(): void {
  const live = new Set(listQueuedTutorials().map((item) => item.goalId));
  // Restored rows for an unloaded contribution are not in the live queue.
  // Hide them without dequeuing, so the durable id survives until it registers.
  const stale = listNotices()
    .filter((notice) => notice.id.startsWith("tutorial.queue."))
    .map((notice) => notice.id.slice("tutorial.queue.".length))
    .filter((goalId) => !live.has(goalId));
  for (const goalId of stale) suppressQueueNoticePresentation(goalId);
  for (const item of listQueuedTutorials()) {
    const goal = guideGoal(item.goalId);
    if (goal === null) continue;
    if (!queueableGoal(item.goalId)) {
      suppressQueueNoticePresentation(item.goalId);
      continue;
    }
    postQueuedTutorialNotice(item.goalId, TRAY_ONLY_NOTICE);
  }
}

/** After tray restore, put resume keys back on the ids that survived. */
export function rehydrateTutorialQueueNotices(): void {
  dismissPausePrompt();
  refreshQueuedTutorialTrayNotices();
}

/** A tour finished without using the queue notice's resume key. */
export function noteTutorialCompleted(goalId: string): void {
  completeQueuedTutorial(goalId);
}
