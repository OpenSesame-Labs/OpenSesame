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
  function basicChanges(username: string, extraName: string) {
    const [secret, ...rest] = preset.additional_credentials;
    return {
      username: { basic: { ...preset.basic, username: username } },
      password: { basic: { ...preset.basic, password: "" } },
      optional: {
        additional_credentials: [{ ...secret, required: false }, ...rest],
      },
      public: {
        additional_credentials: [{ ...secret, secret: false }, ...rest],
      },
      extra: {
        additional_credentials: [
          ...preset.additional_credentials,
          { ...secret, name: extraName },
        ],
      },
    };
  }
  return { preset, plan, basicChanges };
}
