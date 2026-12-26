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
    if (!node.isConnected || !outsideViewport(node)) return;
    const box = node.getBoundingClientRect();
    const status = node.ownerDocument.querySelector(".statusline");
    if (
      status instanceof HTMLElement &&
      coveredBy(box, status.getBoundingClientRect())
    ) {
      revealPastStatusline(node, box, status.getBoundingClientRect());
      return;
    }
    node.scrollIntoView({ block: "nearest", behavior: "instant" });
  });
}

/** Move the field clear of a status line that `nearest` will not. */
function revealPastStatusline(
  node: HTMLElement,
  box: DOMRect,
  bar: DOMRect,
): void {
  const overlap = box.bottom - bar.top;
  if (overlap <= 0) return;
  const delta = overlap + 8;
  const detail = node.closest(".vault__detail");
  if (detail instanceof HTMLElement) {
    detail.scrollTop += delta;
    return;
  }
  node.ownerDocument.defaultView?.scrollBy({ top: delta, behavior: "instant" });
}

function outsideViewport(node: HTMLElement): boolean {
  const box = node.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  const view = node.ownerDocument.defaultView;
  if (view === null) return false;
  const height = view.innerHeight;
  const width = view.innerWidth;
  if (height <= 0 || width <= 0) return false;
  if (box.top < 0 || box.left < 0 || box.bottom > height || box.right > width) {
    return true;
  }
  const detail = node.closest(".vault__detail");
  if (
    detail instanceof HTMLElement &&
    outsideFrame(box, detail.getBoundingClientRect())
  ) {
    return true;
  }
  const status = node.ownerDocument.querySelector(".statusline");
  if (
    status instanceof HTMLElement &&
    coveredBy(box, status.getBoundingClientRect())
  ) {
    return true;
  }
  return false;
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
