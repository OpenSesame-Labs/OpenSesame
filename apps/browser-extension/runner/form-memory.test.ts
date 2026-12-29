import { expect, it } from "vitest";
import { planForm } from "./standard";
import type { StandardField } from "./standard-page";
import { rig } from "./test-support/rig";
import { RP } from "./test-support/site";
import { RunnerVault } from "./vault";

const profile = {
  login: `${RP}/login`,
  account: `${RP}/me`,
  change: `${RP}/change`,
};

async function walk(
  vault: RunnerVault,
  label: string,
  confirmed = true,
  urls = profile,
) {
  const memory = await vault.formMemory(new URL(urls.login).origin, urls);
  const fields: StandardField[] = [
    {
      kind: "email",
      label,
      autocomplete: "username",
      disabled: false,
      filled: false,
    },
    {
      kind: "password",
      label: "Password",
      autocomplete: "current-password",
      disabled: false,
      filled: false,
    },
    {
      kind: "button",
      label: "Sign in",
      autocomplete: "",
      disabled: false,
      filled: false,
    },
  ];
  let calls = 0;
  for (let i = 0; i < 3; i++) {
    const expected = {
      index: i,
      action: ["identifier", "password", "login"][i],
    };
    const move = await memory.choose(fields, () => {
      calls++;
      return planForm(fields, "login");
    });
    expect(move).toEqual(expected);
    const field = move && fields[move.index];
    if (!field) throw new Error("missing decision");
    field.filled = true;
  }
  memory.userStep("verification");
  await memory.finish(confirmed);
  return calls;
}

it("reuses multiple confirmed form variants after restart and drops only the failed one", async () => {
  const { vault, kv } = await rig();
  expect(await walk(vault, "Email", false)).toBe(3);
  expect(await walk(vault, "Email")).toBe(3);
  expect(await walk(vault, "Email address")).toBe(3);
  const fresh = new RunnerVault(kv);
  expect(await walk(fresh, "Email")).toBe(0);
  expect(await walk(fresh, "Email address", false)).toBe(0);
  expect(await walk(fresh, "Email address")).toBe(3);
  expect(await walk(fresh, "Email")).toBe(0);
  expect(
    await walk(fresh, "Email", true, { ...profile, login: `${RP}/other` }),
  ).toBe(3);
  expect(
    await walk(fresh, "Email", true, {
      ...profile,
      login: "https://another.example/login",
      change: "https://another.example/change",
      account: "https://another.example/account",
    }),
  ).toBe(3);
  await fresh.removeEntry("https://another.example");
  const [name] = await kv.names("forms.");
  if (!name) throw new Error("missing sealed memory");
  expect(name).not.toContain(RP);
  const saved = await kv.get(name);
  expect(saved).toContain(":verification");
  expect(saved).not.toMatch(/Email|Password|Sign in|https/);
  await fresh.removeEntry(RP);
  expect(await kv.names("forms.")).toEqual([]);
});

it("discards malformed rows and caps per-site variants", async () => {
  const { vault, kv } = await rig();
  for (let i = 0; i < 13; i++)
    await walk(vault, "Email", true, { ...profile, login: `${RP}/form-${i}` });
  const [key] = await kv.names("forms.");
  if (!key) throw new Error("missing memory");
  expect(await kv.getJson(key)).toHaveLength(12);
  await kv.setJson(key, ["", null, { action: "login" }]);
  expect(await walk(vault, "Email")).toBe(3);
});
