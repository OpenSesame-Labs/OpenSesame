/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { toB64url } from "@opensesame/app-core/lib/quorum/bytes.js";
import {
  type Armed,
  Clock,
  armedCircle,
  device,
  oneGroup,
} from "@opensesame/app-core/lib/quorum/desk/harness.test-support.js";
import {
  askToShare,
  readDraft,
  reissue,
} from "@opensesame/app-core/lib/quorum/desk/index.js";
import { PAYLOAD } from "@opensesame/app-core/lib/quorum/world.test-support.js";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CirclesPanel } from "../CirclesPanel.js";
import { declareTargets, deskOf } from "../trusted-contacts.test-support.js";
import {
  addContact,
  installSheetHarness,
  serveLiveDesk,
  sheetKey,
} from "./circles.test-support.js";
import { InviteMoreSheet } from "./InviteMoreSheet.js";
import { makeCircle } from "./new-circle.test-support.js";

const h = installSheetHarness(declareTargets);

async function panel(armed: Pick<Armed, "owner">) {
  const live = serveLiveDesk(armed.owner);
  h.restores.push(live.restore);
  await live.ready;
  const user = userEvent.setup();
  render(<CirclesPanel />);
  return { user, live };
}

async function openCircle(circle: Pick<Armed, "owner">) {
  const { user, live } = await panel(circle);
  await user.click(screen.getByRole("button", { name: "Open Family" }));
  const sheet = await screen.findByRole("dialog", { name: "Family" });
  return { user, live, sheet };
}

const dialog = () => screen.getByRole("dialog");

describe("the Circles panel", () => {
  it("has one key on its head, a target for the walkthrough, and one key on each circle's row", async () => {
    const armed = await armedCircle(new Clock());
    await panel(armed);
    const head = screen.getByRole("group", { name: "Circles commands" });
    const keys = within(head).getAllByRole("button");
    expect(keys.map((k) => k.getAttribute("aria-label"))).toEqual([
      "Start a circle",
    ]);
    expect(keys[0]?.getAttribute("title")).toBe("Start a circle");
    expect(keys[0]?.getAttribute("data-guide-targets")).toContain("circle.new");
    const row = screen
      .getByRole("heading", { level: 3, name: "Family" })
      .closest("li");
    if (!row) throw new Error("no row");
    const open = within(row).getByRole("button", { name: "Open Family" });
    expect(open.getAttribute("title")).toBe("Open Family");
    expect(within(row).getAllByRole("button")).toHaveLength(1);
  });

  it("starts a circle from the head key and gives the keyboard back to it", async () => {
    const armed = await armedCircle(new Clock());
    const { user } = await panel(armed);
    const head = screen.getByRole("button", { name: "Start a circle" });
    head.focus();
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("dialog", { name: "Start a circle" }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(sheetKey("Close"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(head);
  });
});

describe("a circle's sheet", () => {
  it("shows the rule, the epoch, what it protects, who holds a share, and no secret", async () => {
    const armed = await armedCircle(new Clock());
    const { sheet } = await openCircle(armed);
    expect(within(sheet).getByText("2 of 3")).toBeTruthy();
    expect(within(sheet).getByText("Epoch")).toBeTruthy();
    expect(within(sheet).getByText("Emergency")).toBeTruthy();
    expect(within(sheet).getByRole("img", { name: /^Armed/ })).toBeTruthy();
    for (const name of ["Ada", "Ben", "Cy"]) {
      expect(
        await within(sheet).findByRole("img", {
          name: `${name} holds a share`,
        }),
      ).toBeTruthy();
    }
    const commands = within(sheet).getByRole("group", {
      name: "Circle commands",
    });
    expect(
      within(commands)
        .getAllByRole("button")
        .map((k) => k.getAttribute("aria-label")),
    ).toEqual([
      "Invite more people",
      "Change the circle",
      "Ask contacts to approve a share",
      "Cancel a request",
    ]);
    const [owned] = await armed.owner.records.owned();
    expect(document.body.innerHTML).not.toContain(
      toB64url(owned?.ownerSecretKey ?? new Uint8Array()),
    );
    expect(listNotices()).toEqual([]);
  });

  it("says who is still to take their part after a change, and warns when everyone is needed", async () => {
    const clock = new Clock();
    const armed = await armedCircle(clock, { threshold: 3 });
    await reissue(armed.owner, armed.circleId, {
      drop: [],
      rule: oneGroup(armed.guardianIds, 3),
      payload: PAYLOAD,
    });
    const { sheet } = await openCircle(armed);
    expect(
      await within(sheet).findByRole("img", {
        name: "Waiting for Ada's receipt",
      }),
    ).toBeTruthy();
    expect(
      within(sheet).queryByRole("img", { name: "Ada holds a share" }),
    ).toBeNull();
    expect(
      within(sheet).getByRole("img", { name: /^Waiting for contacts/ }),
    ).toBeTruthy();
    expect(
      within(sheet).getByRole("img", {
        name: "Group all needs everyone: one refusal or one lost key blocks recovery.",
      }),
    ).toBeTruthy();
  });

  it("has no share marks on a circle of approvals only", async () => {
    const armed = await armedCircle(new Clock(), { recovers: false });
    const { sheet } = await openCircle(armed);
    expect(within(sheet).getByText("Emergency")).toBeTruthy();
    expect(
      within(sheet).queryByRole("img", { name: /holds a share|Waiting for/ }),
    ).toBeNull();
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(3);
  });

  it("gives the sheet to a ceremony and takes it back with the keyboard on the key that opened it", async () => {
    const armed = await armedCircle(new Clock());
    const { user } = await openCircle(armed);
    await user.click(sheetKey("Cancel a request"));
    expect(
      await screen.findByRole("dialog", { name: "Cancel a request" }),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Family" })).toBeNull();
    await user.keyboard("{Escape}");
    await screen.findByRole("dialog", { name: "Family" });
    expect(document.activeElement).toBe(sheetKey("Cancel a request"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Open Family" }),
    );
  });

  it("lists a request waiting on the contacts and opens it where it stands", async () => {
    const armed = await armedCircle(new Clock(), { recovers: false });
    await askToShare(armed.owner, armed.circleId, {
      principalId: "local_5f5a5c1e-0000-4000-8000-000000000001",
      resourceKind: "item",
      resourceId: "bank-login",
      resourceLabel: "Bank login",
      policy: "read",
      durationSeconds: 3600,
    });
    const { user, sheet } = await openCircle(armed);
    const list = await within(sheet).findByRole("list", { name: "Requests" });
    expect(within(list).getByText("Bank login · read")).toBeTruthy();
    expect(within(list).getByText("0 of 3 approved")).toBeTruthy();
    expect(
      within(list).getByRole("img", { name: /^Collecting approvals until / }),
    ).toBeTruthy();
    await user.click(
      within(list).getByRole("button", {
        name: "Open the request for Bank login",
      }),
    );
    const ask = await screen.findByRole("dialog", {
      name: "Ask contacts to approve a share",
    });
    expect(
      await within(ask).findByRole("button", { name: "Copy request" }),
    ).toBeTruthy();
    expect(within(ask).getByLabelText("Approvals")).toBeTruthy();
  });
});

describe("retiring a circle", () => {
  it("takes two presses, forgets the circle, closes the sheet and puts the keyboard on the head key", async () => {
    const armed = await armedCircle(new Clock());
    const { user } = await openCircle(armed);
    const retire = sheetKey("Retire this circle");
    await user.click(retire);
    // The first press only changes what the key says.
    expect(await armed.owner.records.owned()).toHaveLength(1);
    const again = sheetKey("Retire this circle for good");
    expect(again).toBe(retire);
    await user.click(again);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await armed.owner.records.owned()).toEqual([]);
    expect(screen.getByRole("img", { name: "No circles yet." })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Start a circle" }),
      ),
    );
    expect(listNotices()).toEqual([]);
  });

  it("shows a circle that would not go on the key and in the tray, and puts the key back", async () => {
    const armed = await armedCircle(new Clock());
    const owner = armed.owner;
    const records = owner.records;
    Object.assign(owner, {
      records: {
        ...records,
        removeOwned: async () => {
          throw new Error("disk");
        },
      },
    });
    const { user } = await openCircle(armed);
    await user.click(sheetKey("Retire this circle"));
    await user.click(sheetKey("Retire this circle for good"));
    expect(
      await within(dialog()).findByRole("img", {
        name: "That step did not finish.",
      }),
    ).toBeTruthy();
    expect(sheetKey("Retire this circle")).toBeTruthy();
    await waitFor(() =>
      expect(
        listNotices().some((n) => n.id === "trusted-contacts:circle-retire"),
      ).toBe(true),
    );
    expect(await records.owned()).toHaveLength(1);
  });

  it("closes the sheet of a circle that is gone when the records are read again", async () => {
    const armed = await armedCircle(new Clock());
    const { live } = await openCircle(armed);
    await armed.owner.records.removeOwned(armed.circleId);
    await act(() => live.refresh());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("img", { name: "No circles yet." })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Start a circle" }),
      ),
    );
  });
});

describe("a circle closed halfway through being dealt", () => {
  it("is kept for a circle of approvals only, with no file and no receipts to wait for", async () => {
    const made = await makeCircle(h.copies, ["Ada", "Ben"], "Approvals only");
    await made.user.click(sheetKey("Close"));
    cleanup();
    const { user, sheet } = await openCircle(made);
    // It is armed from the start, and still has people to hand a packet to.
    expect(within(sheet).getByRole("img", { name: /^Armed/ })).toBeTruthy();
    await user.click(
      await screen.findByRole("button", { name: "Hand out the packets" }),
    );
    const packets = within(
      await screen.findByRole("dialog", { name: "Hand out the packets" }),
    );
    expect(
      await packets.findByRole("button", { name: "Copy Ada's packet" }),
    ).toBeTruthy();
    expect(
      packets.getByRole("button", { name: "Copy Ben's packet" }),
    ).toBeTruthy();
    expect(
      packets.queryByRole("button", { name: "Save the recovery file" }),
    ).toBeNull();
    expect(packets.queryByLabelText("A contact's receipt")).toBeNull();
  });
});

describe("a circle with nothing to hand out", () => {
  it("offers no packets: the key is not drawn once every contact holds a share", async () => {
    const armed = await armedCircle(new Clock());
    const { sheet } = await openCircle(armed);
    await within(sheet).findByRole("img", { name: "Ada holds a share" });
    expect(
      within(sheet).queryByRole("button", { name: "Hand out the packets" }),
    ).toBeNull();
  });
});

async function openInvitation(armed: Armed) {
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <InviteMoreSheet
      desk={await deskOf(armed.owner)}
      circleId={armed.circleId}
      onClose={onClose}
    />,
  );
  await screen.findByRole("button", { name: "Copy invitation" });
  async function copyInvitation() {
    await user.click(screen.getByRole("button", { name: "Copy invitation" }));
    return h.copies.at(-1) ?? "";
  }
  return { user, onClose, copyInvitation };
}

describe("inviting more people to a circle", () => {
  it("makes an invitation for the circle that exists and takes answers to it, with no way to set a rule", async () => {
    const clock = new Clock();
    const armed = await armedCircle(clock);
    const { user, copyInvitation } = await openInvitation(armed);
    expect(
      screen.getByRole("dialog", { name: "Invite more people" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set the rule" })).toBeNull();
    const invite = await copyInvitation();
    expect(invite.startsWith("osq1.invite.")).toBe(true);
    await addContact(user, invite, "Dee", device(clock));
    expect(
      (await readDraft(armed.owner, armed.circleId))?.guardians.map(
        (g) => g.name,
      ),
    ).toEqual(["Dee"]);
    // The circle itself is not changed by inviting.
    expect(
      (await armed.owner.records.owned())[0]?.signedPolicy.policy.guardians,
    ).toHaveLength(3);
  });

  it("picks an invitation round up again with the people who answered it, and lets an empty one go", async () => {
    const clock = new Clock();
    const armed = await armedCircle(clock);
    const first = await openInvitation(armed);
    const invite = await first.copyInvitation();
    await addContact(first.user, invite, "Dee", device(clock));
    await first.user.click(sheetKey("Close"));
    expect(first.onClose).toHaveBeenCalled();
    cleanup();

    const again = await openInvitation(armed);
    expect(
      await screen.findByRole("img", { name: "Dee has answered" }),
    ).toBeTruthy();
    expect(await again.copyInvitation()).toBe(invite);
    await again.user.click(screen.getByRole("button", { name: "Remove Dee" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("img", { name: "Dee has answered" }),
      ).toBeNull(),
    );
    await again.user.click(sheetKey("Close"));
    await waitFor(async () =>
      expect(await readDraft(armed.owner, armed.circleId)).toBeNull(),
    );
  });
});
