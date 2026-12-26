import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { doorRoads } from "./mobile-gates.mjs";

describe("doorRoads", () => {
  it("checks the import road by the accessible name on the door", async () => {
    const contract = readFileSync(
      new URL("./front-door-contract.mjs", import.meta.url),
      "utf8",
    );
    assert.ok(contract.includes('"Import passwords from a file"'));
    const names = [];
    const notes = [];
    const page = {
      getByRole(_role, options) {
        names.push(options.name);
        return { count: async () => 1 };
      },
    };
    await doorRoads(page, (label) => label, {
      check(_ok, note) {
        notes.push(note);
      },
    });
    assert.ok(names.includes("Import passwords from a file"));
    assert.equal(names.includes("Import passwords"), false);
    assert.ok(
      notes.includes('front-door: "Import passwords from a file" is offered'),
    );
  });
});
