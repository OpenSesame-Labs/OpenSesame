/** @vitest-environment jsdom */
import { testEntry, testRpSource } from "../../rp.test-support.js";

testRpSource(import.meta.dirname, "beta");
testEntry(
  "mounts the beta relying party into the #root element",
  {
    name: "RP Beta",
    clientId: "rp-beta",
    sector: "https://beta.example.test",
    port: 5175,
  },
  () => import("./RpApp.js"),
  () => import("./react-dom.js"),
  () => import("./main.js"),
);
