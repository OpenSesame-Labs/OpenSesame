// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { reviewUi } from "../entrypoints/options/live";
import { mountKeys } from "./action-key";

function expectKeys(root: ParentNode) {
  const buttons = root.querySelectorAll("button");
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    expect(button.textContent?.trim()).toBe("");
    expect(button.title).toBeTruthy();
    expect(button.getAttribute("aria-label")).toBe(button.title);
    expect(
      button.querySelector('svg[aria-hidden="true"] path')?.getAttribute("d"),
    ).toBeTruthy();
  }
}

it.each(["popup", "options"])("uses named icon keys throughout %s", (page) => {
  const source = readFileSync(
    join(__dirname, "../entrypoints", page, "index.html"),
    "utf8",
  );
  const doc = new DOMParser().parseFromString(source, "text/html");
  mountKeys(doc);
  expectKeys(doc);
  if (page === "options") {
    expect(doc.getElementById("recovery-private-field")?.hidden).toBe(true);
    const paths = Array.from(
      doc.querySelectorAll("#credential button path"),
      (p) => p.getAttribute("d"),
    );
    expect(new Set(paths).size).toBe(2);
  }
});

it("keeps site choices readable and renders guide commands as distinct icon keys", async () => {
  const review = document.createElement("div");
  const ui = reviewUi(review, new AbortController().signal);
  const choice = ui.choose("Next page", { pages: ["Discard"] });
  const page = review.querySelector("button");
  expect(page?.textContent).toBe("Discard");
  page?.click();
  expect(await choice).toBe(0);
  const command = ui.choose("Remember?", ["Remember these steps", "Discard"]);
  expectKeys(review);
  const discard = review.querySelector<HTMLButtonElement>(
    '[aria-label="Discard"]',
  );
  expect(discard?.querySelector("path")?.getAttribute("d")).not.toBe(
    review.querySelector("path")?.getAttribute("d"),
  );
  discard?.click();
  expect(await command).toBe(1);
});
