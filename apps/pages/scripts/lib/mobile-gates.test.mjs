import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doorRoads } from "./mobile-gates.mjs";

describe("doorRoads", () => {
  it("checks the import road by the accessible name on the door", async () => {
    const contract = readFileSync(
      new URL("./front-door-contract.mjs", import.meta.url),
      "utf8",
    );
    expect(contract).toContain('"Import passwords from a file"');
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
    expect(names).toContain("Import passwords from a file");
    expect(names).not.toContain("Import passwords");
    expect(notes).toContain(
      'front-door: "Import passwords from a file" is offered',
    );
  });
});
