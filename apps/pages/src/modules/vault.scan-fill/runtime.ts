/**
 * `vault.scan-fill` — fill a new item's fields from a picture.
 *
 * It contributes one draft assist: on a new driving licence, a key that
 * reads the PDF417 barcode on the back of the card (AAMVA DL/ID) and fills
 * the fields it holds. The barcode reader (`zxing-wasm`) is imported only
 * when a picture is read, and its WebAssembly comes from this app's own
 * files.
 *
 * Egress: none. The picture is decoded on this device and is not stored.
 * Side effects: none at import.
 */

import type { CapabilityRuntime } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { createActivation } from "../activation.js";
import { ScanBarcode } from "./ScanBarcode.js";

export const CAPABILITY = "vault.scan-fill";

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    if (activation.disposed()) return activation.handle();
    activation.register("item-draft-assist", {
      id: "scan-barcode",
      order: 20,
      Suggestions: ScanBarcode,
    });
    return activation.handle();
  },
};
