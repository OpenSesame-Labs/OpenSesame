import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import {
  SHOP_PASSWORD,
  SHOP_PWNED_RANGE_PREFIX,
} from "./capture-sync-evidence-shop-fixture.mjs";

test("shop pwned range prefix matches SHA-1 k-anonymity convention", () => {
  const prefix = createHash("sha1")
    .update(SHOP_PASSWORD)
    .digest("hex")
    .toUpperCase()
    .slice(0, 5);
  expect(prefix).toBe(SHOP_PWNED_RANGE_PREFIX);
});
