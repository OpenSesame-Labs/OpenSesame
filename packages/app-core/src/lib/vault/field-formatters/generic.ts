/**
 * Shared mask engine: canonicalize, paint separators, keep the caret on the
 * same significant character. Formatters for each field build on this.
 */
import { countryCode } from "../countries.js";
import type {
  FieldEdit,
  FieldFormatter,
  FieldFormatterContext,
  FieldInputAttributes,
  FieldValidation,
} from "./index.js";

export const validInput: FieldValidation = { ok: true, message: "" };

export function invalidInput(message: string): FieldValidation {
  return { ok: false, message };
}

export type MaskStatus = "empty" | "partial" | "valid" | "invalid";

export function maskStatus(options: {
  readonly value: string;
  readonly max: number;
  readonly full: (value: string) => boolean;
  readonly partial: (value: string) => boolean;
}): MaskStatus {
  const { value, max, full, partial } = options;
  if (value.length === 0) return "empty";
  if (value.length > max) return "invalid";
  if (full(value)) return "valid";
  if (value.length < max && partial(value)) return "partial";
  return "invalid";
}

export function statusValidation(
  status: MaskStatus,
  message: string,
): FieldValidation {
  return status === "invalid" ? invalidInput(message) : validInput;
}

/** Digits, letters, `+`, and `*`. Spaces, hyphens, and punctuation are not. */
export function isSlotChar(char: string): boolean {
  return (
    (char >= "0" && char <= "9") ||
    (char >= "A" && char <= "Z") ||
    (char >= "a" && char <= "z") ||
    char === "+" ||
    char === "*"
  );
}

/**
 * Caret after `slots` significant characters, moved past a separator that
 * was inserted in front of the next slot. A trailing separator (the group
 * just closed and nothing follows yet) leaves the caret after that separator.
 */
export function caretAfterSlots(
  formatted: string,
  slots: number,
  isSignificant: (char: string) => boolean = isSlotChar,
): number {
  if (slots <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (!isSignificant(formatted.charAt(index))) continue;
    seen += 1;
    if (seen !== slots) continue;
    let position = index + 1;
    while (
      position < formatted.length &&
      !isSignificant(formatted.charAt(position))
    ) {
      position += 1;
    }
    return position;
  }
  return formatted.length;
}

export function contextValue(
  context: FieldFormatterContext | undefined,
  ...keys: readonly string[]
): string {
  if (!context) return "";
  for (const key of keys) {
    const value = context.values[key];
    if (value?.trim()) return value;
  }
  return "";
}

/**
 * ISO 3166-1 alpha-2 when the text is a known name, alias, or alpha-3 code.
 * A longer name is never cut to its first two letters: that maps China to
 * CH (Switzerland) and Chile to CH.
 */
export function normalizeCountryCode(value: string): string {
  const known = countryCode(value);
  if (known) return known;
  const letters = value.toUpperCase().replaceAll(/[^A-Z]/gu, "");
  if (letters.length > 0 && letters.length <= 3) return letters;
  // An unfinished name is not a code yet. Clearing it drops "United States"
  // while the person is still typing.
  if (letters.length > 3) return value;
  return "";
}

export function digitsOnly(value: string, max: number): string {
  return value.replaceAll(/\D/gu, "").slice(0, max);
}

/**
 * Groups of `size`, with a trailing separator when the group just closed and
 * more characters are still allowed. The caret then sits after the separator.
 */
export function groupEvery(
  value: string,
  size: number,
  separator: string,
  max: number,
  trailing = true,
): string {
  const body = value.slice(0, max);
  let out = "";
  for (let index = 0; index < body.length; index += 1) {
    if (index > 0 && index % size === 0) out += separator;
    out += body.charAt(index);
  }
  if (
    trailing &&
    body.length > 0 &&
    body.length % size === 0 &&
    body.length < max
  ) {
    out += separator;
  }
  return out;
}

export function numericAttributes(
  autoComplete: string,
  enterKeyHint: FieldInputAttributes["enterKeyHint"] = "next",
): FieldInputAttributes {
  return {
    inputMode: "numeric",
    autoCapitalize: "off",
    autoComplete,
    enterKeyHint,
  };
}

type TextAttributeOptions = {
  readonly capitals?: FieldInputAttributes["autoCapitalize"];
  readonly enterKeyHint?: FieldInputAttributes["enterKeyHint"];
};

export function textAttributes(
  autoComplete: string,
  options?: TextAttributeOptions,
): FieldInputAttributes {
  return {
    inputMode: "text",
    autoCapitalize: options?.capitals ?? "off",
    autoComplete,
    enterKeyHint: options?.enterKeyHint ?? "next",
  };
}

type MaskModel = {
  canonicalize(value: string, context?: FieldFormatterContext): string;
  format(canonical: string, context?: FieldFormatterContext): string;
  validate(canonical: string, context?: FieldFormatterContext): FieldValidation;
  inputAttributes(context?: FieldFormatterContext): FieldInputAttributes;
  isSignificant?: (char: string) => boolean;
};

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  if (index >= length) return length;
  return Math.trunc(index);
}

export function maskedFormatter(model: MaskModel): FieldFormatter {
  const isSignificant = model.isSignificant ?? isSlotChar;
  return {
    canonicalize(value, context) {
      return model.canonicalize(value, context);
    },
    formatDisplay(value, context) {
      return model.format(model.canonicalize(value, context), context);
    },
    applyEdit(value, selectionStart, selectionEnd, context) {
      const start = clampIndex(selectionStart, value.length);
      const end = clampIndex(selectionEnd, value.length);
      const canonical = model.canonicalize(value, context);
      const formatted = model.format(canonical, context);
      const startSlots = model.canonicalize(
        value.slice(0, start),
        context,
      ).length;
      const endSlots = model.canonicalize(value.slice(0, end), context).length;
      const selectionFrom = caretAfterSlots(
        formatted,
        Math.min(startSlots, endSlots),
        isSignificant,
      );
      const selectionTo = caretAfterSlots(
        formatted,
        Math.max(startSlots, endSlots),
        isSignificant,
      );
      const edit: FieldEdit = {
        value: formatted,
        selectionStart: selectionFrom,
        selectionEnd: selectionTo,
      };
      return edit;
    },
    validate(value, context) {
      return model.validate(model.canonicalize(value, context), context);
    },
    inputAttributes(context) {
      return model.inputAttributes(context);
    },
  };
}

/** What the editor stores and where the caret sits after one keystroke. */
export type AppliedFieldEdit = {
  readonly canonical: string;
  readonly display: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
};

/** What a formatter may add or drop: spaces and the usual separators. */
function significant(text: string): string {
  return text.toUpperCase().replaceAll(/[\s\-()./+:]/gu, "");
}

/**
 * Whether formatting `value` keeps every letter and digit it holds. A stored
 * value a formatter would cut or strip (an older record, a longer account
 * number) is shown, copied and edited as it is, never silently shortened.
 */
export function formatsLosslessly(
  formatter: FieldFormatter,
  value: string,
  context?: FieldFormatterContext,
): boolean {
  return (
    significant(formatter.canonicalize(value, context)) === significant(value)
  );
}

/** A deletion the input reported: what was shown before, and which way. */
export type FieldDeletion = {
  readonly previous: string;
  readonly direction: "backward" | "forward";
};

/**
 * A Backspace or Delete that removed only an inserted separator would be put
 * straight back, so the caret could never cross it. Keep deleting in the same
 * direction until a stored character goes.
 */
type CrossedEdit = { readonly value: string; readonly caret: number };

function crossSeparators(
  formatter: FieldFormatter,
  value: string,
  caret: number,
  deletion: FieldDeletion,
  context?: FieldFormatterContext,
): CrossedEdit {
  const before = formatter.canonicalize(deletion.previous, context);
  let next = value;
  let at = caret;
  while (formatter.canonicalize(next, context) === before) {
    if (deletion.direction === "backward") {
      if (at <= 0) break;
      next = next.slice(0, at - 1) + next.slice(at);
      at -= 1;
    } else {
      if (at >= next.length) break;
      next = next.slice(0, at) + next.slice(at + 1);
    }
  }
  return { value: next, caret: at };
}

/**
 * Run a formatter's edit, then keep the canonical form for storage.
 * `display` is what the input shows; separators are not stored.
 */
export function applyFieldEdit(
  formatter: FieldFormatter,
  value: string,
  selectionStart: number,
  selectionEnd: number,
  context?: FieldFormatterContext,
  deletion?: FieldDeletion,
): AppliedFieldEdit {
  let text = value;
  let start = selectionStart;
  let end = selectionEnd;
  if (deletion && start === end && value.length < deletion.previous.length) {
    const crossed = crossSeparators(formatter, value, start, deletion, context);
    text = crossed.value;
    start = crossed.caret;
    end = crossed.caret;
  }
  const edit = formatter.applyEdit(text, start, end, context);
  return {
    canonical: formatter.canonicalize(edit.value, context),
    display: edit.value,
    selectionStart: edit.selectionStart,
    selectionEnd: edit.selectionEnd,
  };
}

/**
 * Uppercase letters, digits, and single hyphens. Member ids and group numbers
 * have no universal checksum; the shape is the check.
 */
export function referenceCodeFormatter(options: {
  readonly min: number;
  readonly max: number;
  readonly autoComplete?: string;
}): FieldFormatter {
  const canonicalize = (value: string): string => {
    let out = "";
    for (const char of value.toUpperCase()) {
      if (out.length >= options.max) break;
      const alnum =
        (char >= "A" && char <= "Z") || (char >= "0" && char <= "9");
      if (alnum) {
        out += char;
        continue;
      }
      if (char === "-" && out.length > 0 && !out.endsWith("-")) out += char;
    }
    return out;
  };
  return maskedFormatter({
    canonicalize,
    format: (canonical) => canonical,
    validate() {
      // Letters, digits, and hyphens are the whole format. A short code is
      // still being typed; nothing here has a checksum to fail.
      return validInput;
    },
    inputAttributes: () =>
      textAttributes(options.autoComplete ?? "off", { capitals: "characters" }),
    // Hyphens are stored, so the caret must count them. Treating them as
    // separators skips the slot and jumps past the hyphen.
    isSignificant: (char) => isSlotChar(char) || char === "-",
  });
}
