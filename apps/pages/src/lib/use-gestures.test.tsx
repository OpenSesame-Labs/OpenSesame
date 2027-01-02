/** @vitest-environment jsdom */
import { EMPTY_KEYMAP } from "@opensesame/app-core/lib/keymap/config.js";
import { SHAKE } from "@opensesame/app-core/lib/keymap/gesture-recognizer.js";
import {
  resetKeymap,
  saveKeymap,
} from "@opensesame/app-core/lib/keymap/store.js";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  forgetMotionAccessForTest,
  listenForShake,
  motionAccessSnapshot,
  requestMotionAccess,
  subscribeMotionAccess,
} from "./gesture-motion.js";
import { rowIn, touchEvent, vault } from "./keymap.test-harness.js";
import { registerVaultKeymap } from "./keymap-targets.js";
import { useGestures } from "./use-gestures.js";

function Shell({ showHelp }: { showHelp: () => void }) {
  useGestures({ navigate: vi.fn(), showHelp });
  return null;
}

function mountShell() {
  const showHelp = vi.fn();
  const { unmount } = render(<Shell showHelp={showHelp} />);
  return { showHelp, unmount };
}

type Reading = { x: number; y: number; z: number } | null;
type Prompt = () => Promise<string>;

// Each browser gets its own constructor so permission prompts cannot leak.
function sensor(target: EventTarget) {
  class Sensor extends Event {
    acceleration = null;
    accelerationIncludingGravity: Reading;
    constructor(reading: Reading, at: number) {
      super("devicemotion");
      this.accelerationIncludingGravity = reading;
      Object.defineProperty(this, "timeStamp", { value: at });
    }
  }
  function shake(from: number, jolts: number = SHAKE.hits) {
    for (let i = 0; i <= jolts; i++) {
      const x = i === 0 ? 0 : i % 2 === 1 ? 40 : -40;
      target.dispatchEvent(new Sensor({ x, y: 0, z: 9.8 }, from + i * 150));
    }
  }
  return { Sensor, shake };
}

function stubSensor(prompt?: Prompt, target: EventTarget = window) {
  const device = sensor(target);
  if (prompt) Object.assign(device.Sensor, { requestPermission: prompt });
  vi.stubGlobal("DeviceMotionEvent", device.Sensor);
  return device;
}

function touch(...args: Parameters<typeof touchEvent>) {
  document.dispatchEvent(touchEvent(...args));
}

afterEach(() => {
  cleanup();
  resetKeymap();
  forgetMotionAccessForTest();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("the gesture loadout, live in the shell", () => {
  it("listens for two fingers on the document while mounted, and stops after", () => {
    const items = vault();
    const release = registerVaultKeymap(items);
    const target = rowIn("vtree__rows");
    const swipe = () => {
      const a = { id: 1, x: 100, y: 300, target };
      const b = { id: 2, x: 180, y: 300, target };
      touch("touchstart", [a], [a]);
      touch("touchstart", [a, b], [b]);
      const a2 = { ...a, y: 200 };
      const b2 = { ...b, y: 200 };
      touch("touchmove", [a2, b2], [a2, b2]);
      touch("touchend", [b2], [a2]);
      touch("touchend", [], [b2]);
    };
    const { unmount } = mountShell();
    swipe();
    expect(items.last).toHaveBeenCalledOnce();
    unmount();
    swipe();
    expect(items.last).toHaveBeenCalledOnce();
    release();
  });

  it("listens for a shake only while one is bound and motion is on", () => {
    const { shake } = stubSensor();
    const { showHelp } = mountShell();
    shake(0);
    expect(showHelp).toHaveBeenCalledOnce();

    for (const [time, overrides, count] of [
      [10_000, { motion: false }, 1],
      [20_000, { gestures: { shake: "nop" } }, 1],
      [30_000, {}, 2],
    ] as const) {
      act(() => {
        saveKeymap({ ...EMPTY_KEYMAP, ...overrides });
      });
      shake(time);
      expect(showHelp).toHaveBeenCalledTimes(count);
    }
  });

  it("never reads the sensor where the browser has none", () => {
    const { showHelp } = mountShell();
    const { shake } = sensor(window);
    expect(() => shake(0)).not.toThrow();
    expect(showHelp).not.toHaveBeenCalled();
  });
});

describe("who may read the motion sensor", () => {
  it("reads as unsupported where the browser has none", () => {
    vi.stubGlobal("DeviceMotionEvent", undefined);
    expect(motionAccessSnapshot()).toBe("unsupported");
    const stop = listenForShake(vi.fn());
    stop();
  });

  it("needs no permission where the browser gives none", () => {
    stubSensor();
    expect(motionAccessSnapshot()).toBe("ready");
  });

  it("asks only when told to, and remembers the answer", async () => {
    const prompt = vi.fn(async () => "granted");
    stubSensor(prompt);
    expect(motionAccessSnapshot()).toBe("needs-permission");
    expect(prompt).not.toHaveBeenCalled();
    const heard = vi.fn();
    const off = subscribeMotionAccess(heard);
    expect(await requestMotionAccess()).toBe("granted");
    expect(heard).toHaveBeenCalledOnce();
    off();
  });

  it("reads a refusal, or a prompt that throws, as denied", async () => {
    stubSensor(async () => "denied");
    expect(await requestMotionAccess()).toBe("denied");
    forgetMotionAccessForTest();
    stubSensor(async () => {
      throw new Error("not from a tap");
    });
    expect(await requestMotionAccess()).toBe("denied");
  });

  it("changes nothing where there is no prompt", async () => {
    stubSensor();
    expect(await requestMotionAccess()).toBe("ready");
  });
});

describe("listening for a shake", () => {
  function listen(prompt?: Prompt) {
    const target = new EventTarget();
    const device = stubSensor(prompt, target);
    const onShake = vi.fn();
    const stop = listenForShake(onShake, target);
    onTestFinished(stop);
    return { ...device, target, onShake, stop };
  }

  it("calls back once for a shake and not for a nudge", () => {
    const { shake, onShake, stop } = listen();
    shake(0, 1);
    expect(onShake).not.toHaveBeenCalled();
    shake(5_000);
    expect(onShake).toHaveBeenCalledOnce();
    stop();
  });

  it("ignores readings with nothing in them and other events", () => {
    const { target, Sensor, onShake } = listen();
    target.dispatchEvent(new Sensor(null, 0));
    target.dispatchEvent(new Event("devicemotion"));
    target.dispatchEvent(new Sensor({ x: 1, y: 2, z: Number.NaN }, 10));
    expect(onShake).not.toHaveBeenCalled();
  });

  it("takes the first reading as proof the sensor was allowed", () => {
    const { target, Sensor } = listen(async () => "granted");
    expect(motionAccessSnapshot()).toBe("needs-permission");
    target.dispatchEvent(new Sensor({ x: 0, y: 0, z: 9.8 }, 0));
    expect(motionAccessSnapshot()).toBe("granted");
  });

  it("stops listening when asked", () => {
    const { shake, onShake, stop } = listen();
    stop();
    shake(0);
    expect(onShake).not.toHaveBeenCalled();
  });
});
