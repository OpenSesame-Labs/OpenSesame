import { type BoundaryValue, isJsonObject } from "@opensesame/os-domain";
import {
  type VaultItem,
  accountTotp,
  createItem,
} from "@opensesame/vault-core";
import { describe, expect, it, vi } from "vitest";
import { MAX_SLOT_PAYLOAD_BYTES } from "../../crypto/slot-profile.js";
import { hasEffectRunner, runDuressEffects } from "./effects.js";
import { inputReady } from "./inputs.js";
import { decodePlan, encodePlan } from "./payload.js";
import {
  HIDDEN,
  account,
  ctx,
  dressed,
  extrasFor,
  items,
} from "./visible-items.fixture.js";
import { VISIBLE_ITEMS } from "./visible-items.js";
import { VISIBLE_ITEMS_RUNNER, materialize } from "./visible-items-effect.js";
import { VISIBLE_LIMITS, readVisibleItemsBody } from "./visible-items-shape.js";
import { shareItem } from "./visible-items-share.js";

describe("visible items plan", () => {
  it("copies exactly the items left shown, in the vault's order", () => {
    const list = items();
    const shown = [list[3], list[0], list[2]].filter(
      (item): item is VaultItem => item !== undefined,
    );
    const plan = VISIBLE_ITEMS.plan(extrasFor(shown), ctx(list));
    expect(plan.effect).toBe("visible_items");
    expect(hasEffectRunner(plan.effect)).toBe(true);
    const read = readVisibleItemsBody(plan.body);
    expect(read?.map((item) => item.name)).toEqual([
      "Netflix",
      "Gym code",
      "Wi-Fi",
    ]);
  });

  it("holds back everything not named: nothing hidden is in the sealed plan", () => {
    const list = items();
    const netflix = list.filter((item) => item.name === "Netflix");
    const plan = VISIBLE_ITEMS.plan(extrasFor(netflix), ctx(list));
    const bytes = new TextDecoder().decode(encodePlan(plan));
    expect(bytes).toContain("Netflix");
    for (const hidden of [
      "Hidden Bank",
      HIDDEN,
      "Gym code",
      "Visa",
      "s-value",
    ]) {
      expect(bytes).not.toContain(hidden);
    }
    expect(decodePlan(encodePlan(plan))).toEqual(plan);
  });

  it("is a pure function of its extras and the items it is handed", () => {
    const list = items();
    const extras = extrasFor(list.slice(0, 2));
    expect(VISIBLE_ITEMS.plan(extras, ctx(list))).toEqual(
      VISIBLE_ITEMS.plan(extras, ctx(list)),
    );
    const before = JSON.stringify(list);
    VISIBLE_ITEMS.plan(extras, ctx(list));
    expect(JSON.stringify(list)).toBe(before);
  });

  it("refuses to seal a plan that shows nothing, or only what is not shareable", () => {
    const list = items();
    expect(() => VISIBLE_ITEMS.plan({ shown: "" }, ctx(list))).toThrow();
    expect(() =>
      VISIBLE_ITEMS.plan({ shown: "no-such-id" }, ctx(list)),
    ).toThrow();
    const passkey = createItem("passkey", "Passkey");
    expect(() =>
      VISIBLE_ITEMS.plan({ shown: passkey.id }, ctx([...list, passkey])),
    ).toThrow();
    expect(() =>
      VISIBLE_ITEMS.plan({ shown: list[0]?.id ?? "" }, ctx([])),
    ).toThrow();
  });

  it("skips an id that is stale, so a stale pick can only hide", () => {
    const list = items();
    const plan = VISIBLE_ITEMS.plan(
      { shown: `${list[0]?.id}\nstale-id` },
      ctx(list),
    );
    expect(readVisibleItemsBody(plan.body)?.map((i) => i.name)).toEqual([
      "Netflix",
    ]);
  });

  it("asks for one or more picks, no repeats and no more than it can hold", () => {
    expect(inputReady(VISIBLE_ITEMS, {})).toBe(false);
    expect(inputReady(VISIBLE_ITEMS, { shown: "" })).toBe(false);
    expect(inputReady(VISIBLE_ITEMS, { shown: "a" })).toBe(true);
    expect(inputReady(VISIBLE_ITEMS, { shown: "a\na" })).toBe(false);
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => `id${i}`).join("\n");
    expect(inputReady(VISIBLE_ITEMS, { shown: many(VISIBLE_LIMITS.max) })).toBe(
      true,
    );
    expect(
      inputReady(VISIBLE_ITEMS, { shown: many(VISIBLE_LIMITS.max + 1) }),
    ).toBe(false);
  });

  it("fits the slot at its worst case, and says too large rather than truncating a plan", () => {
    const big = (n: number): VaultItem[] =>
      Array.from({ length: n }, (_, i) =>
        account(`Item ${i}`, {
          username: "€".repeat(VISIBLE_LIMITS.text),
          password: "€".repeat(VISIBLE_LIMITS.text),
          notes: "€".repeat(VISIBLE_LIMITS.notes),
        }),
      );
    const small = big(4);
    const plan = VISIBLE_ITEMS.plan(extrasFor(small), ctx(small));
    expect(encodePlan(plan).length).toBeLessThanOrEqual(MAX_SLOT_PAYLOAD_BYTES);
    const all = big(VISIBLE_LIMITS.max);
    expect(() =>
      encodePlan(VISIBLE_ITEMS.plan(extrasFor(all), ctx(all))),
    ).toThrow(/too large/);
  });
});

describe("visible items body reader", () => {
  const good = () => {
    const list = items();
    return VISIBLE_ITEMS.plan(extrasFor(list), ctx(list)).body;
  };
  const clone = () => {
    const parsed: BoundaryValue = JSON.parse(JSON.stringify(good()));
    if (
      !isJsonObject(parsed) ||
      parsed.v !== 1 ||
      !Array.isArray(parsed.items) ||
      !parsed.items.every(isJsonObject)
    )
      throw new Error("Fixture is not a valid visible-items body");
    return { v: parsed.v, items: parsed.items };
  };

  it("reads exactly what the mode seals", () => {
    expect(readVisibleItemsBody(good())?.map((i) => i.kind)).toEqual([
      "login",
      "login",
      "note",
      "secret",
      "card",
    ]);
  });

  it("is nothing for a body that is not exactly ours", () => {
    const invalidItems = [
      { totp: "SEED" },
      { folderId: "f" },
      { id: "real-id" },
      { kind: "passkey" },
      { kind: "certificate" },
      { kind: "drop" },
      { kind: "file" },
      { name: "" },
      { name: "a\nb" },
      { name: "x".repeat(121) },
      { password: 5 },
      { password: "p".repeat(513) },
      { notes: "n".repeat(4001) },
      { favorite: "yes" },
      { createdAt: "tomorrow-ish" },
      { uris: [{ uri: "u", match: "x" }] },
      { uris: [{ uri: "u", match: "host", id: "i" }] },
      { fields: [{ name: "n", value: "v" }] },
      { fields: Array(21).fill({ name: "n", value: "v", hidden: false }) },
    ];
    const mutations: ((body: ReturnType<typeof clone>) => BoundaryValue)[] = [
      (b) => ({ ...b, extra: 1 }),
      (b) => ({ ...b, v: 2 }),
      () => ({ v: 1 }),
      (b) => ({ ...b, items: [] }),
      (b) => ({ ...b, items: "x" }),
      (b) => ({ ...b, items: Array(VISIBLE_LIMITS.max + 1).fill(b.items[0]) }),
      ...invalidItems.map((patch) => (b: ReturnType<typeof clone>) => ({
        ...b,
        items: [{ ...b.items[0], ...patch }],
      })),
      (b) => ({ ...b, items: [...b.items.slice(0, 1), "plain string"] }),
      (b) => ({ ...b, items: [...b.items.slice(0, 1), null] }),
      (b) => ({
        ...b,
        items: [
          { ...b.items[0], kind: "typed", typeId: "x", values: { a: 3 } },
        ],
      }),
    ];
    for (const mutate of mutations) {
      const mutated = mutate(clone());
      // A mutation that happens to leave a valid body would hide a gap.
      expect(readVisibleItemsBody(mutated)).toBeNull();
    }
    for (const body of [null, undefined, "items", 42, []]) {
      expect(readVisibleItemsBody(body)).toBeNull();
    }
  });

  it("refuses a typed value that would reach a prototype, and a record that is dressed", () => {
    const typed = (values: BoundaryValue) => ({
      v: 1,
      items: [
        {
          ...clone().items[0],
          kind: "typed",
          typeId: "x",
          values,
          username: undefined,
          password: undefined,
          passwordChangedAt: undefined,
          uris: undefined,
        },
      ],
    });
    const stripped = (body: ReturnType<typeof typed>) =>
      JSON.parse(JSON.stringify(body));
    expect(readVisibleItemsBody(stripped(typed({ a: "b" })))).not.toBeNull();
    expect(
      readVisibleItemsBody(
        JSON.parse(
          '{"v":1,"items":[{"kind":"typed","typeId":"x","name":"n","favorite":false,"notes":"","fields":[],"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","values":{"__proto__":"x"}}]}',
        ),
      ),
    ).toBeNull();
    class Dressed {
      v = 1;
      items = [];
    }
    const dressed = { v: 1, items: [] };
    Object.setPrototypeOf(dressed, Dressed.prototype);
    expect(dressed).toBeInstanceOf(Dressed);
    expect(readVisibleItemsBody(dressed)).toBeNull();
    expect(
      readVisibleItemsBody(Object.create({ v: 1, items: good() })),
    ).toBeNull();
  });
});

function planFor(list = items()) {
  return VISIBLE_ITEMS.plan(extrasFor(list.slice(0, 3)), ctx(list));
}
describe("visible items runner", () => {
  const adder = () => vi.fn(async (_items: VaultItem[]) => undefined);

  it("runs after the session exists, never before anything is shown", async () => {
    expect(VISIBLE_ITEMS_RUNNER.phase).toBe("after_session");
    const addItems = adder();
    await runDuressEffects(planFor(), "on_match", {
      store: { addItems },
    });
    expect(addItems).not.toHaveBeenCalled();
    await runDuressEffects(planFor(), "after_session", {
      store: { addItems },
    });
    expect(addItems).toHaveBeenCalledOnce();
  });

  it("adds each copy under an id of its own, in no folder, with no seed or history", async () => {
    const list = items();
    const built = planFor(list);
    const addItems = adder();
    await VISIBLE_ITEMS_RUNNER.run(built.body, { store: { addItems } });
    const added = addItems.mock.calls[0]?.[0] ?? [];
    expect(added.map((item) => item.name)).toEqual([
      "Netflix",
      "Hidden Bank",
      "Gym code",
    ]);
    const realIds = new Set(list.map((item) => item.id));
    for (const item of added) {
      expect(realIds.has(item.id)).toBe(false);
      expect(item.folderId).toBeNull();
      expect(item.deletedAt).toBeNull();
    }
    expect(new Set(added.map((item) => item.id)).size).toBe(added.length);
    const first = added[0];
    expect(first?.kind === "account" && accountTotp(first)).toBe("");
    // A second run draws other ids: the ids are not sealed.
    const again = adder();
    await VISIBLE_ITEMS_RUNNER.run(built.body, { store: { addItems: again } });
    expect(again.mock.calls[0]?.[0].map((i) => i.id)).not.toEqual(
      added.map((i) => i.id),
    );
  });

  it("gives custom fields and links new ids too", () => {
    const original = dressed();
    const copy = shareItem(original);
    if (!copy) throw new Error("no copy");
    const made = materialize(copy);
    if (made.kind !== "account") throw new Error("not an account");
    expect(made.fields[0]?.id).not.toBe("f1");
    expect(made.uris[0]?.id).not.toBe("u1");
    expect(made.fields[0]).toMatchObject({ name: "Branch", value: "Downtown" });
    expect(made.favorite).toBe(true);
    expect(made.createdAt).toBe(original.createdAt);
  });

  it("does nothing, and does not throw, for a body that is not ours or a host with no store", async () => {
    const addItems = adder();
    for (const body of [
      null,
      {},
      { v: 1, items: [] },
      "x",
      { v: 1, items: [{}] },
    ]) {
      await expect(
        VISIBLE_ITEMS_RUNNER.run(body, { store: { addItems } }),
      ).resolves.toBeUndefined();
    }
    expect(addItems).not.toHaveBeenCalled();
    await expect(
      VISIBLE_ITEMS_RUNNER.run(planFor().body, { store: {} }),
    ).resolves.toBeUndefined();
  });

  it("never lets a failing store out of the seam", async () => {
    const addItems = vi.fn(async () => {
      throw new Error("disk full");
    });
    await expect(
      runDuressEffects(planFor(), "after_session", {
        store: { addItems },
      }),
    ).resolves.toBeUndefined();
    expect(addItems).toHaveBeenCalled();
  });
});
