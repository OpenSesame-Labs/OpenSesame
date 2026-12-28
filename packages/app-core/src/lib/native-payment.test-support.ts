import { readFileSync } from "node:fs";
import { renderPlanJson } from "../../scripts/emit-connect-presets.mjs";

/** Give each suite fresh source rows and exercise the real one-provider generator. */
export function paymentFixture(provider: string) {
  const presets = JSON.parse(
    readFileSync(
      new URL(
        "../../../../spec/connectors/connect-presets.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const preset = presets.api_key.find(
    (row: { service: string }) => row.service === provider,
  );
  const services = {
    services: JSON.parse(
      readFileSync(
        new URL(
          "../../../../spec/connectors/connect-services.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ).services.filter((row: { service: string }) => row.service === provider),
  };
  function plan(row: typeof preset) {
    return renderPlanJson(
      services,
      { oauth: [], api_key: row ? [row] : [] },
      { providers: [] },
    )
      .map((text) => JSON.parse(text))
      .find((entry) => entry.id === provider);
  }
  if (!preset) throw new Error(`Missing payment fixture for ${provider}`);
  return { preset, plan };
}
