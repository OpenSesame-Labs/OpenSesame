/** @vitest-environment jsdom */
import { testEntry, testRpApp, testRpSource } from "../../rp.test-support.js";
import { RpApp } from "./RpApp.js";
import { sdkBrowserSeams } from "./sdk-browser.js";

testRpSource(import.meta.dirname, "beta");
const props = {
  name: "RP Beta",
  clientId: "rp-beta",
  sector: "https://beta.example.test",
  port: 5175,
};
testRpApp(props, RpApp, sdkBrowserSeams, async () => ({
  RpApp: (await import("./RpApp.js")).RpApp,
  sdkBrowserSeams: (await import("./sdk-browser.js")).sdkBrowserSeams,
}));
testEntry(
  "mounts the beta relying party into the #root element",
  props,
  () => import("./RpApp.js"),
  () => import("./react-dom.js"),
  () => import("./main.js"),
);
