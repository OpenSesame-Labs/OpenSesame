import type { GuideTargetId } from "@opensesame/guide-lang";
import type { ReactNode } from "react";

export type WorkspaceRow = {
  id: string;
  label: string;
  extension?: string;
  to?: string;
  onOpen?: () => void;
  actions?: ReactNode;
  /** False for an add-on that stays in the list and out of the count. */
  counted?: boolean;
};

/** Rows that belong to the section count. An omitted flag counts. */
export function countedWorkspaceRows(
  rows: readonly WorkspaceRow[],
): WorkspaceRow[] {
  return rows.filter((row) => row.counted !== false);
}

export type RecordWorkspaceProps = {
  section: string;
  title: string;
  rootPath: string;
  listPath: string;
  rows: WorkspaceRow[];
  selectedId: string | null;
  commands?: ReactNode;
  createGuide?: GuideTargetId;
  children?: ReactNode;
  status?: ReactNode;
  listHeader?: ReactNode;
  detailOpen?: boolean;
  emptyMessage?: string;
};

/** "1 provider", "2 providers". `People` is the one heading with no final s. */
export function countOf(count: number, title: string): string {
  const many = title.toLowerCase();
  if (count !== 1) return `${count} ${many}`;
  if (many === "people") return "1 person";
  return `1 ${many
    .replace(/ies$/, "y")
    .replace(/(ss|ch|sh|x)es$/, "$1")
    .replace(/([^s])s$/, "$1")}`;
}
