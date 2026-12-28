/** Human read and local removal after encrypted reload, against the fixed HTTP authority. */
import { expect } from "@playwright/test";
import { nativeVisit } from "./native-browser-catalog-journey.mjs";
import { NATIVE_AI_MODEL_PROVIDER_IDS } from "./native-browser-catalog-projection.mjs";
import { unlockWithPasskey } from "./pages-journey.mjs";

export async function nativeVerifiedCapture(page, path) {
  await page
    .locator("#complete h2")
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await page.locator("#complete").hover({ position: { x: 30, y: 30 } });
  await page.mouse.wheel(0, -100);
  await page.screenshot({ path, fullPage: false, animations: "disabled" });
}

export async function nativeApiReadJourney(page, harness, authority, fixture) {
  const resource = fixture.read;
  const label = resource?.label ?? `Check ${fixture.name} access`;
  const summary = page.locator("summary").filter({ hasText: label });
  await summary.click();
  const action = page.getByRole("button", { name: label, exact: true });
  const before = authority.state.calls.length;
  await action.click();
  await expect.poll(() => authority.state.calls.length).toBeGreaterThan(before);
  await expect(action).not.toHaveAttribute("aria-busy", "true");
  const panel = summary.locator("..");
  const output = panel.locator("output");
  await output.waitFor();
  const text = await output.innerText();
  harness.check(
    authority.state.calls.length === before + 1,
    `${fixture.providerId}: ${label} reads the sealed credential through one actual provider request`,
  );
  if (resource) {
    await expect(output).toHaveText(resource.result.label);
    await expect(panel.getByRole("listitem")).toHaveText(
      resource.result.items.map((item) => item.label),
    );
    const call = authority.state.calls.at(-1);
    harness.check(
      ["resource", "shared"].includes(call?.purpose) &&
        call.operation === resource.id,
      `${fixture.providerId}: bounded resource response supplied the consumed typed results; identical verification/resource wire contracts are recorded as shared`,
    );
    for (const value of resource.excludedText)
      harness.check(
        !(await panel.innerText()).includes(value),
        `${fixture.providerId}: resource results omit private upstream metadata`,
      );
  } else {
    harness.check(
      text.trim().length > 0 && !/: none found/.test(text),
      `${fixture.providerId}: the action returns actual verification prose without inventing an empty resource list`,
    );
  }
  for (const value of Object.values(fixture.credentials))
    harness.check(
      !text.includes(value),
      `${fixture.providerId}: read results do not expose private credential values`,
    );
}

export async function nativeApiForgetJourney(
  page,
  harness,
  authority,
  fixture,
  { base, label },
) {
  harness.setStep(`${label}-api-local-forget-${fixture.providerId}`);
  await nativeVisit(page, base, `connections/${fixture.providerId}`);
  await page
    .getByRole("heading", { name: fixture.name, exact: true })
    .waitFor();
  // A model provider with no connection opens the Add sheet on arrival
  // (ADR 0192); removing the connection from its page leaves the page.
  const addSheet = page.getByRole("form", {
    name: `Connect ${fixture.name}`,
    exact: true,
  });
  const modelProvider = NATIVE_AI_MODEL_PROVIDER_IDS.has(fixture.providerId);
  const before = authority.state.calls.length;
  await page
    .getByRole("button", { name: "Remove connector", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm remove connector", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Confirm remove connector", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Remove connector", exact: true }),
  ).toHaveCount(0);
  if (modelProvider) {
    // The saved list reloads after the page changes; give it the time it takes.
    await page.waitForTimeout(750);
    harness.check(
      (await addSheet.count()) === 0,
      `${fixture.providerId}: removing a model provider's connection does not reopen the Add sheet over its page`,
    );
  }
  harness.check(
    authority.state.calls.length === before,
    `${fixture.providerId}: local removal performs no provider-wide key revocation`,
  );
  authority.state.expectedDocuments.add(page.url());
  await page.reload();
  await unlockWithPasskey(page);
  // Arriving again at a provider with no connection is a first connection: a
  // model provider draws its Add sheet, every other provider its page.
  await (modelProvider
    ? addSheet
    : page.getByRole("heading", { name: fixture.name, exact: true })
  ).waitFor();
  await expect(
    page.getByRole("button", { name: "Remove connector", exact: true }),
  ).toHaveCount(0);
  harness.check(
    true,
    `${fixture.providerId}: removed connection stays absent after encrypted cold reload`,
  );
  const passwords = page.locator(
    'main input[type="password"], [role="dialog"] input[type="password"]',
  );
  harness.check(
    await passwords.evaluateAll((inputs) =>
      inputs.every((input) => input.value === ""),
    ),
    `${fixture.providerId}: removal does not reveal the previously sealed credential`,
  );
  return {
    providerId: fixture.providerId,
    label,
    localForgetAfterReload: true,
  };
}
