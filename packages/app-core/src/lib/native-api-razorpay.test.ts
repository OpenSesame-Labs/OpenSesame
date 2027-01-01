import { describe, expect, it } from "vitest";
import { connectPlan } from "./connect-plan.js";
import { nativeApiVerificationRequest } from "./native-api-auth.js";
import { projectNativeRazorpayPayments } from "./native-api-razorpay.js";
import { nativeApiTarget } from "./native-api-target.js";
import { paymentFixture } from "./native-payment.test-support.js";

const { preset, plan, basicChanges } = paymentFixture("razorpay");

const { verify } = preset;
const request = (patch: Partial<typeof verify>) => ({
  verify: { ...verify, ...patch },
});
const changes = {
  missing: null,
  write: request({ method: "POST" }),
  host: request({ url: verify.url.replace("api.razorpay.com", "other.test") }),
  path: request({ url: "https://api.razorpay.com/v1/refunds?count=20&skip=0" }),
  count: request({ url: verify.url.replace("count=20", "count=100") }),
  expand: request({ url: `${verify.url}&expand[]=card` }),
  body: request({ body: "{}" }),
  headers: request({ headers: { "X-Razorpay-Account": "another-account" } }),
  scheme: { basic: undefined, header: "Authorization", scheme: "Bearer" },
  ...basicChanges("{key_secret}", "other_secret"),
  variant: { credential_variants: [{ id: "other", label: "Other", verify }] },
  tenant: {
    template_params: [
      { name: "account", label: "Account", placeholder: "", secret: false },
    ],
  },
  origin: { service_urls: ["https://other.test"] },
};
describe("Razorpay native readonly contract", () => {
  it("admits one fixed Basic request with a separate required secret and no MCP/write fallback", () => {
    expect(connectPlan("razorpay")?.refused).toBe(false);
    expect(
      plan(preset).methods.map((method: { kind: string }) => method.kind),
    ).toEqual(["api-key"]);
    const request = nativeApiVerificationRequest(
      nativeApiTarget("razorpay", {}),
      { api_key: "owned-key-id", key_secret: "owned-key-secret" },
    );
    expect(String(request.url)).toBe(
      "https://api.razorpay.com/v1/payments?count=20&skip=0",
    );
    expect(request.method).toBe("GET");
    expect(request.body).toBeUndefined();
    expect([...request.headers]).toEqual([
      ["authorization", `Basic ${btoa("owned-key-id:owned-key-secret")}`],
    ]);
  });
  it.each(Object.entries(changes))(
    "does not admit changed Razorpay authority: %s",
    (_, patch) => {
      const result = plan(
        patch === null ? null : structuredClone({ ...preset, ...patch }),
      );
      expect(result.refused).toBe(true);
      expect(result.methods).toEqual([]);
    },
  );
  it("accepts an empty bounded collection, strips unknown private fields and preserves exact minor units", () => {
    expect(
      projectNativeRazorpayPayments({
        entity: "collection",
        count: 0,
        items: [],
      }).items,
    ).toEqual([]);
    expect(
      projectNativeRazorpayPayments({
        entity: "collection",
        count: 1,
        items: [
          {
            entity: "payment",
            id: "pay_safe",
            status: "refunded",
            currency: "INR",
            amount: Number.MAX_SAFE_INTEGER,
            email: "private@example.test",
            card: { number: "not-retained" },
          },
        ],
      }),
    ).toEqual({
      label: "Showing 1 payments from first page; amounts in minor units",
      items: [
        {
          id: "pay_safe",
          label: `pay_safe — refunded (INR ${Number.MAX_SAFE_INTEGER} minor units)`,
        },
      ],
    });
  });
});
