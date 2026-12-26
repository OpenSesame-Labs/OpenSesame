/**
 * `vault.scan-fill` — fill a new item's fields from a picture.
 *
 * It contributes one draft assist: a key that fills a new item from a
 * photo. On a driving licence it reads the PDF417 barcode on the back of the
 * card (AAMVA DL/ID); on a passport or an identity card, the machine-readable
 * zone; on a payment card or a bank account, the printed numbers. The readers (`zxing-wasm`, `tesseract.js`) are imported only when a
 * picture is read, and their files come from this app's own build.
 *
 * Egress: none. The picture is decoded on this device and is not stored.
 * Side effects: none at import.
 */

import type { CapabilityRuntime } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { createActivation } from "../activation.js";
import { ScanDocument } from "./ScanDocument.js";

export const CAPABILITY = "vault.scan-fill";

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    if (activation.disposed()) return activation.handle();
    activation.register("item-draft-assist", {
      id: "scan-document",
      order: 20,
      Suggestions: ScanDocument,
    });
    return activation.handle();
  },
};
