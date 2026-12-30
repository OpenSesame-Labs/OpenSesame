/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fieldValue, isDisabled } from "../trusted-contacts.test-support.js";
import {
  installSheetHarness,
  openVaultWith,
  sheetKey,
  someItems,
} from "./circles.test-support.js";
import { withPeople } from "./new-circle.test-support.js";

const h = installSheetHarness();

const clocks = "Set the clocks";
const make = "Make the circle";
const disabled = (name: string) => isDisabled(sheetKey(name));
const mark = async (name: string) =>
  expect(await screen.findByRole("img", { name })).toBeTruthy();

async function rule(names = ["Ada", "Ben", "Cy"], protects?: string) {
  const { user, owner } = await withPeople(h.copies, names, protects);
  await user.click(sheetKey("Set the rule"));
  async function fill(label: string, value: string, warning?: string) {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    await user.type(field, value);
    if (warning) await mark(warning);
  }
  return { user, owner, fill };
}

describe("the rule", () => {
  it("is judged as it is edited: a number the desk refuses is a mark on its field, not a notice", async () => {
    const { fill } = await rule();
    const needed = "Needed";
    expect(fieldValue(await screen.findByLabelText(needed))).toBe("2");
    expect(disabled(clocks)).toBe(false);
    await fill(needed, "4", "Group All needs more guardians than it has.");
    expect(disabled(clocks)).toBe(true);
    await fill(
      needed,
      "1",
      "A 1-of-N group adds no security: use one guardian.",
    );
    await fill(needed, "two", "Needed is a whole number, 1 to 16.");
    await fill(
      needed,
      "3",
      "Group All needs everyone: one refusal or one lost key blocks recovery.",
    );
    expect(disabled(clocks)).toBe(false);
    expect(listNotices()).toEqual([]);
  });

  it("can be two groups, each with its own number, and both needed", async () => {
    const { user } = await rule(["Ada", "Ben", "Cy", "Dee"]);
    await user.click(
      await screen.findByRole("button", { name: "Add a second group" }),
    );
    expect(
      screen.getByRole("button", { name: "2", pressed: true }),
    ).toBeTruthy();
    const group = (name: string) =>
      within(screen.getByRole("radiogroup", { name: `Group for ${name}` }));
    for (const [name, side] of [
      ["Ada", "A"],
      ["Dee", "B"],
    ] as const) {
      expect(fieldValue(screen.getByLabelText(`Needed in group ${side}`))).toBe(
        "2",
      );
      expect(
        group(name).getByRole("button", { name: side, pressed: true }),
      ).toBeTruthy();
    }
    expect(disabled(clocks)).toBe(false);
    for (const name of ["Cy", "Dee"])
      await user.click(group(name).getByRole("button", { name: "A" }));
    await mark("Put someone in each group.");
    expect(disabled(clocks)).toBe(true);
    await user.click(screen.getByRole("button", { name: "One group" }));
    expect(screen.queryByLabelText("Needed in group B")).toBeNull();
    expect(fieldValue(screen.getByLabelText("Needed"))).toBe("2");
    expect(disabled(clocks)).toBe(false);
  });
});

describe("the clocks", () => {
  const minutes = "Minutes to approve";
  const days = "Days a request lasts";
  async function toClocks() {
    h.restores.push(openVaultWith(someItems(), []));
    const form = await rule();
    await form.user.click(await screen.findByRole("button", { name: clocks }));
    await screen.findByLabelText(minutes);
    return form;
  }
  it("mark a number a policy cannot hold on its own field", async () => {
    const { fill } = await toClocks();
    await fill(minutes, "0", "Minutes is 1 to 10,080.");
    expect(disabled(make)).toBe(true);
    await fill(minutes, "10");
    await fill(days, "200", "Days is 1 to 120.");
    expect(listNotices()).toEqual([]);
  });

  it("put the desk's refusal of a window longer than the request on the field it is about", async () => {
    const { fill } = await toClocks();
    await fill(minutes, "10000");
    await fill(days, "1", "The approval window outlasts the request.");
    expect(disabled(make)).toBe(true);
  });

  it("warn when a key may approve by touch alone, and when there is no delay", async () => {
    const { user, fill } = await toClocks();
    const verify = screen.getByRole("switch", {
      name: "Require a PIN or biometric",
    });
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog
        .queryAllByRole("img")
        .some((m) => m.getAttribute("aria-label")?.includes("without a PIN")),
    ).toBe(false);
    await user.click(verify);
    expect(verify.getAttribute("aria-checked")).toBe("false");
    await mark("A key can approve by touch alone, without a PIN or biometric.");
    await fill(
      "Hours before it takes effect",
      "0",
      "With no delay you have no time to notice and cancel a request.",
    );
    expect(disabled(make)).toBe(false);
  });
});

describe("a circle of approvals only", () => {
  it("is made with no payload, no recovery file and no receipts, and is armed at once", async () => {
    const { user, owner } = await rule(["Ada", "Ben"], "Approvals only");
    expect(fieldValue(await screen.findByLabelText("Needed"))).toBe("2");
    await user.click(sheetKey("Set the clocks"));
    expect(
      await screen.findByLabelText("Hours before it takes effect"),
    ).toBeTruthy();
    await user.click(sheetKey("Make the circle"));
    await screen.findByRole("button", { name: "Copy Ada's packet" });
    expect(
      screen.queryByRole("button", { name: "Save the recovery file" }),
    ).toBeNull();
    expect(screen.queryByLabelText("A contact's receipt")).toBeNull();
    expect(screen.getByText("Armed")).toBeTruthy();
    const [circle] = await owner.records.owned();
    expect(circle?.state).toBe("armed");
    expect(circle?.signedPolicy.policy.collection).toBe("Approvals only");
    expect(circle?.signedPolicy.policy.operations).toEqual(["grant-access"]);
    // A packet is dealt, so nothing is lost by waiting; there is just no one to wait for.
    expect(
      screen.getAllByRole("button", { name: /^Copy .*'s packet$/ }),
    ).toHaveLength(2);
  });
});
