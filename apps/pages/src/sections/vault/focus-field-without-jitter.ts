/**
 * Focus a field that was just mounted, without the iOS caret jump.
 *
 * WebKit scrolls a focused field itself, and a second scroll in a later
 * frame fights that move. Focus stays put. One follow-up scroll, on the next
 * frame, runs only when the field is outside the window, clipped by the
 * vault detail scrollport, or covered by the bottom status line.
 */

const reveal = new WeakSet<HTMLElement>();

export function focusFieldWithoutJitter(
  node: HTMLElement | null | undefined,
): void {
  if (!(node instanceof HTMLElement) || !node.isConnected) return;
  node.focus({ preventScroll: true });
  if (reveal.has(node)) return;
  const view = node.ownerDocument.defaultView;
  if (view === null) return;
  reveal.add(node);
  view.requestAnimationFrame(() => {
    reveal.delete(node);
    if (!node.isConnected) return;
    const reason = outsideReason(node);
    if (reason === null) return;
    // nearest does not move a box the window and the detail pane already
    // contain. The caret stays under the status line. Nudge by the overlap.
    if (reason === "statusline") {
      nudgeAboveStatusline(node);
      return;
    }
    node.scrollIntoView({ block: "nearest", behavior: "instant" });
  });
}

function outsideReason(
  node: HTMLElement,
): "viewport" | "detail" | "statusline" | null {
  const box = node.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const view = node.ownerDocument.defaultView;
  if (view === null) return null;
  const height = view.innerHeight;
  const width = view.innerWidth;
  if (height <= 0 || width <= 0) return null;
  if (box.top < 0 || box.left < 0 || box.bottom > height || box.right > width) {
    return "viewport";
  }
  const detail = node.closest(".vault__detail");
  if (
    detail instanceof HTMLElement &&
    outsideFrame(box, detail.getBoundingClientRect())
  ) {
    return "detail";
  }
  const status = node.ownerDocument.querySelector(".statusline");
  if (
    status instanceof HTMLElement &&
    coveredBy(box, status.getBoundingClientRect())
  ) {
    return "statusline";
  }
  return null;
}

/** Move the field up by however much the status line covers. */
function nudgeAboveStatusline(node: HTMLElement): void {
  const status = node.ownerDocument.querySelector(".statusline");
  if (!(status instanceof HTMLElement)) return;
  const bar = status.getBoundingClientRect();
  const box = node.getBoundingClientRect();
  const delta = box.bottom - bar.top;
  if (delta <= 0) return;
  const detail = node.closest(".vault__detail");
  if (detail instanceof HTMLElement) detail.scrollTop += delta;
  const after = node.getBoundingClientRect();
  if (after.bottom <= bar.top) return;
  node.ownerDocument.defaultView?.scrollBy({
    top: after.bottom - bar.top,
    left: 0,
    behavior: "instant",
  });
}

/** True when `box` sticks out of a scrollport. A zero-size frame is ignored. */
function outsideFrame(box: DOMRect, frame: DOMRect): boolean {
  if (frame.width <= 0 || frame.height <= 0) return false;
  return (
    box.top < frame.top ||
    box.left < frame.left ||
    box.bottom > frame.bottom ||
    box.right > frame.right
  );
}

/** True when a bar laid over the pane covers any of `box`. */
function coveredBy(box: DOMRect, bar: DOMRect): boolean {
  if (bar.width <= 0 || bar.height <= 0) return false;
  return (
    box.left < bar.right &&
    box.right > bar.left &&
    box.top < bar.bottom &&
    box.bottom > bar.top
  );
}
