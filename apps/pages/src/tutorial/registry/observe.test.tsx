/** @vitest-environment jsdom */
import { isReadyGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { observePageTarget } from "./observe.js";
import { useGuideTarget } from "./react.jsx";

it("waits for removal across readiness updates on the same element", async () => {
  const id = "shell.command-bar";
  function Bar({ ready }: { ready: boolean }) {
    const ref = useGuideTarget(id, { ready });
    return <search ref={ref} />;
  }
  const view = render(<Bar ready={false} />);
  const controller = new AbortController();
  const gone = vi.fn();
  const waiting = observePageTarget(id, "disappear", controller.signal).then(
    gone,
  );
  view.rerender(<Bar ready />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(isReadyGuideTarget(id)).toBe(true);
  expect(gone).not.toHaveBeenCalled();
  view.unmount();
  await waiting;
  expect(gone).toHaveBeenCalledOnce();
});
