import { FIXTURE_CATALOG } from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastStack } from "../../components/ToastStack.js";
import { SetupScreen } from "../SetupScreen.js";
import { DEFAULT_EXTENSIONS } from "./default-extensions.js";
import { resetSetupScreen } from "./test-harness.js";
import { createSetupSeams } from "./test-seams.js";

installDoublePorts();

const seams = createSetupSeams();
const { completeSetup } = seams;

/** Every optional root the fixture catalog ships, as Full selects. */
const OPTIONAL_IDS = FIXTURE_CATALOG.capabilities
  .filter((entry) => entry.tier === "optional")
  .map((entry) => entry.id)
  .sort();

beforeEach(() => resetSetupScreen(seams));
afterEach(() => {
  cleanup();
  clearNotices();
});

function renderChoice(onDone: () => void) {
  return render(
    <MemoryRouter>
      <ToastStack />
      <SetupScreen onDone={onDone} />
    </MemoryRouter>,
  );
}

describe("the configuration choice (ADR 0154)", () => {
  it("returns walkthrough focus to the Default button", () => {
    const { container } = render(<SetupScreen onDone={vi.fn()} />);
    const host = container.querySelector<HTMLElement>(
      "[data-first-visit-return]",
    );
    const target = host?.dataset.firstVisitReturn;
    expect(target).toBe("setup.default");
    expect(resolveGuideTargetElement(target ?? "")).toBe(
      screen.getByRole("button", { name: "Default" }),
    );
  });

  it("commits the minimal plan only after Use Minimal anyway", async () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    renderChoice(onDone);
    fireEvent.click(screen.getByRole("button", { name: /^Minimal$/ }));
    expect(onDone).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(before);
    expect(
      screen.getByRole("button", { name: "Use Minimal anyway" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep Default" })).toBeTruthy();
    expect(screen.getByText(/password, passkey, card, and note/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss offer: Minimal" }),
    );
    expect(onDone).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(before);
    fireEvent.click(screen.getByRole("button", { name: /^Minimal$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Minimal anyway" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const draft = double.commits.at(-1)?.draft;
    expect(double.commits).toHaveLength(before + 1);
    expect(draft?.selectedOptional).toEqual([]);
    expect(draft?.delivery).toEqual({
      prefetch: "none",
      offlineCache: "shell-only",
    });
    expect(completeSetup).toHaveBeenCalledWith({
      ways: [],
      service: false,
      skipped: [],
    });
  });

  it("drops the minimal warning when another road is taken", async () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    renderChoice(onDone);
    fireEvent.click(screen.getByRole("button", { name: /^Minimal$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Default$/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(double.commits).toHaveLength(before + 1);
    expect(double.commits.at(-1)?.draft?.selectedOptional).toEqual([
      ...DEFAULT_EXTENSIONS,
    ]);
    expect(
      screen.queryByRole("button", { name: "Use Minimal anyway" }),
    ).toBeNull();
  });

  it("opens the ceremony from Minimal without committing", () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    renderChoice(onDone);
    fireEvent.click(screen.getByRole("button", { name: /^Minimal$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Custom$/ }));
    expect(
      screen.getByRole("tab", { selected: true }).textContent?.trim(),
    ).toBe("capabilities");
    expect(onDone).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(before);
  });

  it("commits the default extensions and asks for them to be fetched", async () => {
    const onDone = vi.fn();
    render(<SetupScreen onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: /^Default$/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const draft = double.commits.at(-1)?.draft;
    expect(draft?.selectedOptional).toEqual([...DEFAULT_EXTENSIONS]);
    expect(draft?.delivery).toEqual({
      prefetch: "selected",
      offlineCache: "selected-only",
    });
  });

  it("commits every optional root for the full configuration", async () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    render(<SetupScreen onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: /^Full$/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const draft = double.commits.at(-1)?.draft;
    expect(double.commits).toHaveLength(before + 1);
    expect(draft?.selectedOptional).toEqual(OPTIONAL_IDS);
    // Household sharing carries the catalog's one alternative slot:
    // an unanswered slot would resolve the root out of the plan
    // (`ALTERNATIVE_NOT_CHOSEN`), so Full answers it here.
    expect(draft?.chosenAlternatives).toEqual({ transport: "sharing.drops" });
    expect(draft?.delivery).toEqual({
      prefetch: "selected",
      offlineCache: "selected-only",
    });
  });

  it("describes custom as picking capabilities, apart from full", () => {
    render(<SetupScreen onDone={vi.fn()} />);
    expect(screen.getByText("Choose which features to turn on.")).toBeTruthy();
    expect(screen.getByText("Turn on all available features.")).toBeTruthy();
    expect(screen.queryByText("the full setup")).toBeNull();
  });

  it("says in plain words what each road's vault holds (ADR 0221)", () => {
    render(<SetupScreen onDone={vi.fn()} />);
    // The recommended road says so, and names passwords.
    expect(
      screen.getByText(/^Recommended\. Passwords, passkeys, cards and notes/),
    ).toBeTruthy();
    // Minimal says what it lacks, so nobody seals a vault with no password
    // type without having been told.
    expect(
      screen.getByText(
        /^Advanced\. Plain secrets and files only\. No password, card or note types until you turn them on/,
      ),
    ).toBeTruthy();
    const minimal = screen.getByRole("button", { name: /^Minimal$/ });
    expect(minimal.className).toContain("road--advanced");
    expect(minimal.className.includes("road--lead")).toBe(false);
    expect(document.activeElement).not.toBe(minimal);
    // One line over the roads says the choice is not final.
    expect(screen.getByText(/can be changed later in\s+Settings/)).toBeTruthy();
  });

  it("walks the configuration choices with the arrow keys", () => {
    const onDone = vi.fn();
    render(<SetupScreen onDone={onDone} />);
    // Default leads the row and is where the keyboard lands (ADR 0221).
    const lead = screen.getByRole("button", { name: /^Default$/ });
    expect(document.activeElement).toBe(lead);
    fireEvent.keyDown(lead, { key: "ArrowRight" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Minimal$/ }),
    );
    fireEvent.keyDown(screen.getByRole("button", { name: /^Minimal$/ }), {
      key: "ArrowRight",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Full$/ }),
    );
    // End wraps to Custom; Left walks back.
    fireEvent.keyDown(screen.getByRole("button", { name: /^Full$/ }), {
      key: "End",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Custom$/ }),
    );
    fireEvent.keyDown(screen.getByRole("button", { name: /^Custom$/ }), {
      key: "ArrowLeft",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Full$/ }),
    );
    fireEvent.keyDown(screen.getByRole("button", { name: /^Full$/ }), {
      key: "Home",
    });
    expect(document.activeElement).toBe(lead);
    // Moving focus never commits anything.
    expect(onDone).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(0);
  });

  it("stays on the choice when the commit is refused", async () => {
    const commit = double.commit.bind(double);
    let settled = false;
    const refuse: typeof double.commit = async () => {
      settled = true;
      return {
        status: "conflict",
        reason: "policy-revision",
      };
    };
    double.commit = refuse;
    try {
      const onDone = vi.fn();
      render(<SetupScreen onDone={onDone} />);
      fireEvent.click(screen.getByRole("button", { name: /^Default$/ }));
      await waitFor(() => expect(settled).toBe(true));
      await waitFor(() =>
        expect(
          screen
            .getByRole("button", { name: /^Default$/ })
            .hasAttribute("disabled"),
        ).toBe(false),
      );
      expect(onDone).not.toHaveBeenCalled();
      expect(completeSetup).not.toHaveBeenCalled();
      expect(screen.queryByRole("tab")).toBeNull();
    } finally {
      double.commit = commit;
    }
  });

  it("lets Skip all and a profile commit retry after the apply throws", async () => {
    const commit = double.commit.bind(double);
    let rejected = false;
    const failOnce: typeof double.commit = async (draft, receipt) => {
      if (!rejected) {
        rejected = true;
        throw new Error("apply rejected");
      }
      return commit(draft, receipt);
    };
    double.commit = failOnce;
    try {
      const onDone = vi.fn();
      const before = double.commits.length;
      render(<SetupScreen onDone={onDone} />);
      fireEvent.click(screen.getByRole("button", { name: /^Default$/ }));
      await waitFor(() => expect(rejected).toBe(true));
      await waitFor(() => {
        expect(
          screen
            .getByRole("button", { name: /^Default$/ })
            .hasAttribute("disabled"),
        ).toBe(false);
        expect(
          screen
            .getByRole("button", { name: "Skip all" })
            .hasAttribute("disabled"),
        ).toBe(false);
      });
      expect(onDone).not.toHaveBeenCalled();
      expect(completeSetup).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Skip all" }));
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(double.commits).toHaveLength(before + 1);
      expect(double.commits.at(-1)?.draft?.selectedOptional).toEqual([
        ...DEFAULT_EXTENSIONS,
      ]);
      expect(completeSetup).toHaveBeenCalledTimes(1);
    } finally {
      double.commit = commit;
    }
  });

  it("lets Skip all retry when finish throws after the configuration is stored", async () => {
    completeSetup.mockImplementationOnce(() => {
      throw new Error("record failed");
    });
    const onDone = vi.fn();
    const before = double.commits.length;
    render(<SetupScreen onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip all" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Skip all" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(onDone).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(before + 1);
    fireEvent.click(screen.getByRole("button", { name: "Skip all" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(double.commits).toHaveLength(before + 2);
    expect(completeSetup).toHaveBeenCalledTimes(2);
  });

  it("applies Default once when Skip all is pressed twice on the choice", async () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    render(<SetupScreen onDone={onDone} />);
    const skip = screen.getByRole("button", { name: "Skip all" });
    fireEvent.click(skip);
    fireEvent.click(skip);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(double.commits).toHaveLength(before + 1);
    expect(completeSetup).toHaveBeenCalledTimes(1);
  });

  it("applies Default when Skip all leaves the choice before a configuration is committed", async () => {
    const onDone = vi.fn();
    const before = double.commits.length;
    render(<SetupScreen onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip all" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(double.commits).toHaveLength(before + 1);
    expect(double.commits.at(-1)?.draft?.selectedOptional).toEqual([
      ...DEFAULT_EXTENSIONS,
    ]);
    expect(completeSetup).toHaveBeenCalledWith({
      ways: [],
      service: false,
      skipped: [],
    });
  });
});
