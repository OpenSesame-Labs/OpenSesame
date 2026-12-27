import { currentGuest } from "@opensesame/app-core/lib/live/session.js";
import { fireEvent, render, type within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { LiveJoinRoute } from "./LiveJoinRoute.js";

export function openJoin(): HTMLElement {
  const { container } = render(
    <MemoryRouter>
      <LiveJoinRoute />
    </MemoryRouter>,
  );
  return container;
}

/** The joiner asks: the request code the page made for them to send. */
export async function ask(joiner: ReturnType<typeof within>, name: string) {
  fireEvent.change(joiner.getByLabelText("Your name"), {
    target: { value: name },
  });
  fireEvent.click(joiner.getByRole("button", { name: "Ask to join" }));
  await joiner.findByRole("button", { name: "Copy your join request" });
  const status = currentGuest()?.status;
  return status?.at === "request" ? status.code : "";
}

/** A code, pasted into a labelled field and committed with its key. */
export function paste(
  where: ReturnType<typeof within>,
  label: string,
  key: string,
  text: string,
) {
  fireEvent.change(where.getByLabelText(label), { target: { value: text } });
  fireEvent.click(where.getByRole("button", { name: key }));
}
