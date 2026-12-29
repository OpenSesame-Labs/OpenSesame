/** @vitest-environment jsdom */
import {
  dismissNotice,
  listNotices,
} from "@opensesame/app-core/lib/notices.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, NavLink, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TakeoverPanel } from "./TakeoverPanel.js";
import type {
  AgentRun,
  ClaimedStep,
  TakeoverClient,
} from "./takeover-client.js";

afterEach(() => {
  cleanup();
  dismissNotice("takeover-run-9");
  dismissNotice("takeover-run-10");
  vi.useRealTimers();
});

function fakeClient(initialControl: string) {
  const state = { control: initialControl };
  const run = (id = "run-9") => ({
    id,
    job_id: "job-1",
    origin: "https://mail.example.test",
    control_state: state.control,
    driver: state.control === "human_driving" ? "human" : "agent",
    blocked_reason: "captcha",
    closed_at: null,
  });
  const client = {
    authenticate: vi.fn(async () => {}),
    getRun: vi.fn(async (id: string): Promise<AgentRun> => run(id)),
    listHookRecords: vi.fn(async () => []),
    requestHandoff: vi.fn(async () => ({
      status: "accepted" as const,
      hint: "Handoff requested",
    })),
    takeControl: vi.fn(async () => {
      state.control = "human_driving";
      return run();
    }),
    release: vi.fn(async (): Promise<AgentRun> => {
      state.control = "resume_requested";
      return run();
    }),
    claimStep: vi.fn(
      async (): Promise<ClaimedStep | null> => ({
        run_id: "run-9",
        seq: 4,
        request: { step: "submit", selector: "#save" },
      }),
    ),
    settleStep: vi.fn(async () => {}),
  } satisfies TakeoverClient;
  return client;
}

function renderPanel(
  client: TakeoverClient,
  checkMail = vi.fn(async (_job: string) => {}),
) {
  return render(
    <MemoryRouter initialEntries={["/runs/run-9"]}>
      <NavLink to="/runs/run-10">Next run</NavLink>
      <Routes>
        <Route
          path="/runs/:runId"
          element={<TakeoverPanel client={client} checkMail={checkMail} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("TakeoverPanel", () => {
  it("takes over a parked run, answers its step, and hands back", async () => {
    const client = fakeClient("awaiting_human");
    renderPanel(client);
    await screen.findByText(/Waiting for you/u);
    const verify = await screen.findByRole("button", {
      name: "Verify to control",
    });
    fireEvent.click(verify);
    await waitFor(() => expect(client.authenticate).toHaveBeenCalled());
    const take = await screen.findByRole("button", { name: "Take over" });
    fireEvent.click(take);
    await waitFor(() =>
      expect(client.takeControl).toHaveBeenCalledWith("run-9"),
    );
    fireEvent.click(await screen.findByText("Additional steps"));
    const check = await screen.findByRole("button", {
      name: "Check for a step",
    });
    fireEvent.click(check);
    const done = await screen.findByRole("button", { name: "I did this" });
    expect(screen.getByText(/Submit the form/)).toBeTruthy();
    expect(screen.getByText("#save").closest("details")?.open).toBe(false);
    fireEvent.click(done);
    await waitFor(() =>
      expect(client.settleStep).toHaveBeenCalledWith("run-9", 4, {
        outcome: "done",
      }),
    );
    expect(
      screen
        .getByText(/Never send a code or password/)
        .classList.contains("hint"),
    ).toBe(false);
    const release = await screen.findByRole("button", {
      name: "Hand back & resume",
    });
    client.release.mockRejectedValueOnce(new Error("Cancelled"));
    fireEvent.click(release);
    expect(release).toHaveProperty("disabled", true);
    await waitFor(() => expect(release).toHaveProperty("disabled", false));
    expect(client.release).toHaveBeenCalledWith("run-9");
    expect(screen.getByText(/You have control/)).toBeTruthy();
    client.release.mockResolvedValueOnce({
      id: "run-9",
      control_state: "awaiting_human",
    });
    fireEvent.click(release);
    await screen.findByRole("button", { name: "Take over" });
    expect(client.takeControl).toHaveBeenCalledOnce();
  });

  it("checks mail only on a click and rechecks control before each read", async () => {
    const client = fakeClient("human_driving");
    const check = vi.fn(async (_job: string) => {});
    renderPanel(client, check);
    await screen.findByText(/You have control/u);
    fireEvent.click(
      await screen.findByRole("button", { name: "Verify to control" }),
    );
    const button = await screen.findByRole("button", {
      name: "Check reset email",
    });
    expect(check).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(check).toHaveBeenCalledWith("job-1"));
    client.getRun.mockResolvedValue({
      id: "run-9",
      job_id: "job-1",
      control_state: "agent_driving",
    });
    fireEvent.click(button);
    await screen.findByText(/The agent has control/);
    expect(check).toHaveBeenCalledOnce();
  });

  it("refreshes a pending handoff before verification", async () => {
    const client = fakeClient("handoff_requested");
    renderPanel(client);
    const refresh = await screen.findByRole("button", {
      name: "Refresh status",
    });
    client.getRun.mockResolvedValue({
      id: "run-9",
      control_state: "awaiting_human",
    });
    fireEvent.click(refresh);
    await screen.findByRole("button", { name: "Verify to control" });
    expect(client.getRun).toHaveBeenCalledTimes(2);
    expect(client.listHookRecords).not.toHaveBeenCalled();
  });

  it("shows no controls for a closed run", async () => {
    const client = fakeClient("agent_driving");
    vi.useFakeTimers();
    client.getRun.mockResolvedValue({
      id: "run-9",
      control_state: "agent_driving",
      closed_at: "2026-10-28T00:00:00Z",
    });
    renderPanel(client);
    await act(async () => {});
    expect(screen.getByText(/Session ended/u)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(client.getRun).toHaveBeenCalledTimes(1);
    expect(client.listHookRecords).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps an action failure without polling status or history", async () => {
    vi.useFakeTimers();
    const client = fakeClient("agent_driving");
    client.requestHandoff.mockRejectedValueOnce(
      new Error("Couldn’t request control. Try again."),
    );
    renderPanel(client);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Verify to control" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Request handoff" }));
    await act(async () => {});
    expect(
      listNotices().find((notice) => notice.id === "takeover-run-9")?.body,
    ).toBe("Couldn’t request control. Try again.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(client.getRun).toHaveBeenCalledTimes(2);
    expect(client.listHookRecords).not.toHaveBeenCalled();
    expect(
      listNotices().find((notice) => notice.id === "takeover-run-9")?.body,
    ).toBe("Couldn’t request control. Try again.");
  });

  it("offers browser verification before the run has loaded", async () => {
    let authenticated = false;
    const client = fakeClient("awaiting_human");
    client.authenticate.mockImplementation(async () => {
      authenticated = true;
    });
    client.getRun.mockImplementation(async (id: string) => {
      if (!authenticated) throw new Error("not_found");
      return {
        id,
        control_state: "awaiting_human",
        origin: "https://mail.example.test",
        closed_at: null,
      };
    });
    renderPanel(client);
    const verify = await screen.findByRole("button", {
      name: "Verify to control",
    });
    expect(client.listHookRecords).not.toHaveBeenCalled();
    fireEvent.click(verify);
    await waitFor(() => expect(client.authenticate).toHaveBeenCalled());
    expect(
      await screen.findByRole("button", { name: "Take over" }),
    ).toBeTruthy();
  });

  it("reacquires an expired step claim without reloading", async () => {
    const client = fakeClient("human_driving");
    const claimStep = client.claimStep;
    claimStep
      .mockResolvedValueOnce({
        run_id: "run-9",
        seq: 4,
        request: { step: "submit", selector: "#save" },
        claim_expires_at: "2000-01-01T00:00:00Z",
      })
      .mockResolvedValueOnce({
        run_id: "run-9",
        seq: 4,
        request: { step: "submit", selector: "#save" },
        claim_expires_at: "2999-01-01T00:00:00Z",
      });
    renderPanel(client);
    await screen.findByText(/You have control/u);
    fireEvent.click(
      await screen.findByRole("button", { name: "Verify to control" }),
    );
    fireEvent.click(await screen.findByText("Additional steps"));
    const check = screen.getByLabelText("Check for a step");
    vi.useFakeTimers({ now: Date.parse("1999-12-31T23:58:00Z") });
    await act(async () => check.click());
    const done = screen.getByLabelText("I did this");
    expect(done.hasAttribute("disabled")).toBe(false);
    const reads = client.getRun.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(done.hasAttribute("disabled")).toBe(true);
    expect(client.getRun).toHaveBeenCalledTimes(reads);
    vi.useRealTimers();
    fireEvent.click(
      await screen.findByRole("button", { name: "Restart step" }),
    );
    await waitFor(() => expect(claimStep).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "I did this" }));
    await waitFor(() =>
      expect(client.settleStep).toHaveBeenCalledWith("run-9", 4, {
        outcome: "done",
      }),
    );
  });

  it("clears the previous run before loading a new route", async () => {
    const client = fakeClient("awaiting_human");
    client.getRun.mockImplementation(async (id: string) => {
      if (id === "run-10") await new Promise(() => {});
      return {
        id,
        control_state: "awaiting_human",
        origin: `https://${id}.example.test`,
        closed_at: null,
      };
    });
    renderPanel(client);
    await screen.findByText(/run-9.example.test/u);
    fireEvent.click(screen.getByRole("link", { name: "Next run" }));
    await waitFor(() => expect(client.getRun).toHaveBeenCalledWith("run-10"));
    expect(screen.queryByText(/run-9.example.test/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
  });
});
