import { readFileSync } from "node:fs";
import { modelFixture } from "../auth-verification/model-fault.fixture.mjs";

const check = modelFixture("ToastReading", {
  directory: import.meta.dirname,
  limitHeap: false,
  configuration: () =>
    readFileSync(new URL("ToastReading.cfg", import.meta.url)),
});

check(
  "TLC detects a timer that runs while only one input is reading",
  "ReadingHoldsTime",
  undefined,
  ["IF hover \\/ focused\n", "IF hover /\\ focused\n"],
);

check(
  "TLC detects an update that inherits the old remaining time",
  "UpdateRestartsTime",
  undefined,
  [
    "  /\\ remaining' = MaxTicks\n  /\\ action' = \"update\"",
    '  /\\ UNCHANGED remaining\n  /\\ action\' = "update"',
  ],
);
