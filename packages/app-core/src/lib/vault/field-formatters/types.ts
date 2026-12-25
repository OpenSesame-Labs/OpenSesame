/**
 * Platform field formatters for typed vault editors.
 *
 * A manifest stays inert (ADR 0087): it names a field, and this layer, keyed
 * by the built-in type id, decides how that field is typed, shown, and
 * checked. Stored values stay unformatted; the input shows `formatDisplay`.
 */

/** Current editor values. Cross-field rules (a licence's country) read these. */
export type FieldFormatterContext = {
  readonly values: Readonly<Record<string, string>>;
};

/** What an `<input>` should advertise. `pattern` is rare: separators break it. */
export type FieldInputAttributes = {
  readonly inputMode?:
    | "none"
    | "text"
    | "tel"
    | "url"
    | "email"
    | "numeric"
    | "decimal"
    | "search";
  readonly autoCapitalize?:
    | "off"
    | "none"
    | "on"
    | "sentences"
    | "words"
    | "characters";
  readonly autoComplete?: string;
  readonly enterKeyHint?:
    | "enter"
    | "done"
    | "go"
    | "next"
    | "previous"
    | "search"
    | "send";
  readonly pattern?: string;
};

/**
 * Empty and still-incomplete values are ok. A checksum or shape is checked
 * once the value can no longer grow into a valid one.
 */
export type FieldValidation = {
  readonly ok: boolean;
  readonly message: string;
};

/** The input's text and caret after one edit. `value` is the display form. */
export type FieldEdit = {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
};

export type FieldFormatter = {
  /** Unformatted value to store. Idempotent on its own output. */
  canonicalize(value: string, context?: FieldFormatterContext): string;
  /** Grouped, cased form to show. Separators are not stored. */
  formatDisplay(value: string, context?: FieldFormatterContext): string;
  /**
   * Drop characters the field cannot hold, insert separators, and put the
   * caret after an auto-inserted separator.
   */
  applyEdit(
    value: string,
    selectionStart: number,
    selectionEnd: number,
    context?: FieldFormatterContext,
  ): FieldEdit;
  /** Checksum or shape. Empty is ok; a partial value stays ok. */
  validate(value: string, context?: FieldFormatterContext): FieldValidation;
  inputAttributes(context?: FieldFormatterContext): FieldInputAttributes;
};
