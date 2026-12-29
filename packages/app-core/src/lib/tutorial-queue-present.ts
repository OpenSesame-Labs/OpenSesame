/** A tutorial left partway through can be resumed from the tray, silently. */

import {
  type LibraryOptions,
  goalOffered,
} from "../tutorial/registry/areas.js";
import { guideGoal } from "../tutorial/registry/goals.js";
import { GUIDE_OVERLAY_ROUTES } from "../tutorial/registry/routes.js";
import { hideToast } from "./notice-toast.js";
import {
  dismissNotice,
  listNotices,
  removeStatusNotice,
  setStatusNotice,
} from "./notices.js";
import {
  TUTORIAL_PAUSE_NOTICE,
  completeQueuedTutorial,
  listQueuedTutorials,
  queueTutorial,
  resumeTutorialFromNotice,
  tutorialHomeRoute,
  tutorialQueueNoticeId,
} from "./tutorial-queue.js";

export const RESUME_WALKTHROUGH = "Resume walkthrough";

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

export function postQueuedTutorialNotice(goalId: string): void {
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
  setStatusNotice({
    id,
    tone: "info",
    title: goal.title,
    body: "You left this walkthrough. Pick it up again whenever you like.",
    act: {
      label: RESUME_WALKTHROUGH,
      icon: "play",
      worded: true,
      opens: true,
      run: resume,
    },
  });
}

/** A deliberate exit saves only the walkthrough the person was using. */
export function noteTutorialDeclined(goalId: string, title: string): boolean {
  if (!queueableGoal(goalId) || !queueTutorial(goalId, { title })) return false;
  postQueuedTutorialNotice(goalId);
  return true;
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
    postQueuedTutorialNotice(item.goalId);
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
