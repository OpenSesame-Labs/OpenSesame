/** @vitest-environment jsdom */
import {
  guidanceSeams,
  loadGuidance,
  rememberTourAnswered,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Recommender, recommenderSeams } from "../../components/Recommender.js";
import { SupportContext } from "../../tutorial/support-context.js";
import { stubSupportController } from "../../tutorial/support-controller.test-support.js";
import { GuidedToursRow } from "./GuidedToursRow.js";

const original = { ...guidanceSeams };
const originalRecommender = { ...recommenderSeams };
let stored: string | null = null;

beforeEach(() => {
  stored = null;
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
});
afterEach(() => {
  cleanup();
  Object.assign(guidanceSeams, original);
});

function row() {
  const stub = stubSupportController("/settings");
  render(
    <SupportContext.Provider value={stub.support}>
      <GuidedToursRow />
    </SupportContext.Provider>,
  );
  return stub;
}

describe("Settings › Guided tours", () => {
  it("draws nothing without a support provider", () => {
    const { container } = render(<GuidedToursRow />);
    expect(container.firstChild).toBeNull();
  });

  it("opens the tutorial library", () => {
    const { opened } = row();
    fireEvent.click(screen.getByRole("button", { name: "Open guided tours" }));
    expect(opened).toEqual(["tutorials"]);
  });

  it("stays quiet by default and stores the mode a person chooses", () => {
    row();
    const select = screen.getByLabelText<HTMLSelectElement>(
      "Tips on new screens",
    );
    expect(select.value).toBe("default");
    // From the default, "Only when I ask" is a real choice: it silences tips.
    fireEvent.change(select, { target: { value: "off" } });
    expect(loadGuidance()).toMatchObject({ mode: "off", chosen: true });
    expect(select.value).toBe("off");
    fireEvent.change(select, { target: { value: "offer" } });
    expect(loadGuidance()).toMatchObject({ mode: "offer", chosen: true });
    fireEvent.change(select, { target: { value: "off" } });
    expect(loadGuidance().mode).toBe("off");
    // The default stays reachable after a choice.
    fireEvent.change(select, { target: { value: "default" } });
    expect(loadGuidance()).toMatchObject({ chosen: false });
    expect(select.value).toBe("default");
  });

  it("offers everything again only when something was answered", () => {
    row();
    expect(
      screen.queryByRole("button", {
        name: "Offer tours and recommendations again",
      }),
    ).toBeNull();
    cleanup();
    rememberTourAnswered("vault.lock");
    row();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Offer tours and recommendations again",
      }),
    );
    expect(loadGuidance().tours).toEqual([]);
    // The row and its key are gone: the keyboard is on the setting that stays.
    expect(document.activeElement).toBe(
      screen.getByLabelText("Tips on new screens"),
    );
  });
});

// What the setting's default means for tips: a device on which nobody touched
// it still hears the one recommendation after an act.
describe("a helpful tip in the default mode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    recommenderSeams.useDevice = () => ({
      featureOn: () => false,
      featureAvailable: () => true,
      integrationDrawn: (id) => id === "backups",
      approved: [],
    });
    recommenderSeams.backupSaved = () => false;
  });
  afterEach(() => {
    clearNotices();
    Object.assign(recommenderSeams, originalRecommender);
    vi.useRealTimers();
  });

  it.each([
    ["nothing stored", null],
    // Left behind by the build whose unchosen default was off.
    ["an unchosen off", JSON.stringify({ mode: "off", chosen: false })],
  ])("is shown with %s", async (_name, raw) => {
    stored = raw;
    expect(loadGuidance()).toMatchObject({ chosen: false });
    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <Recommender />
      </MemoryRouter>,
    );
    signalRecommendation("item.saved");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(recommenderSeams.delayMs + 5);
    });
    expect(listNotices().map((notice) => notice.id)).toEqual([
      "recommend.backups",
    ]);
    expect(loadGuidance().recommendations).toEqual(["backups"]);
  });
});
