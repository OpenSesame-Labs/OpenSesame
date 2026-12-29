/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CeremonyEntry } from "./CeremonyEntry.js";
import { SheetFrame } from "./SheetFrame.js";

afterEach(cleanup);

it("lands on the address, then the enabled code field, without stealing focus on resend", () => {
  const sheet = (label: string, disabled = false) => (
    <SheetFrame title="Email" mark={null} onClose={() => {}}>
      <CeremonyEntry
        key={label}
        label={label}
        value=""
        disabled={disabled}
        onValueChange={() => {}}
      />
      <button type="button">Resend</button>
    </SheetFrame>
  );
  const view = render(sheet("Address"));
  expect(document.activeElement).toBe(screen.getByLabelText("Address"));
  view.rerender(sheet("Code", true));
  view.rerender(sheet("Code"));
  expect(document.activeElement).toBe(screen.getByLabelText("Code"));
  const resend = screen.getByText("Resend");
  resend.focus();
  view.rerender(sheet("Code", true));
  view.rerender(sheet("Code"));
  expect(document.activeElement).toBe(resend);
});
