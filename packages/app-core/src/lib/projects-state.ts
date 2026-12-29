import {
  type BoundaryValue,
  isJsonObject,
  isString,
} from "@opensesame/os-domain";

/**
 * The projects list as data: its shape and the one parser every stored copy
 * (a tomb's sealed view, a legacy plaintext record) goes through. Split from
 * `projects.ts` for the module budget (ADR 0093).
 */

import { isGuestVaultId } from "./guest-vault-id.js";
import { kvGet } from "./kv.js";

export const PERSONAL_PROJECT_ID = "personal";

export type PagesProjectKind = "personal" | "standard";

export type PagesProject = {
  id: string;
  name: string;
  kind: PagesProjectKind;
  createdAt: string;
};

type VaultAlias = { owner: string; name: string };

export type ProjectsState = {
  v: 1;
  projects: PagesProject[];
  /** Private to this sealed device view. Never copied into a new tomb. */
  aliases?: VaultAlias[];
  activeId: string;
};

export function personalProject(): PagesProject {
  return {
    id: PERSONAL_PROJECT_ID,
    name: "Personal",
    kind: "personal",
    createdAt: new Date(0).toISOString(),
  };
}

function defaultState(): ProjectsState {
  return { v: 1, projects: [personalProject()], activeId: PERSONAL_PROJECT_ID };
}

/** The named vaults of a stored list. Guest vaults are listed separately. */
function storedProjects(raw: BoundaryValue): PagesProject[] {
  const projects: PagesProject[] = [];
  if (!Array.isArray(raw)) return projects;
  for (const entry of raw) {
    if (!isJsonObject(entry) || !isString(entry.id) || !isString(entry.name))
      continue;
    const { id, name } = entry;
    if (isGuestVaultId(id) || id === "guest-scratch") continue;
    projects.push({
      id,
      name,
      kind: id === PERSONAL_PROJECT_ID ? "personal" : "standard",
      createdAt: isString(entry.createdAt)
        ? entry.createdAt
        : new Date(0).toISOString(),
    });
  }
  return projects;
}

function storedAliases(raw: readonly BoundaryValue[]): VaultAlias[] {
  const aliases: VaultAlias[] = [];
  for (const alias of raw) {
    if (isJsonObject(alias) && isString(alias.owner) && isString(alias.name))
      aliases.push({ owner: alias.owner, name: alias.name });
  }
  return aliases;
}

export function sanitize(raw: BoundaryValue): ProjectsState {
  if (!isJsonObject(raw)) return defaultState();
  // The personal project always exists and always comes first.
  const withoutPersonal = storedProjects(raw.projects).filter(
    (project) => project.id !== PERSONAL_PROJECT_ID,
  );
  const state: ProjectsState = {
    v: 1,
    projects: [personalProject(), ...withoutPersonal],
    activeId: isString(raw.activeId) ? raw.activeId : PERSONAL_PROJECT_ID,
  };
  if (Array.isArray(raw.aliases)) state.aliases = storedAliases(raw.aliases);
  if (!state.projects.some((project) => project.id === state.activeId)) {
    state.activeId = PERSONAL_PROJECT_ID;
  }
  return state;
}

/** `next`, with names and dates from `previous` where `next` only has ids. */
export function withKnownNames(
  next: ProjectsState,
  previous: ProjectsState,
): ProjectsState {
  const known = new Map(
    previous.projects
      .filter((project) => project.name !== project.id)
      .map((project) => [project.id, project] as const),
  );
  return {
    ...next,
    projects: next.projects.map((project) => {
      const seen = known.get(project.id);
      return seen && project.name === project.id
        ? { ...project, name: seen.name, createdAt: seen.createdAt }
        : project;
    }),
  };
}

/**
 * The list after unlock: the vaults on this device (`boot`), in the order
 * the sealed view recorded them, then any it never knew, named where it can.
 */
export function onDeviceView(
  boot: ProjectsState,
  sealed: ProjectsState,
): ProjectsState {
  const present = new Set(boot.projects.map((project) => project.id));
  const kept = sealed.projects.filter((project) => present.has(project.id));
  const known = new Set(kept.map((project) => project.id));
  const rest = withKnownNames(
    { ...boot, projects: boot.projects.filter((p) => !known.has(p.id)) },
    sealed,
  );
  const view = { ...boot, projects: [...kept, ...rest.projects] };
  if (sealed.aliases) view.aliases = sealed.aliases;
  return view;
}

/**
 * Base KV keys that are stored once per project rather than per device.
 * The vault header/body/prefs left this list for tomb paths (ADR 0063);
 * lockout counters stay plaintext at their scoped key by design.
 */
export const PROJECT_SCOPED_KEYS = [
  "vault.attempts.v1",
  "site-broker.consents.v1",
  "site-broker.policy.v1",
] as const;

/** Legacy flat vault keys — hydrated only so the tomb migration can move them. */
export const LEGACY_VAULT_KEYS = [
  "vault.header.v1",
  "vault.body.v1",
  "vault.prefs.v1", // gitleaks:allow -- storage key, not a credential
] as const;

/**
 * Boot record key — plaintext `{ v: 1, activeId }`. The active tomb pointer
 * is a tomb name, and tomb names are not secrets (ADR 0063).
 */
export const PROJECTS_KEY = "projects.v1";

export type BootRecord = { v: 1; activeId: string };

/** The plaintext boot pointer — just the active tomb name. */
export function readBootActiveId(): string {
  const raw = kvGet(PROJECTS_KEY);
  if (!raw) return PERSONAL_PROJECT_ID;
  try {
    const parsed: BoundaryValue = JSON.parse(raw);
    if (isJsonObject(parsed) && isString(parsed.activeId)) {
      return parsed.activeId;
    }
  } catch {
    /* fall through to personal */
  }
  return PERSONAL_PROJECT_ID;
}
