// Semantic checks for pull_request draft guards. Hermetic: YAML only.
import { isJsonObject, isString } from "./json-boundary.mjs";

/** Events that may start or update CI on a pull request. */
export const PULL_REQUEST_CI_TYPES = [
  "opened",
  "synchronize",
  "reopened",
  "ready_for_review",
  "converted_to_draft",
];

export const PULL_REQUEST_TYPES_ERROR =
  "pull_request types must be exactly [opened, synchronize, reopened, ready_for_review, converted_to_draft]";

const DRAFT_IS_FALSE = "github.event.pull_request.draft == false";

function exactPullRequestTypes(types) {
  return (
    Array.isArray(types) &&
    types.length === PULL_REQUEST_CI_TYPES.length &&
    PULL_REQUEST_CI_TYPES.every((type, index) => types[index] === type)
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

function disjunctCanRunOnDraft(disjunct, events) {
  if (disjunct.includes(DRAFT_IS_FALSE)) return false;
  return events.some(
    (event) =>
      disjunct.includes(`== '${event}'`) || disjunct.includes(`== "${event}"`),
  );
}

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

export function guardedAgainstDraftPullRequest(condition, events) {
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

const DRAFT_FAIL_MESSAGE = "draft or missing draft admission";

/** Required-check reporters fail on drafts before checkout or other PR code. */
function isDraftFailReporter(job) {
  const condition = normalizeCondition(isString(job?.if) ? job.if : "");
  if (condition !== "always()") return false;
  const steps = job?.steps ?? [];
  if (steps.length === 0) return false;
  const first = steps[0];
  if (!isString(first?.run) || !first.run.includes(DRAFT_FAIL_MESSAGE))
    return false;
  const firstIf = normalizeCondition(isString(first?.if) ? first.if : "");
  if (!firstIf.includes("github.event.pull_request.draft == true"))
    return false;
  for (const step of steps.slice(1)) {
    if (!isString(step?.uses) && !isString(step?.run)) continue;
    const stepIf = normalizeCondition(isString(step?.if) ? step.if : "");
    if (stepIf === "" || !stepIf.includes(DRAFT_IS_FALSE)) return false;
  }
  return true;
}

function triggerMap(doc) {
  const on = doc?.on ?? doc?.true;
  if (isString(on)) return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((e) => [e, null]));
  return on ?? {};
}

/**
 * Draft pull requests must not run CI suites. Workflows list the enforced pull
 * request activity types. Jobs either skip on drafts or are reporters that fail.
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
        `${name} types must be exactly [opened, synchronize, reopened, ready_for_review, converted_to_draft]`,
      );
  }
  for (const [id, job] of Object.entries(doc?.jobs ?? {})) {
    if (isDraftFailReporter(job)) continue;
    const condition = isString(job?.if) ? job.if : "";
    if (!guardedAgainstDraftPullRequest(condition, events))
      findings.push(`job ${id} is missing the pull request draft guard`);
  }
  return findings;
}
