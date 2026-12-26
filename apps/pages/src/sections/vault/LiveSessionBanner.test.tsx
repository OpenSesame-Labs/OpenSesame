/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VaultShareProvider } from "../../components/vault-share-seat.js";
import { addEntries, useAddEntry } from "./add-menu.js";
import { LiveSessionBanner } from "./LiveSessionBanner.js";

describe("live banner capability seat", () => {
  afterEach(cleanup);
  it("does not render or load live-session behavior without a provider", () => {
    const { container } = render(<LiveSessionBanner />);
    expect(container.childElementCount).toBe(0);
  });

  it("removes the provided status when the capability wrapper is withdrawn", () => {
    const share = {
      Button: () => null,
      Banner: () => <output>2 shared items</output>,
      open: () => {},
    };
    const { rerender } = render(
      <VaultShareProvider value={share}>
        <LiveSessionBanner />
      </VaultShareProvider>,
    );
    expect(screen.getByRole("status").textContent).toBe("2 shared items");
    rerender(<LiveSessionBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

function Flow({
  id,
  order,
  run = () => undefined,
}: {
  id: string;
  order: number;
  run?: () => void;
}) {
  useAddEntry({ id, label: `Do ${id}`, order, slide: "up", run });
  return null;
}

afterEach(cleanup);

describe("the Add button's menu entries", () => {
  it("lists what is mounted, lowest order first, and forgets what unmounts", () => {
    const view = render(
      <>
        <Flow id="export" order={20} />
        <Flow id="import" order={10} />
      </>,
    );
    expect(addEntries().map((entry) => entry.id)).toEqual(["import", "export"]);
    view.rerender(<Flow id="export" order={20} />);
    expect(addEntries().map((entry) => entry.id)).toEqual(["export"]);
    view.unmount();
    expect(addEntries()).toEqual([]);
  });

  it("runs the flow it was registered with", () => {
    const run = vi.fn();
    render(<Flow id="import" order={10} run={run} />);
    addEntries()[0]?.run();
    expect(run).toHaveBeenCalledOnce();
  });
});
