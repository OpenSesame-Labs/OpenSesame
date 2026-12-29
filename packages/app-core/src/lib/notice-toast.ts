/**
 * Toasts: the transient echo of a notice (ADR 0162, on ADR 0084). A notice
 * still lands in the tray and stays there; a toast says so once, and exactly
 * one surface rings for each arrival:
 *
 *  - the page is in front of the person: an in-app toast, and no system
 *    notification, so the same arrival never rings twice;
 *  - the page is away and desktop notifications are on: one system
 *    notification, and no toast, which nobody would see;
 *  - the page is away and desktop is off: the tray alone, as before.
 *
 * Pure policy and a small bus. The browser's `Notification` and the toast's
 * markup live in apps/pages, which subscribes here. Desktop notifications are
 * on when the local-notifications capability says so: its watcher sets the
 * flag from the person's preference and the browser's permission, and clears
 * it when the vault locks, so a capability that is off never turns it on.
 */

import type { Notice, NoticeAct, NoticeOpen, NoticeTone } from "./notices.js";

/** Which one surface an arrival rings, or none when only the tray holds it. */
export type ArrivalSurface = "toast" | "desktop";

/** The one surface an arrival rings, decided by what the person can see. */
export function arrivalSurface(input: {
  away: boolean;
  desktop: boolean;
}): ArrivalSurface | null {
  if (!input.away) return "toast";
  return input.desktop ? "desktop" : null;
}

/** What a toast says: the tray notice's own words, and where it leads. */
export type ToastMessage = Readonly<{
  id: string;
  tone: NoticeTone;
  title: string;
  /** An optional preview title; the full title remains the notice's title. */
  compactTitle?: string;
  body: string;
  open?: NoticeOpen;
  /**
   * The action offered by the notice ("Show me", "Turn on"), drawn as the
   * card's primary. An offer or a recommendation has one (ADR 0221); the echo
   * of a tray notice does not.
   */
  choice?: ToastChoice;
  /** A second worded key, when the notice offers a pair. */
  alt?: ToastChoice;
  /**
   * Stays until it is answered. An offer nobody has read is not an offer, so
   * it does not leave on a clock; it leaves when its key or its dismiss is
   * pressed, or when whoever showed it takes it back (`hideToast`).
   */
  sticky?: boolean;
  /** A persistent notice also remains available in the notification tray. */
  inTray?: boolean;
  /** The person pressed Dismiss. Not called when the card is taken back. */
  onDismiss?: () => void;
}>;

/** An action on a toast and what pressing it does. */
export type ToastChoice = Readonly<Pick<NoticeAct, "label" | "run" | "icon">>;

export function toastOf(notice: Notice): ToastMessage {
  const id = notice.id;
  const tone = notice.tone ?? "info";
  const { title, body, open } = notice;
  const echo: ToastMessage =
    open === undefined
      ? { id, tone, title, body }
      : { id, tone, title, body, open };
  const { act } = notice;
  if (act?.worded !== true) return echo;
  // A recommendation's act is the answer to its card, so the echo carries it
  // as its primary action and stays until it is answered (ADR 0221). The route the
  // notice keeps for a reload is the same answer, so the card draws one key,
  // not two. Any other act stays the tray's.
  const recommendation: ToastMessage = {
    id: echo.id,
    tone: echo.tone,
    title: echo.title,
    body: echo.body,
    sticky: true,
    inTray: true,
    choice: {
      label: act.label,
      run: act.run,
      ...(act.icon && { icon: act.icon }),
    },
  };
  const paired: ToastMessage =
    notice.alt?.worded === true
      ? {
          ...recommendation,
          alt: { label: notice.alt.label, run: notice.alt.run },
        }
      : recommendation;
  const compactTitle = act.compactTitle?.trim();
  return compactTitle ? { ...paired, compactTitle } : paired;
}

type ToastListener = (toast: ToastMessage) => void;
const toastListeners = new Set<ToastListener>();

/** Show a toast in the page. A toast that nobody is listening for is dropped. */
export function showToast(toast: ToastMessage): void {
  for (const listener of [...toastListeners]) listener(toast);
}

type ToastHideListener = (id: string) => void;
const toastHideListeners = new Set<ToastHideListener>();

/** Take a toast back: the screen it spoke about is gone. */
export function hideToast(id: string): void {
  for (const listener of [...toastHideListeners]) listener(id);
}

export function subscribeToastHides(listener: ToastHideListener): () => void {
  toastHideListeners.add(listener);
  return () => {
    toastHideListeners.delete(listener);
  };
}

export function subscribeToasts(listener: ToastListener): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

let desktop = false;

/** Whether a system notification may ring for this device now. */
export function setDesktopRinging(on: boolean): void {
  desktop = on;
}

export function desktopRinging(): boolean {
  return desktop;
}
