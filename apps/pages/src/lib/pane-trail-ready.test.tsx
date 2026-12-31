/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { BrowserRouter, useLocation, useNavigate } from "react-router";
import { afterEach, expect, it } from "vitest";
import { usePaneTrail } from "./pane-trail.js";
import { vaultPane } from "./vault-list-path.js";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

/**
 * Preact runs `useEffect` a frame after it draws. A list reached with Back was
 * on screen while its own Back key did nothing. This layout effect stands in
 * for the first press after the paint: it runs after the hook's layout effects
 * and before any `useEffect`.
 */
it("takes a second Back as soon as the pane it returned to is drawn", async () => {
  let go: (to: string) => void = () => undefined;
  let up: () => void = () => undefined;
  let climbing = false;
  function Panes() {
    const { pathname, search } = useLocation();
    const navigate = useNavigate();
    const pane = vaultPane(pathname, new URLSearchParams(search));
    const ascend = usePaneTrail(pane);
    go = (to) => navigate(to);
    up = () => ascend("list", "/vault?f=all");
    useLayoutEffect(() => {
      if (climbing && pane === "list") ascend("tree", "/vault");
    }, [ascend, pane]);
    return <p>{pathname + search}</p>;
  }
  window.history.replaceState(null, "", "/vault");
  const view = render(
    <BrowserRouter>
      <Panes />
    </BrowserRouter>,
  );
  await act(async () => go("/vault?f=all"));
  await act(async () => go("/vault/a?f=all"));
  climbing = true;
  await act(async () => up());

  expect(await view.findByText("/vault")).toBeTruthy();
});
