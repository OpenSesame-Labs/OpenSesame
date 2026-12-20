/** A page heading or leaf that the rail can walk in document order. */
export type PageTreeLeaf = {
  id: string;
  label: string;
  href: string;
  /**
   * Full name when the directory label is shorter than the page it opens.
   * The row still prints `label`; this is the tooltip and the accessible name.
   */
  title?: string;
  /** What the entry is, for `K` and `Explain` (ADR 0229). */
  explain?: string;
  /** Keyboard preview; activation still follows `href`. */
  selectTo?: string;
  count?: number;
  dir?: boolean;
  /**
   * A hidden entry (a `config.yaml`, the vault's `trash/`): listed only while
   * the rail shows hidden items, and dimmed when it is.
   */
  hidden?: boolean;
  /**
   * Listed before the region's own sections, not after them: a directory's
   * `config.yaml` is the first thing in it, the way `ls` puts a dotfile
   * ahead of the rest.
   */
  first?: boolean;
  /** What the rail's context menu treats this row as, beyond its href. */
  kind?: "file" | "trash" | "folder" | "filter";
  /** A directory's own `config.yaml`, which its context menu can open. */
  config?: string;
  /** The tutorial target this row is, when a tutorial points at it. */
  guide?: string;
};

export type PageTreeNode = PageTreeLeaf & {
  children: PageTreeNode[];
  /** True for page subheaders, even when the region currently has no items. */
  branch: boolean;
  /**
   * True when the region lists records (an `items` source), so an empty one
   * is still a directory with "-" in it; a region of fixed panels with none
   * to name is just a place.
   */
  collection?: boolean;
};

/** One page region: a subheader, optional nested subheaders, then its items. */
export type PageTreeSource = PageTreeLeaf & {
  keepEmpty?: boolean;
  items?: readonly PageTreeLeaf[];
  sections?: readonly PageTreeSource[];
};

/** A page tablist: each tab is a subtree section in document order. */
export function pageTabTree(
  tabs: readonly (PageTreeLeaf & {
    items?: readonly PageTreeLeaf[];
    sections?: readonly PageTreeSource[];
  })[],
): PageTreeNode[] {
  return pageToTree(
    tabs.map((tab) => ({
      ...tab,
      keepEmpty: true,
    })),
  );
}

/** Turn page sections into navigable subtrees, preserving page order. */
export function pageToTree(
  sections: readonly PageTreeSource[],
): PageTreeNode[] {
  const tree: PageTreeNode[] = [];
  for (const section of sections) {
    const leaves = (section.items ?? []).map((item) => ({
      ...item,
      children: [],
      branch: false,
    }));
    const children = [
      ...leaves.filter((leaf) => leaf.first),
      ...pageToTree(section.sections ?? []),
      ...leaves.filter((leaf) => !leaf.first),
    ];
    if (children.length === 0 && !section.keepEmpty) continue;
    tree.push({
      id: section.id,
      label: section.label,
      href: section.href,
      explain: section.explain,
      selectTo: section.selectTo,
      dir: section.dir,
      count: section.count,
      config: section.config,
      guide: section.guide,
      children,
      branch: true,
      collection: section.items !== undefined,
    });
  }
  return tree;
}

/** True when `current` is this href or a more specific path under it. */
export function hrefContainsCurrent(href: string, current: string): boolean {
  if (!href) return false;
  if (current === href) return true;
  if (!current.startsWith(href)) return false;
  return "/?#&-".includes(current.charAt(href.length));
}

/** True when this node, or a descendant, is the current rail path. */
export function pageTreeContains(node: PageTreeNode, current: string): boolean {
  if (hrefContainsCurrent(node.href, current)) return true;
  return node.children.some((child) => pageTreeContains(child, current));
}

export function pageTreeLeaves(nodes: readonly PageTreeNode[]): PageTreeNode[] {
  const leaves: PageTreeNode[] = [];
  for (const node of nodes) {
    if (node.branch || node.children.length > 0)
      leaves.push(...pageTreeLeaves(node.children));
    else leaves.push(node);
  }
  return leaves;
}

/** Count item rows. Folders (tabs, headings) are not counted unless `count` says otherwise. */
export function pageTreeItemCount(node: PageTreeNode): number {
  if (node.count !== undefined) return node.count;
  if (!node.branch) return 1;
  let total = 0;
  for (const child of node.children) total += pageTreeItemCount(child);
  return total;
}

export function pageTreeItemTotal(nodes: readonly PageTreeNode[]): number {
  let total = 0;
  for (const node of nodes) total += pageTreeItemCount(node);
  return total;
}

/**
 * Keep the first `limit` leaves in the order `pageToTree` lists them — a
 * region's `first` items, then its nested subheaders, then its other items —
 * dropping empty subheaders. Items keep their relative order.
 */
export function limitPageTree(
  sections: readonly PageTreeSource[],
  limit: number,
): PageTreeSource[] {
  let remaining = limit;
  const limited: PageTreeSource[] = [];
  for (const section of sections) {
    if (remaining <= 0) break;
    const items = section.items ?? [];
    const first = items.filter((item) => item.first).slice(0, remaining);
    remaining -= first.length;
    const nested = limitPageTree(section.sections ?? [], remaining);
    remaining -= pageTreeLeaves(pageToTree(nested)).length;
    const rest = items
      .filter((item) => !item.first)
      .slice(0, Math.max(remaining, 0));
    remaining -= rest.length;
    const kept = new Set<PageTreeLeaf>([...first, ...rest]);
    const keptItems = items.filter((item) => kept.has(item));
    if (nested.length === 0 && keptItems.length === 0 && !section.keepEmpty)
      continue;
    limited.push({
      ...section,
      sections: nested.length ? nested : undefined,
      items: keptItems.length ? keptItems : undefined,
    });
  }
  return limited;
}
