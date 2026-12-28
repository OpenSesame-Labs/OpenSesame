import { expect, it } from "vitest";
import { canPlanLogin } from "./preflight";

const base = { filled: false, disabled: false };
const fields = [
  { ...base, kind: "email", label: "Email", autocomplete: "username" },
  {
    ...base,
    kind: "password",
    label: "Password",
    autocomplete: "current-password",
  },
  {
    ...base,
    kind: "button",
    label: "Sign in",
    autocomplete: "",
    disabled: true,
  },
];
it("previews a complete login without mutating the observed board", () => {
  expect(canPlanLogin(fields)).toBe(true);
  expect(fields.every((f) => !f.filled)).toBe(true);
});
it("declines incomplete, prefilled and passwordless login boards", () => {
  expect(canPlanLogin(fields.slice(0, 2))).toBe(false);
  expect(canPlanLogin(fields.map((f) => ({ ...f, filled: true })))).toBe(false);
  expect(
    canPlanLogin(
      fields.map((f) =>
        f.kind === "button" ? { ...f, label: "Use passkey" } : f,
      ),
    ),
  ).toBe(false);
});
