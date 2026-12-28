/**
 * The relay's I/O-boundary checks: request bodies and upstream replies are
 * parsed here, once, before any handler branches on them. The same contract
 * as `@opensesame/os-domain`'s `json.ts`, which this Node code cannot import
 * (that package publishes TypeScript source).
 */

function hasPrimitiveTag(value, tag) {
  return (
    Object(value) !== value && Object.prototype.toString.call(value) === tag
  );
}

export function isString(value) {
  return hasPrimitiveTag(value, "[object String]");
}

export function isNumber(value) {
  return hasPrimitiveTag(value, "[object Number]");
}

export function isFunction(value) {
  return (
    Object.prototype.toString.call(value) === "[object Function]" ||
    Object.prototype.toString.call(value) === "[object AsyncFunction]"
  );
}

/** A plain JSON object: not null, not an array, not a function. */
export function isJsonObject(value) {
  return (
    value !== null &&
    Object(value) === value &&
    !Array.isArray(value) &&
    !isFunction(value)
  );
}

/** A JSON object field, or `{}` when the value is not one. */
export function objectOr(value) {
  return isJsonObject(value) ? value : {};
}

/** A string field, or `undefined` when the value is not one. */
export function readString(value) {
  return isString(value) ? value : undefined;
}

const actions = new Set([
  "start",
  "navigate",
  "click",
  "error",
  "rejection",
  "visible",
  "hidden",
  "slow",
]);
const screens = new Set(["vault", "item", "settings", "other"]);
export const timelineLifetime = 30 * 60_000;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A time in whole tenths of a second, from zero to `max` milliseconds. */
function isCoarseTime(value, max) {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max &&
    value % 100 === 0
  );
}

export function validTimelineEvent(event) {
  if (!isJsonObject(event)) return false;
  const { session, sequence, elapsed, screen, action, ready } = event;
  if (
    !isString(session) ||
    !uuid.test(session) ||
    !Number.isInteger(sequence) ||
    sequence < 0 ||
    sequence >= 500 ||
    !isCoarseTime(elapsed, timelineLifetime) ||
    !screens.has(screen) ||
    !actions.has(action)
  )
    return false;
  if (action === "start")
    return (
      Object.keys(event).length === 6 &&
      sequence === 0 &&
      isCoarseTime(ready, 60000)
    );
  return Object.keys(event).length === 5 && ready === undefined;
}
