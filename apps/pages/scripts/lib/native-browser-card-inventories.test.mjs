/** @vitest-environment node */
import { CONNECT_PLAN_JSON } from "@opensesame/app-core/lib/connect-presets.generated.js";
import { projectNativeLithicCards } from "@opensesame/app-core/lib/native-api-lithic.js";
import { projectNativePrivacyCards } from "@opensesame/app-core/lib/native-api-privacy.js";
import { describe, expect, it } from "vitest";
import { nativeApiFixture } from "./native-browser-provider-fixtures.mjs";

const plans = CONNECT_PLAN_JSON.map((text) => JSON.parse(text));

describe.each([
  {
    id: "lithic",
    project: projectNativeLithicCards,
    scheme: null,
    headers: { "api-version": "2026-07-01" },
    query: "page_size=20",
  },
  {
    id: "privacy",
    project: projectNativePrivacyCards,
    scheme: "api-key",
    headers: {},
    query: "page=1&page_size=20",
  },
])("$id card inventory", ({ id, project, scheme, headers, query }) => {
  const plan = plans.find((row) => row.id === id);
  it.each(["sandbox", "production"])(
    "aligns the actual generated %s credential and resource fixture",
    (environment) => {
      expect(plan.refused).toBe(false);
      expect(plan.methods.map((method) => method.kind)).toEqual(["api-key"]);
      const fixture = nativeApiFixture(plan, environment);
      expect(fixture.parameters).toEqual({ credential_variant: environment });
      expect(fixture.preset.auth).toEqual({
        kind: "header",
        header: "Authorization",
        scheme,
        valueTemplate: null,
      });
      expect(fixture.preset.verify).toMatchObject({
        method: "GET",
        url: `https://${environment === "sandbox" ? "sandbox" : "api"}.${id}.com/v1/cards?${query}`,
        headers,
      });
      expect(fixture.read.url).toBe(fixture.preset.verify.url);
      expect(fixture.read.headers).toEqual(headers);
      expect(project(fixture.reply)).toEqual(fixture.read.result);
      expect(project(fixture.read.reply)).toEqual(fixture.read.result);
    },
  );
  it("does not share mutable inventory between fixture instances or environments", () => {
    const first = nativeApiFixture(plan, "sandbox");
    first.reply.data.length = 0;
    first.read.reply.data.length = 0;
    expect(nativeApiFixture(plan, "sandbox").reply.data).toHaveLength(1);
    expect(nativeApiFixture(plan, "production").read.reply.data).toHaveLength(
      1,
    );
  });
  it("projects no private card details from the browser authority response", () => {
    const fixture = nativeApiFixture(plan);
    Object.assign(fixture.reply.data[0], {
      pan: "private-pan",
      cvv: "private-cvv",
      memo: "private-memo",
    });
    expect(project(fixture.reply)).toEqual(fixture.read.result);
  });
});
