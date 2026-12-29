/** @vitest-environment jsdom */
import { testEntry, testRpSource } from "../../rp.test-support.js";

testRpSource(import.meta.dirname, "alpha");
testEntry(
  "mounts RpApp in StrictMode with the alpha relying-party config",
  {
    name: "RP Alpha",
    clientId: "rp-alpha",
    sector: "https://alpha.example.test",
    port: 5174,
  },
  () => import("./RpApp.js"),
  () => import("./react-dom.js"),
  () => import("./main.js"),
);
