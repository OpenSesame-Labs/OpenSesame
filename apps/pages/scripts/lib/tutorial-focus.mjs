/** The returned focus must be a rendered control, not the page or a hidden node. */
export function hasUsableFocus() {
  function concealed(node) {
    const style = getComputedStyle(node);
    return (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.opacity === "0" ||
      node.hidden ||
      node.hasAttribute("inert") ||
      node.getAttribute("aria-hidden") === "true"
    );
  }
  function centerHits(node) {
    const box = node.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return false;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (node.contains(hit) || hit.contains(node));
  }
  const element = document.activeElement;
  if (
    !(element instanceof HTMLElement) ||
    element === document.body ||
    element === document.documentElement ||
    !element.isConnected
  )
    return false;
  for (let node = element; node; node = node.parentElement) {
    if (concealed(node)) return false;
  }
  return centerHits(element);
}
