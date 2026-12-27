/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormCommit } from "./FormCommit.js";

afterEach(() => cleanup());

describe("FormCommit", () => {
  it("puts the disabled reason on the commit key's accessible name", () => {
    render(
      <FormCommit
        label="Ask to join"
        disabled
        disabledReason="Enter your name"
      />,
    );
    const key = screen.getByRole("button", {
      name: "Ask to join. Enter your name",
    });
    expect(key.hasAttribute("disabled")).toBe(true);
  });
});

it("tapping a verb submits only its own form and respects native validation", () => {
  const submit = vi.fn();
  const other = vi.fn();
  render(
    <>
      <FormCommit label="Connect" onClick={other} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input required aria-label="Name" />
        <FormCommit label="Save" />
      </form>
    </>,
  );
  fireEvent.click(screen.getByText("Save"));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Example" },
  });
  fireEvent.click(screen.getByText("Save"));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(other).not.toHaveBeenCalled();
});

it("blocks both targets while busy and restores the same action afterwards", () => {
  const act = vi.fn();
  const { rerender } = render(
    <FormCommit label="Connect" busy onClick={act} />,
  );
  fireEvent.click(screen.getByText("Connect"));
  fireEvent.click(screen.getByRole("button"));
  expect(act).not.toHaveBeenCalled();
  rerender(<FormCommit label="Connect" onClick={act} />);
  fireEvent.click(screen.getByText("Connect"));
  expect(act).toHaveBeenCalledTimes(1);
});
