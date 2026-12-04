// Static checks for GitHub Actions workflow security. Hermetic: reads the
// checked-in YAML only. Used by workflow-security.test.mjs (npm run quality).
//
// What each check defends is recorded in docs/security/actions-security.md.
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";
import { isJsonObject, isString } from "./json-boundary.mjs";

/**
 * Expression contexts an outsider can fill with arbitrary text. Interpolating
 * one into a shell or script body lets that text run as code; it must reach
 * the step through `env:` instead.
 */
const UNTRUSTED_CONTEXTS = [
  /github\.event\.(issue|pull_request|discussion)\.(title|body)\b/,
  /github\.event\.(comment|review|review_comment|discussion_comment)\.body\b/,
  /github\.event\.pages\b.*\.page_name\b/,
  /github\.event\.(commits\b.*|head_commit)\.(message|author\.(email|name))\b/,
  /github\.event\.pull_request\.head\.(ref|label|repo\.default_branch)\b/,
  /github\.event\.workflow_run\.(head_branch|display_title|head_commit\b|pull_requests\b)/,
  /github\.head_ref\b/,
  /github\.ref_name\b/,
  /(^|[^.\w])(github\.event\.)?inputs\./,
];

const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g;

/** Every `${{ }}` expression in `text` that reads an untrusted context. */
export function untrustedInterpolations(text) {
  const found = [];
  for (const match of String(text).matchAll(EXPRESSION)) {
    const expression = match[1].trim();
    if (UNTRUSTED_CONTEXTS.some((context) => context.test(expression)))
      found.push(expression);
  }
  return found;
}

function stepBodies(steps, where) {
  const bodies = [];
  for (const [index, step] of (steps ?? []).entries()) {
    const label = `${where} step ${step?.name ?? step?.id ?? index + 1}`;
    for (const text of [step?.run, step?.with?.script])
      if (isString(text)) bodies.push({ where: label, text });
  }
  return bodies;
}

/** Shell and script bodies of a workflow or composite action document. */
export function executableBodies(doc) {
  const bodies = stepBodies(doc?.runs?.steps, "action");
  for (const [id, job] of Object.entries(doc?.jobs ?? {}))
    bodies.push(...stepBodies(job?.steps, `job ${id}`));
  return bodies;
}

// YAML 1.1 parsers read a bare `on` key as boolean true; `yaml` keeps "on".
function triggerMap(doc) {
  const on = doc?.on ?? doc?.true;
  if (isString(on)) return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((e) => [e, null]));
  return on ?? {};
}

function triggerFindings(doc) {
  const findings = [];
  const triggers = triggerMap(doc);
  if ("pull_request_target" in triggers)
    findings.push("uses the privileged pull_request_target trigger");
  if ("workflow_run" in triggers && !triggers.workflow_run?.branches?.length)
    findings.push("workflow_run has no branches filter");
  return findings;
}

function permissionFindings(doc) {
  const findings = [];
  const top = doc?.permissions;
  if (!isJsonObject(top) || Object.keys(top).length > 0)
    findings.push("workflow-level permissions must be exactly {}");
  for (const [id, job] of Object.entries(doc?.jobs ?? {})) {
    if (job?.permissions === undefined)
      findings.push(`job ${id} declares no permissions`);
    if (isString(job?.permissions))
      findings.push(`job ${id} uses the blanket ${job.permissions} grant`);
  }
  return findings;
}

function injectionFindings(doc) {
  const findings = [];
  for (const body of executableBodies(doc))
    for (const expression of untrustedInterpolations(body.text))
      findings.push(`${body.where} interpolates untrusted ${expression}`);
  return findings;
}

/** Events that start CI once a pull request is ready for review, and no earlier. */
const PULL_REQUEST_TYPES = [
  "opened",
  "synchronize",
  "reopened",
  "ready_for_review",
];

const DRAFT_IS_FALSE = "github.event.pull_request.draft == false";

function exactPullRequestTypes(types) {
  return (
    Array.isArray(types) &&
    types.length === PULL_REQUEST_TYPES.length &&
    PULL_REQUEST_TYPES.every((type, index) => types[index] === type)
  );
}

function eventExclusion(event) {
  return `github.event_name != '${event}'`;
}

/** Collapse whitespace and unwrap a whole-condition `${{ }}`. */
function normalizeCondition(condition) {
  let text = String(condition ?? "")
    .trim()
    .replaceAll(/\s+/g, " ");
  for (;;) {
    const wrapped = text.match(/^\$\{\{\s*(.*?)\s*}}$/);
    if (!wrapped) return text;
    text = wrapped[1].trim().replaceAll(/\s+/g, " ");
  }
}

/** GitHub Actions escapes a quote by doubling it; backslash is not an escape. */
function advanceQuoted(expression, start, quoteChar) {
  for (let index = start + 1; index < expression.length; index++) {
    if (expression[index] !== quoteChar) continue;
    if (expression[index + 1] === quoteChar) {
      index++;
      continue;
    }
    return index;
  }
  return -1;
}

function expressionQuotesClosed(expression) {
  for (let index = 0; index < expression.length; index++) {
    const char = expression[index];
    if (char !== "'" && char !== '"') continue;
    const close = advanceQuoted(expression, index, char);
    if (close < 0) return false;
    index = close;
  }
  return true;
}

function matchingParen(text) {
  if (!expressionQuotesClosed(text)) return -1;
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "'" || char === '"') {
      const close = advanceQuoted(text, index, char);
      if (close < 0) return -1;
      index = close;
      continue;
    }
    if (char === "(") depth++;
    else if (char === ")") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function stripWrappingParens(expression) {
  let text = expression.trim();
  for (;;) {
    if (!text.startsWith("(")) return text;
    const close = matchingParen(text);
    if (close !== text.length - 1) return text;
    text = text.slice(1, -1).trim();
  }
}

/** Split on `&&` or `||` that is outside parentheses and quotes. */
function splitTopLevel(expression, operator) {
  if (!expressionQuotesClosed(expression)) return [];
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < expression.length; index++) {
    const char = expression[index];
    if (char === "'" || char === '"') {
      const close = advanceQuoted(expression, index, char);
      if (close < 0) return [];
      index = close;
      continue;
    }
    if (char === "(") {
      depth++;
      continue;
    }
    if (char === ")") {
      if (depth > 0) depth--;
      continue;
    }
    if (depth === 0 && expression.startsWith(operator, index)) {
      parts.push(expression.slice(start, index).trim());
      index += operator.length - 1;
      start = index + 1;
    }
  }
  parts.push(expression.slice(start).trim());
  return parts;
}

function isNegated(expression) {
  const text = expression.trim();
  return text.startsWith("!") && !text.startsWith("!=");
}

function isSingleEventExclusion(expression, event) {
  if (isNegated(expression)) return false;
  const clause = stripWrappingParens(expression);
  return !isNegated(clause) && clause === eventExclusion(event);
}

/**
 * Conjunction of only `github.event_name != '<event>'` clauses that covers
 * every triggering event. Extra exclusions of the other pull-request event
 * are allowed. Any other clause is not, so `(exclusion && foo) || draft == false`
 * cannot pretend to be event-safe.
 */
function isPureEventExclusion(expression, events) {
  if (isNegated(expression)) return false;
  const inner = stripWrappingParens(expression);
  if (isNegated(inner)) return false;
  const parts = splitTopLevel(inner, "&&");
  if (parts.length === 0 || parts.some((part) => part === "")) return false;
  const excluded = new Set();
  for (const part of parts) {
    if (isNegated(part)) return false;
    const clause = stripWrappingParens(part);
    const match =
      /^github\.event_name != '(pull_request|pull_request_target)'$/.exec(
        clause,
      );
    if (!match) return false;
    excluded.add(match[1]);
  }
  return events.every((event) => excluded.has(event));
}

function isDraftFalse(expression) {
  if (isNegated(expression)) return false;
  const clause = stripWrappingParens(expression);
  return !isNegated(clause) && clause === DRAFT_IS_FALSE;
}

/**
 * The event-safe guard: exclusions of every triggering event, then
 * `|| github.event.pull_request.draft == false`. For `pull_request` that is
 * `github.event_name != 'pull_request' || github.event.pull_request.draft == false`.
 * For both events the exclusion side is the conjunction of both inequalities.
 */
function isDraftGuardExpression(expression, events) {
  if (isNegated(expression)) return false;
  const inner = stripWrappingParens(expression);
  if (isNegated(inner)) return false;
  const disjuncts = splitTopLevel(inner, "||");
  if (disjuncts.length !== 2) return false;
  return (
    isPureEventExclusion(disjuncts[0], events) && isDraftFalse(disjuncts[1])
  );
}

/**
 * Conservative: `== '<event>'` in a disjunct with no draft-false check can be
 * true on a draft of that event (`guard || github.event_name == 'pull_request'`).
 */
function disjunctCanRunOnDraft(disjunct, events) {
  if (disjunct.includes(DRAFT_IS_FALSE)) return false;
  return events.some(
    (event) =>
      disjunct.includes(`== '${event}'`) ||
      disjunct.includes(`== "${event}"`),
  );
}

/** True when this top-level `||` alternative is false on a draft of `events`. */
function disjunctBlocksDraft(disjunct, events) {
  if (disjunct === "" || isNegated(disjunct)) return false;
  if (disjunctCanRunOnDraft(disjunct, events)) return false;
  const conjuncts = splitTopLevel(disjunct, "&&");
  if (
    events.every((event) =>
      conjuncts.some((part) => isSingleEventExclusion(part, event)),
    )
  )
    return true;
  return conjuncts.some((part) => isDraftGuardExpression(part, events));
}

/**
 * True when a draft of every event in `events` cannot run the job.
 * `events` is the subset of `pull_request` and `pull_request_target` the
 * workflow triggers on. A substring match is not acceptance: the guard has to
 * be the whole condition or its own non-negated `&&` conjunct, and it cannot
 * sit beside a top-level `||` alternative that a draft can satisfy.
 * `github.event_name != 'pull_request'` does not cover `pull_request_target`,
 * whose event name is `pull_request_target`.
 */
function guardedAgainstDraftPullRequest(condition, events) {
  const required = ["pull_request", "pull_request_target"].filter((name) =>
    events.includes(name),
  );
  if (required.length === 0) return false;
  const expression = normalizeCondition(condition);
  if (expression === "" || !expressionQuotesClosed(expression)) return false;
  if (isDraftGuardExpression(expression, required)) return true;
  return splitTopLevel(expression, "||").every((disjunct) =>
    disjunctBlocksDraft(disjunct, required),
  );
}

/**
 * Draft pull requests must not run CI. A workflow on `pull_request` or
 * `pull_request_target` lists exactly the four review types. Every job
 * carries an event-safe draft guard for each of those triggers, or its `if`
 * never runs on them.
 */
export function pullRequestDraftGuardFindings(doc) {
  const findings = [];
  const triggers = triggerMap(doc);
  const events = ["pull_request", "pull_request_target"].filter(
    (name) => name in triggers,
  );
  if (events.length === 0) return findings;
  for (const name of events) {
    const config = triggers[name];
    const types = isJsonObject(config) ? config.types : undefined;
    if (!exactPullRequestTypes(types))
      findings.push(
        `${name} types must be exactly [opened, synchronize, reopened, ready_for_review]`,
      );
  }
  for (const [id, job] of Object.entries(doc?.jobs ?? {})) {
    const condition = isString(job?.if) ? job.if : "";
    if (!guardedAgainstDraftPullRequest(condition, events))
      findings.push(`job ${id} is missing the pull request draft guard`);
  }
  return findings;
}

/** Findings for one workflow document; an empty list means it conforms. */
export function workflowFindings(doc) {
  return [
    ...triggerFindings(doc),
    ...permissionFindings(doc),
    ...injectionFindings(doc),
    ...pullRequestDraftGuardFindings(doc),
  ];
}

/** External `uses:` references that are not pinned to a full commit SHA. */
export function unpinnedUses(text) {
  const unpinned = [];
  for (const match of String(text).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
    const reference = match[1];
    if (reference.startsWith("./")) continue;
    if (!/^[\w./-]+@[a-f0-9]{40}$/.test(reference)) unpinned.push(reference);
  }
  return unpinned;
}

/**
 * The full path of every external action or reusable workflow referenced,
 * without its ref: `owner/repo` or `owner/repo/subdirectory`.
 */
export function externalActionPaths(text) {
  const paths = new Set();
  for (const match of String(text).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
    if (match[1].startsWith("./")) continue;
    paths.add(match[1].split("@")[0]);
  }
  return [...paths].sort();
}

function readIfPresent(url) {
  try {
    return readFileSync(url, "utf8");
  } catch {
    return undefined;
  }
}

/** Parsed workflow and composite-action files under `.github/`. */
export function loadActionsFiles(root) {
  const files = [];
  const workflows = new URL(".github/workflows/", root);
  for (const name of readdirSync(workflows).sort()) {
    if (!/\.ya?ml$/.test(name)) continue;
    const text = readFileSync(new URL(name, workflows), "utf8");
    files.push({ kind: "workflow", name, text, doc: parse(text) });
  }
  const actions = new URL(".github/actions/", root);
  for (const entry of readdirSync(actions, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const file of ["action.yml", "action.yaml"]) {
      const text = readIfPresent(new URL(`${entry.name}/${file}`, actions));
      if (text === undefined) continue;
      const name = `${entry.name}/${file}`;
      files.push({ kind: "action", name, text, doc: parse(text) });
    }
  }
  return files;
}
