/**
 * Document-number shapes, written short. `LD7|D9` is one letter then seven
 * digits, or nine digits: `L` a letter, `D` a digit, `X` either, `W` either or
 * `*`, and a lowercase letter that letter itself. A count or a range (`D4-9`)
 * follows its kind; without one it is a single character.
 */
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const KINDS = new Map([
  ["L", LETTERS],
  ["D", DIGITS],
  ["X", LETTERS + DIGITS],
  ["W", `${LETTERS}${DIGITS}*`],
]);

type Run = { readonly set: string; readonly min: number; readonly max: number };

export type NumberPattern = {
  /** The longest value the shape allows. */
  readonly max: number;
  /** Whether a value has the shape, or could still grow into it. */
  fits(value: string): boolean;
};

function runs(source: string): Run[] {
  return [...source.matchAll(/([A-Za-z])(\d*)(?:-(\d+))?/gu)].map(
    ([, kind = "", min, max]) => ({
      set: KINDS.get(kind) ?? kind.toUpperCase(),
      min: Number(min || 1),
      max: Number(max ?? (min || 1)),
    }),
  );
}

/** Whether `value` ends inside, or exactly at the end of, these runs. */
function startsLike(form: readonly Run[], value: string): boolean {
  let at = 0;
  for (const { set, min, max } of form) {
    const from = at;
    while (
      at < value.length &&
      at - from < max &&
      set.includes(value[at] ?? "")
    )
      at += 1;
    if (at === value.length) return true;
    if (at - from < min) return false;
  }
  return false;
}

export function numberPattern(source: string): NumberPattern {
  const forms = source.split("|").map(runs);
  const longest = forms.map((form) =>
    form.reduce((total, run) => total + run.max, 0),
  );
  return {
    max: Math.max(...longest),
    fits: (value) => forms.some((form) => startsLike(form, value)),
  };
}
