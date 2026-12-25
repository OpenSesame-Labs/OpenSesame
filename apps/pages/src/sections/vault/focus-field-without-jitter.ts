/**
 * Focus a field that was just mounted, without the iOS caret jump.
 *
 * WebKit scrolls a focused field itself, and a second scroll in a later
 * frame fights that move. Focus stays put. One follow-up scroll, on the next
 * frame, runs only when the field is actually outside the viewport.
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
    node.scrollIntoView({ block: "nearest", behavior: "instant" });
  });
}

function outsideViewport(node: HTMLElement): boolean {
  const box = node.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  const view = node.ownerDocument.defaultView;
  if (view === null) return false;
  const height = view.innerHeight;
  const width = view.innerWidth;
  if (height <= 0 || width <= 0) return false;
  return (
    box.top < 0 || box.left < 0 || box.bottom > height || box.right > width
  );
}
