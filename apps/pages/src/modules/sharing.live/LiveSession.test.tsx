/** @vitest-environment jsdom */
/**
 * A live session through the screens people use (ADR 0150): the owner's
 * Settings panel starts it, the joiner's `/live` screen asks, the owner lets
 * them in, and a concealed value crosses only when asked for. The two sealed
 * pairing codes are passed by hand, as people pass them; no server of any
 * kind is involved. The peers are fakes (real WebRTC: verify:live-join).
 */
import {
  holdLiveLink,
  parseLiveLink,
} from "@opensesame/app-core/lib/live/link.js";
import {
  currentGuest,
  currentHost,
} from "@opensesame/app-core/lib/live/session.js";
import { webRtc } from "@opensesame/app-core/lib/live/webrtc.js";
import { createItem } from "@opensesame/vault-core";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { withPassword } from "../../sections/vault/account.test-support.js";
import {
  githubPassword as SECRET,
  ask,
  github,
  installLiveTests,
  openJoin,
  paste,
  host as prepareHost,
  renderJoin,
  type as typeField,
} from "./live-focus-test-support.js";
import { liveUiSeams } from "./live-hooks.js";

const bank = createItem("account", "Bank");
withPassword(bank, "not shared");

const network = installLiveTests([github, bank]);

async function startHosting(
  admission: "invite" | "open" = "invite",
  values: "read" | "use" | "edit" = "read",
) {
  const panel = await prepareHost(admission, values);
  fireEvent.click(panel.getByRole("button", { name: "Share this vault" }));
  return { panel };
}

async function openSessionRequest() {
  const { panel } = await startHosting("open");
  await panel.findByRole("img", { name: "Live" });
  const host = currentHost();
  expect(host?.code).toBeNull();
  holdLiveLink(host?.link ?? null);
  const joiner = openJoin();
  expect(joiner.queryByLabelText("Code")).toBeNull();
  const request = await ask(joiner, "Grace");
  paste(panel, "Paste a join request", "Read the request", request);
  await panel.findByRole("button", { name: "Copy the reply code for Grace" });
  expect(panel.queryByRole("button", { name: "Let Grace in" })).toBeNull();
  return joiner;
}

describe("a live session, owner to joiner, paired by hand", () => {
  it("lets in a joiner who holds the link and the code, and hands over one value on request", async () => {
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    const host = currentHost();
    expect(host?.code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);

    holdLiveLink(host?.link ?? null);
    const joiner = openJoin();
    expect(joiner.getByRole("img", { name: "Link in hand" })).toBeTruthy();
    typeField(joiner.getByLabelText("Code"), (host?.code ?? "").toLowerCase());
    const request = await ask(joiner, "Ada Lovelace");
    expect(request).toMatch(/^osl-request\./);
    // A space cannot appear in a base64url code by chance.
    expect(request).not.toContain("Ada Lovelace");

    const created = network().created;
    paste(panel, "Paste a join request", "Read the request", request);
    const admit = await panel.findByRole("button", {
      name: "Let Ada Lovelace in",
    });
    // Asking made the owner no peer: nothing of the owner has left yet.
    expect(network().created).toBe(created);
    fireEvent.click(admit);
    await panel.findByRole("button", {
      name: "Copy the reply code for Ada Lovelace",
    });
    const reply = currentHost()?.state.guests[0]?.reply ?? "";
    expect(reply).toMatch(/^osl-reply\./);

    paste(joiner, "The owner's reply code", "Connect", reply);
    await joiner.findByRole("img", { name: "Joined Team" });
    expect(joiner.getByText("octo")).toBeTruthy();
    expect(joiner.queryByText("Bank")).toBeNull();
    expect(joiner.queryByText(SECRET)).toBeNull();

    fireEvent.click(
      joiner.getByRole("button", { name: "Reveal GitHub Password" }),
    );
    await waitFor(() => expect(joiner.getByText(SECRET)).toBeTruthy());
    await panel.findByRole("list", { name: "Handed out" });

    // Ending it drops everything the joiner held.
    fireEvent.click(
      panel.getByRole("button", {
        name: "End the session for everyone",
      }),
    );
    fireEvent.click(panel.getByRole("button", { name: "End for everyone" }));
    await joiner.findByRole("img", { name: "The session ended" });
    expect(joiner.queryByText(SECRET)).toBeNull();
    expect(joiner.queryByText("octo")).toBeNull();
  });

  it("counts a request made with the wrong code, and says so", async () => {
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    const host = currentHost();
    holdLiveLink(host?.link ?? null);
    const joiner = openJoin();
    typeField(
      joiner.getByLabelText("Code"),
      host?.code === "BCDF-GHJK" ? "BCDF-GHJL" : "BCDF-GHJK",
    );
    const request = await ask(joiner, "Mallory");
    paste(panel, "Paste a join request", "Read the request", request);
    await panel.findByRole("img", { name: "Not for this session (1 of 5)" });
    expect(panel.queryByText("Mallory")).toBeNull();
  });

  it("refuses a reply that is not for this request", async () => {
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    holdLiveLink(currentHost()?.link ?? null);
    const joiner = openJoin();
    typeField(joiner.getByLabelText("Code"), currentHost()?.code ?? "");
    await ask(joiner, "Ada");
    paste(joiner, "The owner's reply code", "Connect", "osl-reply.nope.nope");
    await joiner.findByRole("img", {
      name: "That reply is not for this request",
    });
  });

  it("copy only does not write secret plaintext to the guest clipboard", async () => {
    const written: string[] = [];
    Object.assign(vaultHooksSeams, {
      useCopySecret: () => async (value: string) => {
        written.push(value);
        return "copied" as const;
      },
    });
    const { panel } = await startHosting("invite", "use");
    await panel.findByRole("img", { name: "Live" });
    const host = currentHost();
    holdLiveLink(host?.link ?? null);
    const joiner = openJoin();
    typeField(joiner.getByLabelText("Code"), host?.code ?? "");
    const request = await ask(joiner, "Ada Lovelace");
    paste(panel, "Paste a join request", "Read the request", request);
    fireEvent.click(
      await panel.findByRole("button", { name: "Let Ada Lovelace in" }),
    );
    await panel.findByRole("button", {
      name: "Copy the reply code for Ada Lovelace",
    });
    paste(
      joiner,
      "The owner's reply code",
      "Connect",
      currentHost()?.state.guests[0]?.reply ?? "",
    );
    await joiner.findByRole("img", { name: "Joined Team" });
    expect(joiner.queryByText(SECRET)).toBeNull();
    const copyPassword = joiner.queryByRole("button", {
      name: "Copy GitHub Password",
    });
    if (copyPassword) fireEvent.click(copyPassword);
    expect(copyPassword).toBeNull();
    expect(
      joiner.queryByRole("button", { name: "Reveal GitHub Password" }),
    ).toBeNull();
    expect(written).not.toContain(SECRET);
  });

  it("asks for no code in an open session, and replies at once", async () => {
    const joiner = await openSessionRequest();
    paste(
      joiner,
      "The owner's reply code",
      "Connect",
      currentHost()?.state.guests[0]?.reply ?? "",
    );
    await joiner.findByRole("img", { name: "Joined Team" });
    expect(
      joiner.getByRole("button", { name: "Copy GitHub Password" }),
    ).toBeTruthy();
  });

  it("shows connection advice once and lets the joiner start over", async () => {
    const joiner = await openSessionRequest();
    // Accept the reply but leave the data channel pending, as happens when
    // gathering finishes without a usable network path.
    const peer = network().peers.find((candidate) => !candidate.answering);
    if (!peer) throw new Error("Missing joiner");
    peer.setRemoteDescription = async () => {};
    paste(
      joiner,
      "The owner's reply code",
      "Connect",
      currentHost()?.state.guests[0]?.reply ?? "",
    );
    const progress = await joiner.findByTestId("live-join-ice");
    await waitFor(() =>
      expect(progress.textContent).toContain("No network path found"),
    );
    expect(joiner.getAllByText(/No network path found/)).toHaveLength(1);
    fireEvent.click(joiner.getByRole("button", { name: "Start over" }));
    expect(currentGuest()).toBeNull();
    expect(joiner.queryByTestId("live-join-ice")).toBeNull();
  });

  it("keeps what the joiner typed when the screen mounts again", async () => {
    // Committing the join road's consent re-plans the page, and the screen
    // can mount a second time after the person has started typing.
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    holdLiveLink(currentHost()?.link ?? null);
    const first = renderJoin();
    const typed = within(first.container);
    typeField(typed.getByLabelText("Code"), currentHost()?.code ?? "");
    typeField(typed.getByLabelText("Your name"), "Ada");
    first.unmount();
    const again = openJoin();
    expect(again.getByRole("img", { name: "Link in hand" })).toBeTruthy();
    expect(again.getByLabelText<HTMLInputElement>("Your name").value).toBe(
      "Ada",
    );
    expect(
      again
        .getByRole("button", { name: /^Ask to join$/ })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  it("says why when this browser cannot make a request, and keeps what was typed", async () => {
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    holdLiveLink(currentHost()?.link ?? null);
    liveUiSeams.transport = webRtc(() => {
      throw new Error("no WebRTC here");
    });
    const joiner = openJoin();
    typeField(joiner.getByLabelText("Code"), currentHost()?.code ?? "");
    typeField(joiner.getByLabelText("Your name"), "Ada");
    fireEvent.click(joiner.getByRole("button", { name: "Ask to join" }));
    await joiner.findByRole("img", {
      name: "This browser could not make a request code",
    });
    expect(joiner.getByLabelText<HTMLInputElement>("Your name").value).toBe(
      "Ada",
    );
  });

  it("shows the pasted session link and refuses one that does not parse", async () => {
    const { panel } = await startHosting();
    await panel.findByRole("img", { name: "Live" });
    const link =
      panel.getByText(
        /^https:\/\/example\.test\/OpenSesame\/\?join=[A-Za-z0-9_-]{12}#live=/,
      ).textContent ?? "";
    const joiner = openJoin();
    const field = joiner.getByLabelText<HTMLInputElement>("Session link");
    expect(field.type).toBe("text");
    typeField(field, "https://example.test/#nope");
    expect(
      joiner.getByRole("img", { name: "Not a live-session link" }),
    ).toBeTruthy();
    const ask = joiner.getByRole("button", {
      name: /Ask to join\. Paste a live-session link that parses/,
    });
    expect(ask.hasAttribute("disabled")).toBe(true);
    fireEvent.change(field, { target: { value: link } });
    expect(field.value).toBe(link);
    expect(new URL(link).searchParams.get("join")).toBe(
      currentHost()?.link.owner.slice(0, 12),
    );
    expect(parseLiveLink(field.value)).toEqual(currentHost()?.link);
    expect(
      joiner.queryByRole("img", { name: "Not a live-session link" }),
    ).toBeNull();
    expect(link).not.toContain(SECRET);
    expect(joiner.queryByText(SECRET)).toBeNull();
  });
});
