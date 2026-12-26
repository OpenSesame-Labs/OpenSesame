/** @vitest-environment jsdom */
import { type LoginUri, newUri } from "@opensesame/vault-core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { AccountWebsites } from "./AccountWebsites.js";

function Editor({ initial }: { initial: LoginUri }) {
  const [uris, setUris] = useState([initial]);
  return <AccountWebsites uris={uris} onChange={setUris} />;
}

afterEach(cleanup);

async function blurAddress(value: string, match: LoginUri["match"] = "domain") {
  render(<Editor initial={{ ...newUri(value), match }} />);
  const address = screen.getByLabelText("Address 1");
  await userEvent.click(address);
  await userEvent.tab();
  return address;
}

it("canonicalizes a query URL when the row is an address", async () => {
  const address = await blurAddress("HTTPS://WWW.Example.com/Path?Q=1");
  expect(address).toHaveProperty("value", "https://example.com/Path?Q=1");
});

it("keeps a wildcard question mark as written", async () => {
  const address = await blurAddress("ex?mple.com", "wildcard");
  expect(address).toHaveProperty("value", "ex?mple.com");
});

it("does not rewrite a pipe or caret pattern before the match rule is set", async () => {
  const pipe = await blurAddress("example.com/a|b");
  expect(pipe).toHaveProperty("value", "example.com/a|b");
  cleanup();
  const caret = await blurAddress("ex.com/^foo");
  expect(caret).toHaveProperty("value", "ex.com/^foo");
});

it("does not turn a bare star into a URL before the match rule is set", async () => {
  const address = await blurAddress("*");
  expect(address).toHaveProperty("value", "*");
});

it("marks address rows so the pending height stays off custom fields", () => {
  render(<Editor initial={newUri("https://example.com")} />);
  const row = screen.getByLabelText("Address 1").closest(".editor__uri");
  expect(row?.classList.contains("editor__uri--address")).toBe(true);
  expect(row?.classList.contains("editor__uri--pending")).toBe(false);
});
