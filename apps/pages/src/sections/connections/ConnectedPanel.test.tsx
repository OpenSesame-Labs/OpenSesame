import type { Connection } from "@opensesame/app-core/lib/connections.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
/** @vitest-environment jsdom */
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { ConnectedPanel } from "./ConnectedPanel.js";
import { CONNECTIONS_PAGE_SIZE } from "./page-cap.js";
import { connectionRecord } from "./section-fixtures.test-support.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

// No Host leaves connections null without attempting a read (ADR 0090 §7).
interface PanelOverrides {
  hostConfigured: boolean;
  loading?: boolean;
  connections?: Connection[] | null;
}
function connection(index: number): Connection {
  return connectionRecord({
    connectionId: `conn_${index}`,
    connectionRef: `ref_${index}`,
    logicalName: `svc-${index}`,
    displayName: `Service ${index}`,
    providerId: "github",
    organizationId: "org",
    createdAt: "2026-09-01T00:00:00Z",
  });
}

function renderPanel(props: PanelOverrides) {
  return render(
    <MemoryRouter>
      <ConnectedPanel
        connections={null}
        providers={[]}
        loading={false}
        setupRequired={false}
        {...props}
      />
    </MemoryRouter>,
  );
}

declareConnectionsTutorial();
afterEach(cleanup);

describe("ConnectedPanel with no Host", () => {
  const readFailure = "Connections could not be read.";
  it("treats a missing Host as empty, not a failed read", () => {
    renderPanel({ hostConfigured: false });
    expect(screen.getByText("Nothing connected")).toBeTruthy();
    expect(screen.queryByText("No Host connected")).toBeNull();
    expect(screen.queryByText(readFailure)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still reports a real read failure where a Host was asked", async () => {
    renderPanel({ hostConfigured: true });
    await expectInTray(readFailure);
    expect(screen.getByRole("img", { name: readFailure })).toBeTruthy();
    expect(screen.queryByText("No Host connected")).toBeNull();
  });

  it("says it is still reading while a configured Host is being asked", () => {
    renderPanel({ hostConfigured: true, loading: true });
    expect(screen.getByText("Reading connections…")).toBeTruthy();
  });
});

describe("ConnectedPanel page cap", () => {
  it("shows the nav page cap, then loads another page on request", () => {
    const rows = Array.from({ length: CONNECTIONS_PAGE_SIZE + 5 }, (_, index) =>
      connection(index + 1),
    );
    renderPanel({ hostConfigured: true, connections: rows });
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(
      CONNECTIONS_PAGE_SIZE,
    );
    expect(screen.getByText("Service 1")).toBeTruthy();
    expect(screen.queryByText("Service 13")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load 5 more" }));
    expect(screen.getByText("Service 17")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Load \d+ more/ })).toBeNull();
  });
});
