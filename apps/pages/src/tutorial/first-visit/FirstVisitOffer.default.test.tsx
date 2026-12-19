/** @vitest-environment jsdom */
/**
 * What a device that never chose a mode gets (ADR 0221): the screen's tour
 * starts itself, except in a browser a script drives, where it is offered.
 */
import {
  forgetSessionAnswers,
  guidanceSeams,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../support-context.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { FirstVisitOffer, firstVisitSeams } from "./FirstVisitOffer.js";

// Every requirement holds: the gate is not what this suite is about.
const GATE = { holds: () => true };
const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...firstVisitSeams };
let stored: string | null = null;
let seat: HTMLElement;
const offered = () => within(seat).queryByRole("complementary");

function visit() {
  const { support, started } = stubSupportController("/settings/danger");
  const mounted = render(
    <SupportContext.Provider value={support}>
      <FirstVisitOffer />
    </SupportContext.Provider>,
  );
  act(() => {
    vi.advanceTimersByTime(firstVisitSeams.delayMs + 5);
  });
  return { started, mounted };
}

beforeEach(() => {
  vi.useFakeTimers();
  stored = null;
  seat = document.createElement("div");
  seat.dataset.firstVisitOffer = "shell";
  document.body.append(seat);
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
  firstVisitSeams.modalOpen = () => false;
  firstVisitSeams.editing = () => false;
  firstVisitSeams.driven = () => false;
  firstVisitSeams.useGate = () => GATE;
  forgetSessionAnswers();
});
afterEach(() => {
  cleanup();
  seat.remove();
  Object.assign(guidanceSeams, originalGuidance);
  Object.assign(firstVisitSeams, originalSeams);
  clearNotices();
  vi.useRealTimers();
});

describe("the first-visit default", () => {
  it.each([
    ["a new device", null],
    ["an unchosen auto", { mode: "auto", chosen: false }],
    // Left behind by the build that made tutorials opt-in by default.
    ["an unchosen off", { mode: "off", chosen: false }],
  ])("starts the screen's tour itself on %s", (_name, record) => {
    stored = record && JSON.stringify(record);
    const { started } = visit();
    expect(offered()).toBeNull();
    expect(started).toHaveLength(1);
  });

  it("offers instead of starting when a script drives the browser", () => {
    firstVisitSeams.driven = () => true;
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).not.toBeNull();
  });

  it("honours a chosen auto even in a driven browser", () => {
    firstVisitSeams.driven = () => true;
    setGuidanceMode("auto");
    expect(visit().started).toHaveLength(1);
  });

  it("stays quiet when a person chose to be asked first", () => {
    setGuidanceMode("off");
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).toBeNull();
  });
});
