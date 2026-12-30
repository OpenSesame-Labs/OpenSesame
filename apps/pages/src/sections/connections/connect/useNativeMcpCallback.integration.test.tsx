/** @vitest-environment jsdom */

import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "@opensesame/app-core/lib/native-connector-store.js";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { expect, it, vi } from "vitest";
import { installConnectorIntegration } from "./native-connector-integration.test-support.js";
import { beginAdobeMcp } from "./native-mcp-tools.test-support.js";
import { useProviderCallbacks } from "./useProviderCallbacks.js";

installConnectorIntegration();
it("routes a sealed MCP callback to its resource protocol despite contradictory query parameters", async () => {
  const { fixture, methods, saved } = await beginAdobeMcp(
    "Adobe tools",
    "Adobe resource",
    () => ({ tools: [] }),
  );
  const pending = loadNativeConnectorRecord(saved.connectionId)?.privateState
    .pending.user;
  if (!pending) throw new Error("Missing MCP transaction");
  const onFlash = vi.fn();
  const reload = vi.fn(async () => {});
  function Callback() {
    const location = useLocation();
    useProviderCallbacks(location.search, reload, onFlash);
    return (
      <output aria-label="Current route">
        {location.pathname}
        {location.search}
      </output>
    );
  }
  const search = new URLSearchParams({
    native_state: pending.state,
    native_code: "mcp-one-use-code",
    method: "oauth",
    provider: "gitlab",
  });
  render(
    <MemoryRouter initialEntries={[`/connections?${search}`]}>
      <Callback />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Current route").textContent).toBe(
      `/connections/adobe/${saved.connectionId}`,
    ),
  );
  expect(readNativeConnector(saved.connectionId)?.status).toBe("connected");
  expect(methods).toContain("initialize");
  expect(methods).toContain("tools/list");
  const tokenRequests = fixture.requests.filter(
    (request) => request.url === "https://ims-na1.adobelogin.com/ims/token/v3",
  );
  expect(tokenRequests).toHaveLength(1);
  expect(new URLSearchParams(await tokenRequests[0]?.text()).get("code")).toBe(
    "mcp-one-use-code",
  );
  expect(
    fixture.requests.some((request) =>
      request.url.startsWith("https://gitlab.com"),
    ),
  ).toBe(false);
  expect(onFlash).toHaveBeenLastCalledWith(
    expect.objectContaining({ tone: "ok" }),
  );
});
