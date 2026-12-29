/** @vitest-environment jsdom */
import { testEntry, testRpApp, testRpSource } from "../../rp.test-support.js";
import { RpApp } from "./RpApp.js";
import { sdkBrowserSeams } from "./sdk-browser.js";

testRpSource(import.meta.dirname, "alpha");
const props = {
  name: "RP Alpha",
  clientId: "rp-alpha",
  sector: "https://alpha.example.test",
  port: 5174,
};
testRpApp(props, RpApp, sdkBrowserSeams);
testEntry(
  "mounts RpApp in StrictMode with the alpha relying-party config",
  props,
  () => import("./RpApp.js"),
  () => import("./react-dom.js"),
  () => import("./main.js"),
);
