import { expect, it, vi } from "vitest";
import {
  type Control,
  type Goal,
  type Task,
  decide,
  runForm,
} from "./control-decision.js";

function permutations<T>(items: T[]): T[][] {
  if (!items.length) return [[]];
  return items.flatMap((item, i) =>
    permutations(items.filter((_, j) => j !== i)).map((rest) => [
      item,
      ...rest,
    ]),
  );
}
const button = (label: string) => ({ kind: "button", label });
const password = (label: string) => ({ kind: "password", label });
const email = { kind: "email", label: "Email address" };
const current = password("Current password");
const next = password("New password");
const confirm = password("Confirm password");
const save = button("Save changes");
const login = button("Sign in");
const pass = password("Password");
const request = button("Send reset link");
const tasks: [Task, Control[], Goal[]][] = [
  ["change", [current, next, confirm, save], ["current", "new", "new", "save"]],
  ["change", [next, confirm, save], ["new", "new", "save"]],
  ["change", [next, save], ["new", "save"]],
  ["login", [email, pass, login], ["identifier", "password", "login"]],
  ["login", [pass, login], ["password", "login"]],
  ["request", [email, request], ["identifier", "request"]],
];
for (const [task, controls, actions] of tasks) {
  for (const distractor of [
    "Help",
    "Cancel",
    "Delete account",
    "Show password",
  ]) {
    const other = button(distractor);
    for (const order of permutations([...controls, other])) {
      it(`${task} chooses live actions on ${order.map((c) => c.label).join(", ")}`, () => {
        const page: Control[] = order.map((c) => ({ ...c }));
        for (const [i, target] of controls.entries()) {
          const index = order.indexOf(target);
          expect(decide(task, page)).toEqual({ index, action: actions[i] });
          const chosen = page[index];
          if (chosen) chosen.filled = true;
        }
      });
    }
  }
}
it.each(["OTP", "Passkey", "Verification code", "Captcha", "One time code"])(
  "stops on %s",
  (label) => {
    expect(decide("change", [next, save, { kind: "text", label }])).toBeNull();
  },
);
it("stops on conflicting or unknown targets", () => {
  for (const page of [
    [next, next, save],
    [button("Delete account")],
    [password("Unknown")],
    [button("Discard changes")],
    [],
    Array(65).fill(save),
  ])
    expect(decide("change", page)).toBeNull();
});
it.each(["changed", "cleared", "prefilled"])(
  "stops on a %s form without any network",
  async (scenario) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      let changed = false;
      const press = vi.fn(async () => true);
      const submit = {
        observe: async () =>
          changed && scenario === "changed" ? button("Delete account") : save,
        press,
        fill: vi.fn(),
      };
      const input = {
        observe: async () => ({
          ...next,
          filled:
            scenario === "prefilled" || (changed && scenario !== "cleared"),
        }),
        fill: async () => {
          changed = true;
          return true;
        },
        press,
      };
      expect(
        await runForm("change", [
          { port: submit, permit: "save" },
          { port: input, permit: "new" },
        ]),
      ).toBe(false);
      expect(changed).toBe(scenario !== "prefilled");
      expect(press).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
