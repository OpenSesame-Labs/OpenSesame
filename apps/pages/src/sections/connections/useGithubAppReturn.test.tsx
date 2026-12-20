/** @vitest-environment jsdom */
import { connectionSeams } from "@opensesame/app-core/lib/connections.js";
import {
  type TutorialResumeStart,
  bindTutorialResume,
  takeTutorialHandoff,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { CONNECTIONS_TARGETS } from "@opensesame/app-core/tutorial/registry/connections-catalog.js";
import { CONNECTIONS_GOALS } from "@opensesame/app-core/tutorial/registry/connections-goals.js";
import { guideGoalIds } from "@opensesame/app-core/tutorial/registry/goals.js";
import { registerGuidePredicates } from "@opensesame/app-core/tutorial/registry/predicates.js";
import { mergedGuideRoutes } from "@opensesame/app-core/tutorial/registry/routes.js";
import { guidePredicateIds } from "@opensesame/app-core/tutorial/registry/state.js";
import { guideTargetIds } from "@opensesame/app-core/tutorial/registry/targets.js";
import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { type PropsWithChildren, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { declareTutorialForTest } from "../../modules/tutorial-test-realm.js";
import { SupportContext } from "../../tutorial/support-context.js";
import { stubSupportController } from "../../tutorial/support-controller.test-support.js";
import {
  GITHUB_SETUP_GOAL,
  useGithubAppRegistration,
} from "./useGithubAppRegistration.js";
import {
  githubAppReturnSeams,
  resumeGithubSetupTour,
  useGithubAppReturn,
} from "./useGithubAppReturn.js";

const app = {
  id: "12",
  key: "github-oauth",
  displayName: "Fixture",
  htmlUrl: null,
  ownerLogin: "owner",
  ownerType: "User",
  installedByLogin: null,
  installations: [{ id: "77", accountLogin: "owner", accountType: "User" }],
};
const api = {
  claim: vi.spyOn(githubAppReturnSeams, "claimGithubAppCode"),
  verify: vi.spyOn(githubAppReturnSeams, "verifyGithubAppInstallations"),
  refresh: vi.spyOn(githubAppReturnSeams, "refreshGithubAppInstallations"),
  read: vi.spyOn(githubAppReturnSeams, "readLocalGithubApp"),
  pending: vi.spyOn(githubAppReturnSeams, "hasPendingGithubAppSecret"),
  capture: vi.spyOn(githubAppReturnSeams, "captureGithubAuthority"),
};
const authorities: AbortController[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  api.read.mockReturnValue(app);
  api.pending.mockReturnValue(false);
  api.refresh.mockResolvedValue(app);
  authorities.length = 0;
  api.capture.mockImplementation(() => {
    const controller = new AbortController();
    authorities.push(controller);
    return {
      tomb: "owned",
      transport: {
        signal: controller.signal,
        assertCurrent: () => controller.signal.throwIfAborted(),
        fetch: globalThis.fetch,
      },
      close: () => controller.abort(),
    };
  });
});

it.each(["Remove", "lock"])(
  "does not emit verified green when %s is queued before the UI continuation",
  async (change) => {
    window.history.replaceState(
      {},
      "",
      "/settings/connections/github?github_app=installed",
    );
    let finish: (value: typeof app) => void = () => {};
    const pending = new Promise<typeof app>((resolve) => {
      finish = resolve;
    });
    api.verify.mockReturnValue(pending);
    const flash = vi.fn();
    renderHook(() => useGithubAppReturn("github", flash));
    finish(app);
    if (change === "Remove") api.read.mockReturnValue(null);
    authorities[0]?.abort();
    await pending;
    expect(flash).not.toHaveBeenCalledWith(
      expect.objectContaining({ tone: "ok" }),
    );
  },
);

it("coalesces a deferred conversion across StrictMode replay and callback changes", async () => {
  window.history.replaceState(
    {},
    "",
    "/settings/connections/github?github_app=claim&code=code-once&state=state-once",
  );
  let finish: (value: "registered") => void = () => {};
  const pending = new Promise<"registered">((resolve) => {
    finish = resolve;
  });
  api.claim.mockReturnValue(pending);
  const first = vi.fn();
  const latest = vi.fn();
  const wrapper = ({ children }: PropsWithChildren) => (
    <StrictMode>{children}</StrictMode>
  );
  const view = renderHook(({ flash }) => useGithubAppReturn("github", flash), {
    initialProps: { flash: first },
    wrapper,
  });
  expect(api.claim).toHaveBeenCalledTimes(1);
  expect(window.location.search).toContain("code=code-once");
  view.rerender({ flash: latest });
  finish("registered");
  await waitFor(() =>
    expect(latest).toHaveBeenCalledWith({
      tone: "ok",
      text: "GitHub App registered.",
      connected: true,
    }),
  );
  expect(latest).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
  expect(window.location.search).toBe("");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

it.each(["registered", "installed"])(
  "does not trust a forged %s marker or cached App when native verification fails",
  async (marker) => {
    window.history.replaceState(
      {},
      "",
      `/settings/connections/github?github_app=${marker}`,
    );
    api.verify.mockRejectedValue(
      new Error("Missing key or GitHub denied access"),
    );
    const flash = vi.fn();
    renderHook(() => useGithubAppReturn("github", flash));
    await waitFor(() =>
      expect(flash).toHaveBeenCalledWith({
        tone: "err",
        text: expect.stringContaining("could not be verified"),
      }),
    );
    expect(flash).not.toHaveBeenCalledWith(
      expect.objectContaining({ tone: "ok" }),
    );
    expect(window.location.search).toBe("");
  },
);

it("announces an installation only after strict native verification confirms a real installation", async () => {
  window.history.replaceState(
    {},
    "",
    "/settings/connections/github?keep=yes&github_app=installed",
  );
  api.verify.mockResolvedValue(app);
  const flash = vi.fn();
  renderHook(() => useGithubAppReturn("github", flash));
  await waitFor(() =>
    expect(flash).toHaveBeenCalledWith({
      tone: "ok",
      text: "GitHub App installation verified.",
    }),
  );
  expect(api.verify).toHaveBeenCalledTimes(1);
  expect(window.location.search).toBe("?keep=yes");
});

it("does not claim installation success when the verified App has no installations", async () => {
  window.history.replaceState(
    {},
    "",
    "/settings/connections/github?github_app=installed",
  );
  const uninstalled = { ...app, installations: [] };
  api.verify.mockResolvedValue(uninstalled);
  api.read.mockReturnValue(uninstalled);
  const flash = vi.fn();
  renderHook(() => useGithubAppReturn("github", flash));
  await waitFor(() =>
    expect(flash).toHaveBeenCalledWith({
      tone: "err",
      text: "GitHub has not confirmed an App installation.",
    }),
  );
});

it("reports a genuine converted guest claim and its pending key custody accurately", async () => {
  window.history.replaceState(
    {},
    "",
    "/settings/connections/github?github_app=claim&code=one-time-code&state=checked-state",
  );
  api.claim.mockResolvedValue("registered");
  api.pending.mockReturnValue(true);
  const flash = vi.fn();
  renderHook(() => useGithubAppReturn("github", flash));
  await waitFor(() =>
    expect(flash).toHaveBeenCalledWith({
      tone: "ok",
      text: "GitHub App registered. Unlock your vault to save its key.",
    }),
  );
  expect(api.claim).toHaveBeenCalledWith("one-time-code", "checked-state");
});

it.each(["navigation", "unmount"])(
  "does not rewrite the current route or emit a late toast after %s",
  async (change) => {
    window.history.replaceState(
      {},
      "",
      "/settings/connections/github?github_app=installed",
    );
    let finish: (value: typeof app) => void = () => {};
    const pending = new Promise<typeof app>((resolve) => {
      finish = resolve;
    });
    api.verify.mockReturnValue(pending);
    const flash = vi.fn();
    const view = renderHook(() => useGithubAppReturn("github", flash));
    if (change === "unmount") view.unmount();
    window.history.replaceState({}, "", "/settings/features?keep=other-route");
    finish(app);
    await pending;
    expect(window.location.pathname + window.location.search).toBe(
      "/settings/features?keep=other-route",
    );
    expect(flash).not.toHaveBeenCalled();
  },
);

it.each([GITHUB_SETUP_GOAL, "connection.create", "settings.backup"])(
  "carries the %s tour across the App form and resumes it on return",
  async (tourGoal) => {
    const undeclare = await declareTutorialForTest("connectors.external", {
      goals: CONNECTIONS_GOALS,
      targets: CONNECTIONS_TARGETS,
    });
    registerGuidePredicates();
    vi.spyOn(connectionSeams, "startGithubAppRegistration").mockResolvedValue({
      action: "https://github.com/settings/apps/new",
      state: "test-state",
      manifest: {},
      redirectUrl: "https://host.example.test/callback",
    });
    const submit = vi
      .spyOn(connectionSeams, "submitGithubAppManifest")
      .mockImplementation(() => undefined);
    const guide: GuideRuntimeSnapshot = {
      status: "waiting",
      goal: tourGoal,
      index: 4,
      total: 8,
      runId: 1,
      message: null,
      error: null,
      tour: null,
    };
    const { support: controller } = stubSupportController(
      "/settings/connections/github",
      { guide },
    );
    const wrapper = ({ children }: PropsWithChildren) => (
      <SupportContext.Provider value={controller}>
        {children}
      </SupportContext.Provider>
    );
    const leave = renderHook(
      () =>
        useGithubAppRegistration(
          { id: "github", displayName: "GitHub" },
          vi.fn(),
          vi.fn(),
        ),
      { wrapper },
    );
    await act(() => leave.result.current());
    expect(submit).toHaveBeenCalledOnce();
    leave.unmount();

    const start = vi.fn<TutorialResumeStart>(() => true);
    const unbind = bindTutorialResume(start);
    try {
      window.history.replaceState(
        {},
        "",
        "/settings/connections/github?code=code-back&state=state-back",
      );
      api.claim.mockResolvedValue("registered");
      renderHook(() => useGithubAppReturn("github", vi.fn()), { wrapper });
      await waitFor(() => expect(start).toHaveBeenCalledOnce());
      const [goalId, resumed, home] = start.mock.calls[0] ?? [];
      expect(goalId).toBe(tourGoal);
      expect(home).toBe("/settings/connections/github");
      // Header, the welcome back, then the authored walk from its wait on.
      const authored = CONNECTIONS_GOALS.find((goal) => goal.id === tourGoal);
      const lines = authored?.guide.split("\n") ?? [];
      const wait = lines.findIndex((line) =>
        line.startsWith('wait state "connections.page-connected"'),
      );
      expect(wait).toBeGreaterThan(1);
      expect(resumed?.split("\n")).toEqual([
        ...lines.slice(0, 2),
        'say "Back from GitHub. It created the App and returned you here."',
        ...lines.slice(wait),
      ]);
      const compiled = compileGuide(
        resumed ?? "",
        {
          goals: guideGoalIds(),
          targets: guideTargetIds(),
          routes: mergedGuideRoutes().map((route) => route.id),
          predicates: guidePredicateIds(),
        },
        AUTHORED_GUIDE_LIMITS,
      );
      expect(compiled.ok ? null : compiled.errors).toBeNull();
      // The note is spent: a second return starts nothing.
      expect(resumeGithubSetupTour(controller)).toBe(false);
    } finally {
      unbind();
      undeclare();
    }
  },
);

it("leaves no note when no setup tour is running", async () => {
  vi.spyOn(connectionSeams, "startGithubAppRegistration").mockResolvedValue({
    action: "https://github.com/settings/apps/new",
    state: "test-state",
    manifest: {},
    redirectUrl: "https://host.example.test/callback",
  });
  vi.spyOn(connectionSeams, "submitGithubAppManifest").mockImplementation(
    () => undefined,
  );
  const { support: controller } = stubSupportController(
    "/settings/connections/github",
  );
  const leave = renderHook(
    () =>
      useGithubAppRegistration(
        { id: "github", displayName: "GitHub" },
        vi.fn(),
        vi.fn(),
      ),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <SupportContext.Provider value={controller}>
          {children}
        </SupportContext.Provider>
      ),
    },
  );
  await act(() => leave.result.current());
  expect(takeTutorialHandoff("/settings/connections/github")).toBeNull();
});
