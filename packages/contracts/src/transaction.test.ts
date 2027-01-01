import { describe, expect, it } from "vitest";
import {
  MonetaryAmountSchema,
  PaymentInitiationDetailSchema,
  TransactionDisplaySchema,
  TransactionPayeeSchema,
} from "./transaction.js";

/**
 * Swarm D — positive transaction/display contracts (ADR 0086 §6).
 *
 * os-domain's card-data guard refuses by deny-list; these schemas refuse by
 * omission. The two are complements, and this suite pins the positive half:
 * an amount is a bounded decimal string, a payee and an amount carry nothing
 * but their named fields, and the approval display cannot render a field that
 * was never part of what gets hashed.
 */

const payment = {
  amount: { currency: "USD", value: "143.72" },
  payee: { display_name: "Vendor" },
};
const dollar = { currency: "USD", value: "1.00" };
const pan = "4111111111111111";
type AmountInput = {
  currency?: string;
  value?: string | number;
  pan?: string;
};
const acceptsAmount = (fields: AmountInput) =>
  MonetaryAmountSchema.safeParse({ ...dollar, ...fields }).success;

describe("MonetaryAmountSchema", () => {
  it("accepts a bounded decimal string with an ISO currency", () => {
    expect(acceptsAmount(payment.amount)).toBe(true);
  });

  it("refuses a numeric amount that cannot round-trip", () => {
    expect(acceptsAmount({ value: 143.72 })).toBe(false);
  });

  const badValues = ["", "-1", "1.234567", "1e3", "143,72", "abc"];
  for (const value of badValues) {
    it(`refuses the value ${JSON.stringify(value)}`, () => {
      expect(acceptsAmount({ value })).toBe(false);
    });
  }

  for (const currency of ["usd", "US", "USDT", ""]) {
    it(`refuses the currency ${JSON.stringify(currency)}`, () => {
      expect(acceptsAmount({ currency })).toBe(false);
    });
  }

  it("refuses an extra member where a PAN could hide", () => {
    expect(acceptsAmount({ pan })).toBe(false);
  });
});

describe("TransactionPayeeSchema", () => {
  it("accepts a bounded display name", () => {
    expect(TransactionPayeeSchema.safeParse(payment.payee).success).toBe(true);
  });

  it("refuses an empty or over-long name and any extra member", () => {
    for (const payee of [
      { display_name: "" },
      { display_name: "V".repeat(141) },
      { display_name: "V", cardNumber: pan },
    ]) {
      expect(TransactionPayeeSchema.safeParse(payee).success).toBe(false);
    }
  });
});

describe("PaymentInitiationDetailSchema", () => {
  it("accepts a well-formed instruction and keeps RFC 9396 extensions", () => {
    const parsed = PaymentInitiationDetailSchema.parse({
      type: "payment_initiation",
      ...payment,
      locations: ["https://bank.example"],
    });
    expect(parsed.type).toBe("payment_initiation");
    // The detail stays open so the digest covers extension members.
    expect("locations" in parsed).toBe(true);
  });

  it("refuses a wrong type or a malformed amount", () => {
    for (const [type, currency] of [
      ["claim_resource", "USD"],
      ["payment_initiation", "usd"],
    ] as const) {
      const detail = {
        type,
        amount: { ...dollar, currency },
        payee: { display_name: "V" },
      };
      expect(PaymentInitiationDetailSchema.safeParse(detail).success).toBe(
        false,
      );
    }
  });
});

describe("TransactionDisplaySchema", () => {
  const bindingMessage = "Pay 143.72 USD to Vendor";
  const operationDigest = `sha256:${"a".repeat(64)}`;
  for (const [name, display, valid] of [
    [
      "accepts a bound display with an amount and payee",
      { bindingMessage, ...payment },
      true,
    ],
    [
      "accepts a non-payment display with no amount",
      { bindingMessage: "read on conn_1" },
      true,
    ],
    [
      "refuses a display carrying a field that never gets hashed",
      { bindingMessage, extraCallToAction: "click here" },
      false,
    ],
  ] as const) {
    it(name, () => {
      const result = TransactionDisplaySchema.safeParse({
        ...display,
        operationDigest,
      });
      expect(result.success).toBe(valid);
    });
  }
});
