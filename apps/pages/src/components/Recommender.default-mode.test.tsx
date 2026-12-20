/** @vitest-environment jsdom */
import {
  guidanceSeams,
  loadGuidance,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Recommender, recommenderSeams } from "./Recommender.js";

const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...recommenderSeams };
let stored: string | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  // Nothing stored: a device on which nobody touched the tips setting.
  stored = null;
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
  recommenderSeams.useDevice = () => ({
    featureOn: () => false,
    featureAvailable: () => true,
    integrationDrawn: (id) => id === "backups",
    approved: [],
  });
  recommenderSeams.backupSaved = () => false;
});
afterEach(() => {
  cleanup();
  clearNotices();
  Object.assign(guidanceSeams, originalGuidance);
  Object.assign(recommenderSeams, originalSeams);
  vi.useRealTimers();
});

describe("the recommender in the default mode", () => {
  it.each([
    ["nothing stored", null],
    // Left behind by the build whose unchosen default was off.
    ["an unchosen off", JSON.stringify({ mode: "off", chosen: false })],
  ])("shows a helpful tip with %s", async (_name, raw) => {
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
