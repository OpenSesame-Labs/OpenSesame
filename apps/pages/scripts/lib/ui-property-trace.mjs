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
 * The coverage in the newest state of a trace. A run stopped by its time limit
 * may end with a line that records only the stop, so the last line is not
 * always a state.
 */
function lastCoverage(trace) {
  for (const line of trace.trim().split("\n").reverse()) {
    const state = JSON.parse(line || "null")?.metadata?.snapshots?.find(
      (snapshot) => snapshot.name === "state",
    );
    if (state) return state.value?.coverage;
  }
  return undefined;
}

/** Check that exploration actually attempted each switch scenario. */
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
