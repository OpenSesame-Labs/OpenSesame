import { type PointerEvent, useEffect, useMemo, useState } from "react";
import { gestureLimits } from "../../lib/gestures.js";
import { type AddEntry, addEntries } from "./add-menu.js";

/**
 * Hold the Add button and slide: the other ways to add are chosen by dragging
 * from the held `+`, up for one and down for the other, and released there.
 *
 * The hold is the page's own long press (`gestureLimits.longPressMs`), and the
 * finger may not wander before it arms, so a scroll that began on the button is
 * never a hold. Once armed the drag area is drawn and the pointer is captured:
 * the finger can leave the button and still be the one choosing. Releasing over
 * a zone runs its entry. Releasing anywhere else runs nothing yet — it opens
 * the same entries as a menu that stays after the finger lifts, so a person
 * who held without sliding can still tap Import or Export; only choosing,
 * the scrim, or Escape closes it. A cancelled touch opens and runs nothing.
 * The lift that ends a hold is never also a tap, on the `+` or on the menu.
 */

export type Slide = "up" | "down";

/** How long after a hold's lift its click, if the browser makes one, is swallowed. */
const LIFT_CLICK_MS = 400;

/** How far the finger must travel from where it landed to be over a zone. */
export const SLIDE_ENTER = 32;

/** The zone a finger `dy` from where it landed is over, if it is over one. */
export function slideFor(dy: number): Slide | null {
  if (dy <= -SLIDE_ENTER) return "up";
  if (dy >= SLIDE_ENTER) return "down";
  return null;
}

/** What a hold can choose between: the entry each way is slid to, if there is one. */
export type SlideZones = Readonly<{ up?: AddEntry; down?: AddEntry }>;

/** The entries a hold can choose between, by the way each is slid to. */
export function slideZones(): SlideZones {
  const entries = addEntries();
  return {
    up: entries.find((entry) => entry.slide === "up"),
    down: entries.find((entry) => entry.slide === "down"),
  };
}

export type SlideState = Readonly<{
  /** The box of the held button, where the drag area is drawn around it. */
  box: DOMRect;
  zones: SlideZones;
  /** The zone the finger is over now. */
  over: Slide | null;
}>;

type Touch = { id: number; x: number; y: number };

/** A pointer that is a finger or a stylus rather than a mouse. */
function touchLike(event: PointerEvent): boolean {
  return event.pointerType === "touch" || event.pointerType === "pen";
}

/**
 * The hold-and-slide as a plain state machine, apart from React so each step
 * is small: pointer events in, `show` told what to draw, `choose` told what
 * was chosen.
 */
/** Where a lift happened, for the menu a lift in place opens. */
export type LiftPoint = Readonly<{
  clientX: number;
  clientY: number;
  anchor: HTMLElement;
}>;

/** What a hold's lift does: run the zone it ended over, or leave the menu up. */
function settleLift(
  held: SlideState | null,
  event: PointerEvent<HTMLElement>,
  choose: (entry: AddEntry) => void,
  openMenu: (lift: LiftPoint) => void,
): void {
  const entry = held?.over ? held.zones[held.over] : undefined;
  if (entry) choose(entry);
  else if (held) {
    // Held but never slid onto a zone: keep the choices on screen as a
    // menu the person can tap now the finger is off.
    openMenu({
      clientX: event.clientX,
      clientY: event.clientY,
      anchor: event.currentTarget,
    });
  }
}

/**
 * Takes the click a browser may trail a hold's lift with, wherever it lands:
 * the menu or sheet the lift opened can already be under the finger, and that
 * click would choose from it. A new press or a short timeout ends it.
 */
function trailingClick() {
  let until = 0;
  let timeout: number | undefined;
  const forget = () => {
    until = 0;
    window.clearTimeout(timeout);
    window.removeEventListener("keydown", forget, true);
    window.removeEventListener("click", take, true);
    window.removeEventListener("pointerdown", forget, true);
  };
  const take = (event: Event) => {
    if (Date.now() < until) {
      event.preventDefault();
      event.stopPropagation();
    }
    forget();
  };
  return {
    forget,
    /**
     * From the lift, for a moment: a browser that makes no click must not
     * leave a later keyboard activation to be swallowed. What the lift itself
     * chose has run by then, so a click it makes (the file picker's) is safe.
     */
    expect() {
      forget();
      until = Date.now() + LIFT_CLICK_MS;
      timeout = window.setTimeout(forget, LIFT_CLICK_MS);
      window.addEventListener("keydown", forget, true);
      window.addEventListener("click", take, true);
      window.addEventListener("pointerdown", forget, true);
    },
  };
}

function createSlide(
  show: (state: SlideState | null) => void,
  choose: (entry: AddEntry) => void,
  openMenu: (lift: LiftPoint) => void,
) {
  let live: SlideState | null = null;
  let down: Touch | null = null;
  let timer: number | undefined;
  const trailing = trailingClick();
  /** A touch is on the button, or ended just now: its `contextmenu` is the hold's. */
  let touchUntil = 0;

  const draw = (next: SlideState | null) => {
    live = next;
    show(next);
  };
  const stop = () => {
    window.clearTimeout(timer);
    timer = undefined;
    down = null;
    draw(null);
  };
  const arm = (target: HTMLElement, pointer: number) => {
    const zones = slideZones();
    if (!down || (!zones.up && !zones.down)) return;
    target.setPointerCapture?.(pointer);
    target.focus({ preventScroll: true });
    navigator.vibrate?.(12);
    draw({ box: target.getBoundingClientRect(), zones, over: null });
  };

  return {
    holding: () => Date.now() < touchUntil,
    down(event: PointerEvent<HTMLElement>) {
      // One finger holds the button; a second landing on it is not another hold.
      if (down && down.id !== event.pointerId) return;
      trailing.forget();
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.currentTarget;
      if (touchLike(event)) touchUntil = Number.POSITIVE_INFINITY;
      down = { id: event.pointerId, x: event.clientX, y: event.clientY };
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => arm(target, event.pointerId),
        gestureLimits.longPressMs,
      );
    },
    move(event: PointerEvent<HTMLElement>) {
      if (!down || down.id !== event.pointerId) return;
      if (!live) {
        const far = Math.hypot(event.clientX - down.x, event.clientY - down.y);
        if (far > gestureLimits.longPressSlop) stop();
        return;
      }
      const slide = slideFor(event.clientY - down.y);
      const over = slide && live.zones[slide] ? slide : null;
      if (over === live.over) return;
      if (over) navigator.vibrate?.(8);
      draw({ ...live, over });
    },
    up(event: PointerEvent<HTMLElement>) {
      // A second finger lifting is not the one that holds the button.
      if (down && down.id !== event.pointerId) return;
      if (touchLike(event)) touchUntil = Date.now() + 700;
      const held = live;
      stop();
      settleLift(held, event, choose, openMenu);
      if (held) trailing.expect();
    },
    cancel() {
      touchUntil = Date.now() + 700;
      // An armed hold still owes its swallow: a browser may trail
      // pointercancel with a compatibility click, and a cancelled touch
      // opens and runs nothing — following the + included.
      if (live) trailing.expect();
      else trailing.forget();
      stop();
    },
  };
}

export function useAddSlide(
  choose: (entry: AddEntry) => void,
  openMenu: (lift: LiftPoint) => void,
) {
  const [state, setState] = useState<SlideState | null>(null);
  const slide = useMemo(
    () => createSlide(setState, choose, openMenu),
    [choose, openMenu],
  );
  // A hold that outlives the button (a route change under the finger) ends.
  useEffect(() => slide.cancel, [slide]);
  return {
    state,
    holding: slide.holding,
    bind: {
      onPointerDown: slide.down,
      onPointerMove: slide.move,
      onPointerUp: slide.up,
      onPointerCancel: slide.cancel,
    },
  };
}
