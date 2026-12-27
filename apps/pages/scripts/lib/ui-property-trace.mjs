/** A failed or empty run is never evidence of an explored behavior. */
export function checkExploration(result, target, width, mutant) {
  if (mutant) {
    if (result.code === 0 || !result.sawViolation) {
      throw new Error(`The ${target} mutation was not detected`);
    }
  } else if (result.code !== 0 || !result.sawClick) {
    throw new Error(`Bombadil failed for ${target} at ${width}px`);
  }
}

/**
 * The counts of the last state the trace recorded. A run stopped by its time
 * limit in the middle of an action ends with a line that holds no state.
 */
function lastCoverage(trace) {
  for (const line of trace.trim().split("\n").reverse()) {
    const coverage = JSON.parse(line || "null")?.metadata?.snapshots?.find(
      (snapshot) => snapshot.name === "state",
    )?.value?.coverage;
    if (coverage) return coverage;
  }
  return undefined;
}

/** Check that exploration actually attempted each scenario. */
function checkCoverage(trace, scenarios, label) {
  const coverage = lastCoverage(trace);
  for (const scenario of scenarios) {
    if (!Number.isInteger(coverage?.[scenario]) || coverage[scenario] < 1) {
      throw new Error(`Bombadil did not exercise ${scenario} ${label}`);
    }
  }
  return coverage;
}

export function switchCoverage(trace) {
  return checkCoverage(
    trace,
    ["accepted", "rejected", "disabled"],
    "switch attempts",
  );
}

export function tabsCoverage(trace) {
  return checkCoverage(trace, ["left", "right", "home", "end"], "tab keys");
}
