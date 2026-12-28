import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const { parse } = createRequire(
  new URL("../../node_modules/node_modules/", import.meta.url),
)("yaml");

export function readWorkflow(name) {
  const yaml = readFileSync(
    join(repoRootFromHere(), ".github/workflows", `${name}.yml`),
    "utf8",
  );
  return { yaml, workflow: parse(yaml) };
}

export function checkouts(job) {
  return (job.steps ?? []).filter((step) =>
    step.uses?.startsWith("actions/checkout@"),
  );
}
