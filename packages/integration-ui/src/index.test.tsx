import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  IntegrationGroup,
  IntegrationPanel,
  ProviderGrid,
  ProviderTile,
  groupProviders,
} from "./index.js";

it("keeps available providers in catalog order within a named section", () => {
  const providers = ["A", "B", "C"].map((id) => ({ category: "alerts", id }));
  const grouped = groupProviders(
    [...providers, { category: "hidden", id: "D" }],
    new Set(["alerts"]),
    (p) => p.id !== "B",
  );
  expect([...grouped.keys()]).toEqual(["alerts"]);
  const items = grouped.get("alerts") ?? [];
  expect(items.map((p) => p.id)).toEqual(["A", "C"]);
  const html = renderToStaticMarkup(
    <IntegrationPanel>
      <IntegrationGroup id="alerts" title="Alerts">
        <ProviderGrid
          category="messages"
          label="Alert providers"
          items={items}
          render={(p) => (
            <ProviderTile key={p.id} enabled={p.id === "A"}>
              {p.id}
            </ProviderTile>
          )}
        />
      </IntegrationGroup>
    </IntegrationPanel>,
  );
  expect(html).toContain('aria-labelledby="integration-alerts-title"');
  expect(html).toContain('aria-label="Alert providers"');
  expect(html).toContain('class="conn-tile is-on"');
  expect(html).not.toContain("data-backup-choice");
});

it("omits an empty grid", () => {
  expect(
    renderToStaticMarkup(
      <ProviderGrid
        category="none"
        label="None"
        items={[]}
        render={() => null}
      />,
    ),
  ).toBe("");
});
