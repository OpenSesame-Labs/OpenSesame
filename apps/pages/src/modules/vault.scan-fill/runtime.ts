/**
 * `vault.scan-fill` — on-device OCR for scan-to-fill.
 *
 * This module registers nothing. The item editor calls `loadScanFillApi`,
 * which imports the recognizer and the pipeline. The recognizer's dynamic
 * import is the only place the OCR package enters the graph.
 *
 * Egress: none. Recognition reads the language file shipped with this app.
 * Side effects: none at import.
 */

import type { CapabilityRuntime } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { createActivation } from "../activation.js";

export const CAPABILITY = "vault.scan-fill";

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    return createActivation(ctx, CAPABILITY).handle();
  },
};

/** The recognizer and the pipeline, loaded when a scan starts. */
export async function loadScanFillApi() {
  const [ocr, pipeline] = await Promise.all([
    import("./ocr-runtime.js"),
    import("@opensesame/app-core/lib/vault/scan-fill/index.js"),
  ]);
  return {
    loadOcrEngine: ocr.loadOcrEngine,
    runScanFillPipeline: pipeline.runScanFillPipeline,
  };
}
