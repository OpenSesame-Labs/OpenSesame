/**
 * The chrome keys a gate screen keeps in its corner: the theme key, and the
 * seat the help key is drawn in (ADR 0166). One component, so the front door
 * and the unlock form cannot drift on what sits in the corner.
 */

import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from "react";
import { GateHelpSeat } from "../tutorial/gate-seat.js";
import { ThemeToggle } from "./ThemeToggle.js";

export function GateTools({
  tabIndex,
  supportFirst,
}: {
  tabIndex?: number;
  supportFirst?: boolean;
}) {
  return (
    <>
      {supportFirst && <GateHelpSeat />}
      <ThemeToggle tabIndex={tabIndex} />
      {!supportFirst && <GateHelpSeat />}
    </>
  );
}

// Both screens keep native Tab order. Arrows cycle only through available
// choices in this fieldset, even when an import capability is absent.
function moveChoice(event: KeyboardEvent<HTMLButtonElement>) {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.defaultPrevented
  )
    return;
  const button = event.currentTarget;
  const group = button.closest("fieldset");
  if (!group) return;
  const choices = Array.from(
    group.querySelectorAll<HTMLButtonElement>(
      ":scope > .road-option > button:enabled",
    ),
  );
  const index = choices.indexOf(button);
  if (index < 0) return;
  let next = index;
  switch (event.key) {
    case "Home":
      next = 0;
      break;
    case "End":
      next = choices.length - 1;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next--;
      break;
    case "ArrowRight":
    case "ArrowDown":
      next++;
      break;
    default:
      return;
  }
  event.preventDefault();
  choices[(next + choices.length) % choices.length]?.focus();
}

/**
 * Give speech users the short action name and screen reader users the
 * explanation. The description occupies the second row over the full button
 * so the entire visible choice remains one generous pointer target.
 */
export function RoadButton({
  name,
  description,
  descriptionId,
  icon,
  ...props
}: ComponentPropsWithRef<"button"> & {
  name: string;
  description: string;
  descriptionId: string;
  icon: ReactNode;
}) {
  return (
    <div className="road-option">
      <button
        type="button"
        aria-label={name}
        aria-describedby={descriptionId}
        onKeyDown={moveChoice}
        {...props}
      >
        <span className="road__mark" aria-hidden="true">
          {icon}
        </span>
        <span className="road__name">{name}</span>
      </button>
      <span className="road__kind" id={descriptionId}>
        {description}
      </span>
    </div>
  );
}
