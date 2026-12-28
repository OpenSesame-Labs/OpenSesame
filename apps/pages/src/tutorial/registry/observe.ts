import {
  isMountedGuideTarget,
  observeGuideTarget,
} from "@opensesame/app-core/tutorial/registry/targets.js";

/**
 * React detaches and reattaches callback refs within one commit when their
 * options change. A disappearance must survive that commit. Wait again if
 * React already rebound the same target before the promise resumed.
 */
export const observePageTarget: typeof observeGuideTarget = async (
  id,
  event,
  signal,
  options,
) => {
  do {
    await observeGuideTarget(id, event, signal, options);
  } while (event === "disappear" && isMountedGuideTarget(id));
};
