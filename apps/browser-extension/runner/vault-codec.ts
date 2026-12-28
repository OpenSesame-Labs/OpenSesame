import {
  type BoundaryValue,
  isJsonObject,
  isNumber,
  isString,
} from "@opensesame/os-domain";
import { type StandardProfile, validStandard } from "./standard-profile";
/** How the runner proves a credential works by using it (`verify_login`). */
export interface LoginProfile {
  url: string;
  usernameSelector?: string;
  passwordSelector: string;
  submitSelector: string;
  /** Present only once signed in. */
  signedInSelector: string;
  /** Present only when the site refuses the credential. */
  rejectedSelector?: string;
}

export interface VaultEntry {
  origin: string;
  username: string;
  password: string;
  /** The value before the last promotion: kept until the next one (ADR 0076 §3.5). */
  previous?: string;
  login?: LoginProfile;
  standard?: StandardProfile;
  updatedAt: number;
}

export type CandidateState = "generated" | "sealed" | "promoted" | "retired";

export interface CandidateRecord {
  submittedFor?: string;
  confirmed?: boolean;
  handle: string;
  origin: string;
  runId: string;
  value: string;
  state: CandidateState;
  createdAt: number;
}

/** What a held candidate is, without its value. */
export interface CandidateSummary {
  review?: "uncertain" | "verified";
  handle: string;
  origin: string;
  state: CandidateState;
  createdAt: number;
}

export interface RunContext {
  runId: string;
  origin: string;
}

export const CURRENT_PASSWORD = "current_password";
export const HANDLE = /^candidate:[A-Za-z0-9-]{8,64}$/;
/** Promoted candidates kept beyond this many are forgotten, oldest first. */
export const KEEP_PROMOTED = 8;

export function hasText(value: BoundaryValue): value is string {
  return isString(value) && value.length > 0;
}

function decodeProfile(value: BoundaryValue): LoginProfile | undefined {
  if (!isJsonObject(value)) return undefined;
  const { url, usernameSelector, passwordSelector, submitSelector } = value;
  const { signedInSelector, rejectedSelector } = value;
  if (
    !hasText(url) ||
    !hasText(passwordSelector) ||
    !hasText(submitSelector) ||
    !hasText(signedInSelector)
  ) {
    return undefined;
  }
  const profile: LoginProfile = {
    url,
    passwordSelector,
    submitSelector,
    signedInSelector,
  };
  if (hasText(usernameSelector)) profile.usernameSelector = usernameSelector;
  if (hasText(rejectedSelector)) profile.rejectedSelector = rejectedSelector;
  return profile;
}

export function decodeEntry(value: BoundaryValue): VaultEntry | null {
  if (!isJsonObject(value)) return null;
  const { origin, username, password, previous, login, updatedAt } = value;
  if (!hasText(origin) || !isString(username) || !hasText(password)) {
    return null;
  }
  const entry: VaultEntry = {
    origin,
    username,
    password,
    updatedAt: isNumber(updatedAt) ? updatedAt : 0,
  };
  if (hasText(previous)) entry.previous = previous;
  const profile = decodeProfile(login);
  if (profile) entry.login = profile;
  const spec = value.standard;
  if (
    !profile &&
    isJsonObject(spec) &&
    hasText(spec.change) &&
    hasText(spec.login) &&
    hasText(spec.account)
  ) {
    const standard = {
      change: spec.change,
      login: spec.login,
      account: spec.account,
    };
    if (validStandard(standard, origin)) entry.standard = standard;
  }
  return entry;
}

const STATES: readonly CandidateState[] = [
  "generated",
  "sealed",
  "promoted",
  "retired",
];

function candidateState(value: BoundaryValue): CandidateState | null {
  return STATES.find((state) => state === value) ?? null;
}

export function decodeCandidate(value: BoundaryValue): CandidateRecord | null {
  if (!isJsonObject(value)) return null;
  const { handle, origin, runId, value: secret, createdAt } = value;
  const state = candidateState(value.state);
  if (
    !hasText(handle) ||
    !HANDLE.test(handle) ||
    !hasText(origin) ||
    !hasText(runId) ||
    !hasText(secret) ||
    state === null ||
    !isNumber(createdAt)
  ) {
    return null;
  }
  const record: CandidateRecord = {
    handle,
    origin,
    runId,
    value: secret,
    state,
    createdAt,
    confirmed: value.confirmed === true,
  };
  if (isString(value.submittedFor)) record.submittedFor = value.submittedFor;
  return record;
}

/** A public key as stored: only the members a recovery recipient has. */
export function decodeJwk(value: BoundaryValue): JsonWebKey | null {
  if (!isJsonObject(value)) return null;
  const jwk: JsonWebKey = {};
  for (const member of ["kty", "n", "e", "alg"] as const) {
    const held = value[member];
    if (isString(held)) jwk[member] = held;
  }
  return jwk;
}
