import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { RunnerStepOutcome } from "@opensesame/api-client";

// No step list here. Await the Rust executor's next request after every outcome.
export async function rotationHost(
  change: string,
  confirm: boolean,
  handle: string,
) {
  const child = spawn(
    "../../target/debug/examples/loopback_recovery",
    [change, String(confirm), handle],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  child.on("error", () => child.stdout.destroy());
  const read = async () => {
    const item = await lines.next();
    if (item.done)
      throw Error(
        "Build the rotation-web loopback_recovery example before running this suite",
      );
    return JSON.parse(item.value);
  };
  let next = await read();
  return {
    request: () => next,
    async answer(outcome: RunnerStepOutcome) {
      child.stdin.write(JSON.stringify(outcome) + "\n");
      next = await read();
      return next.completed;
    },
    close: () => child.kill(),
  };
}
