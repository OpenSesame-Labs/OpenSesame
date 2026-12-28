import { describe, expect, it } from "vitest";
import { EMPTY_FORM, entryFromForm } from "./credential-form";
import { validStandard } from "./standard-profile";
import { CURRENT, rig } from "./test-support/rig";
import { RP } from "./test-support/site";

const standard = {
  change: `${RP}/reset`,
  login: `${RP}/login`,
  account: `${RP}/home`,
};
const ctx = { origin: RP, runId: "run:1" };
const form = {
  ...EMPTY_FORM,
  origin: RP,
  username: "test",
  password: CURRENT,
  loginUrl: standard.login,
  accountUrl: standard.account,
  changeUrl: standard.change,
};
describe("opt-in native forms", () => {
  it("accepts explicitly pinned URLs without selectors", () => {
    const result = entryFromForm(form, () => false);
    expect(result).toMatchObject({ ok: true, entry: { standard } });
  });
  it("rejects mixed profiles and untrusted or ambiguous URLs", () => {
    for (const account of [
      standard.login,
      "https://other.example/home",
      `${standard.account}?key=t`,
      `${standard.account}#secret`,
      "",
    ]) {
      expect(validStandard({ ...standard, account }, RP)).toBe(false);
    }
    expect(
      entryFromForm({ ...form, usernameSelector: ".field" }, () => true).ok,
    ).toBe(false);
  });
  it("keeps the previous credential until this run proves its sealed candidate", async () => {
    const { vault, host } = await rig();
    await vault.putEntry({
      origin: RP,
      username: "test",
      password: CURRENT,
      standard,
    });
    const handle = `candidate:${crypto.randomUUID()}`;
    await vault.generate(ctx, handle);
    expect(await vault.sealedForForm(ctx, handle)).toBeNull();
    expect(await vault.confirmForm(ctx, handle)).toBe(false);
    expect(await vault.seal(ctx, handle, host)).toBe(true);
    expect(await vault.promote(ctx, handle)).toBe(false);
    expect((await vault.getEntry(RP))?.password).toBe(CURRENT);
    expect(
      await vault.confirmForm({ ...ctx, runId: "different" }, handle),
    ).toBe(false);
    expect(await vault.beginSubmission(ctx)).toBe(true);
    expect(await vault.beginSubmission(ctx)).toBe(false);
    expect(await vault.candidates()).toMatchObject([{ review: "uncertain" }]);
    expect(await vault.generate(ctx, `candidate:${crypto.randomUUID()}`)).toBe(
      false,
    );
    expect(await vault.confirmForm(ctx, handle)).toBe(true);
    expect(await vault.candidates()).toMatchObject([{ review: "verified" }]);
    expect(await vault.promote(ctx, handle)).toBe(true);
    expect((await vault.getEntry(RP))?.standard).toEqual(standard);
  });
  it("will not guess between sealed candidates", async () => {
    const { vault, host } = await rig();
    for (let k = 0; k < 2; k++) {
      const h = `candidate:${crypto.randomUUID()}`;
      await vault.generate(ctx, h);
      await vault.seal(ctx, h, host);
    }
    expect(await vault.sealedForForm(ctx)).toBeNull();
  });
});
