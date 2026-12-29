/** @vitest-environment jsdom */
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { cleanup } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import {
  malformedBalances,
  malformedPayments,
  paymentPath,
  razorpayDraft,
  razorpayOracle,
  stripeDraft,
  stripeOracle,
} from "./native-stripe.test-support.js";

for (const draft of [stripeDraft, razorpayDraft])
  describe(draft.providerId, () => {
    const { providerId, credentials } = draft;
    const razor = providerId === "razorpay";
    if (razor) declareConnectionsTutorial();
    const stored = () =>
      readDeviceRows().find((row) => row.providerId === providerId);
    let o: Awaited<ReturnType<typeof stripeOracle>>;
    beforeEach(async () => {
      o = await (razor ? razorpayOracle() : stripeOracle());
      return async () => {
        cleanup();
        await o.close();
      };
    });
    it.each(razor ? malformedPayments : malformedBalances)(
      razor
        ? "never marks malformed HTTP200 payment inventory verified %#"
        : "does not call malformed HTTP200 balance verified %#",
      async (invalid) => {
        o.reply(invalid);
        await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
          code: "response",
          message: "Provider did not return the expected response",
        });
        expect(stored()).toBeUndefined();
      },
    );
    it.each(Object.keys(credentials))(
      razor
        ? "rejects a wrong %s at the independent native HTTPS Basic oracle"
        : "refuses a wrong entered key at the independent HTTP authorization oracle",
      async (field) => {
        const wrong = razor
          ? "incorrect-owned-credential"
          : "incorrect-owned-fixture-key";
        await expect(
          configureNativeApiConnector({
            ...draft,
            credentials: { ...credentials, [field]: wrong },
          }),
        ).rejects.toMatchObject({
          code: "authorization",
          message:
            "Provider authorization was refused; verify or replace the saved credential",
        });
        expect(o.requests).toEqual([
          {
            authorized: false,
            emptyBody: true,
            path: razor ? paymentPath : "/v1/balance",
          },
        ]);
        expect(stored()).toBeUndefined();
      },
    );
  });
