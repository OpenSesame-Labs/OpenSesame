import { COUNTRIES } from "@opensesame/app-core/lib/vault/countries.js";
import {
  type FieldDeletion,
  type FieldFormatter,
  type FieldFormatterContext,
  applyFieldEdit,
  fieldFormatterContext,
  fieldFormatterFor,
  formatsLosslessly,
  normalizeCountryCode,
} from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { isString } from "@opensesame/os-domain";
import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldValue,
  type FieldValues,
  displayText,
} from "@opensesame/vault-item-types";
import { type ChangeEvent, useLayoutEffect, useRef } from "react";

type Caret = { readonly start: number; readonly end: number };

/** Backspace or Delete, read from the input event, with what was shown. */
function deletionOf(event: Event, previous: string): FieldDeletion | undefined {
  if (!(event instanceof InputEvent)) return undefined;
  if (event.inputType.endsWith("Backward")) {
    return { previous, direction: "backward" };
  }
  if (event.inputType.endsWith("Forward")) {
    return { previous, direction: "forward" };
  }
  return undefined;
}

/**
 * Show `formatDisplay` while the parent keeps the canonical value.
 *
 * A controlled input puts the caret at the end whenever React writes the
 * value. The pending caret is put back in the layout effect, and again on
 * the next frame, because a separator inserted under the caret is otherwise
 * lost before the next key.
 */
export function useFormattedCaret(
  canonical: string,
  proposed: FieldFormatter | null,
  context: FieldFormatterContext | undefined,
  onChange: (next: string) => void,
) {
  const ref = useRef<HTMLInputElement>(null);
  const pending = useRef<Caret | null>(null);
  const epoch = useRef(0);
  // A stored value the formatter would shorten is edited as it is.
  const formatter =
    proposed && formatsLosslessly(proposed, canonical, context)
      ? proposed
      : null;
  const display = formatter
    ? formatter.formatDisplay(canonical, context)
    : canonical;

  useLayoutEffect(() => {
    const input = ref.current;
    const caret = pending.current;
    if (!input || !caret) return;
    // Leave `pending` set. Clearing it before the frame ran made a later
    // same-canonical edit look current, so the older frame put its caret back.
    if (document.activeElement !== input) return;
    // `display` is the dependency: the caret is restored after React writes it.
    if (input.value !== display) input.value = display;
    input.setSelectionRange(caret.start, caret.end);
  }, [display]);

  function scheduleCaret(caret: Caret) {
    epoch.current += 1;
    const ticket = epoch.current;
    pending.current = caret;
    requestAnimationFrame(() => {
      if (epoch.current !== ticket) return;
      const node = ref.current;
      if (!node || document.activeElement !== node) {
        if (pending.current === caret) pending.current = null;
        return;
      }
      node.setSelectionRange(caret.start, caret.end);
      if (pending.current === caret) pending.current = null;
    });
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (!formatter) {
      onChange(input.value);
      return;
    }
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const applied = applyFieldEdit(
      formatter,
      input.value,
      start,
      end,
      context,
      deletionOf(event.nativeEvent, display),
    );
    const caret: Caret = {
      start: applied.selectionStart,
      end: applied.selectionEnd,
    };
    if (applied.canonical === canonical) {
      input.value = applied.display;
      input.setSelectionRange(caret.start, caret.end);
      scheduleCaret(caret);
      return;
    }
    scheduleCaret(caret);
    onChange(applied.canonical);
  }

  return {
    ref,
    display,
    attributes: formatter?.inputAttributes(context) ?? {},
    onChange: handleChange,
  };
}

/**
 * Probes a formatter can actually keep. An all-digit probe is empty for an
 * IBAN (letters first) and unspaced for a UK postcode, so the cap would
 * stick at the canonical length and cut the spaced display.
 */
function displayProbes(maxLength: number): readonly string[] {
  const fill = (prefix: string, body: string) =>
    `${prefix}${body.repeat(maxLength)}`.slice(
      0,
      Math.max(maxLength, prefix.length),
    );
  return [
    "9".repeat(maxLength),
    "A".repeat(maxLength),
    fill("AA", "9"),
    fill("AAAAAA", "9"),
    fill("AA9A9AA", "9"),
    fill("A9A9A9", "9"),
    fill("+", "9"),
    fill("+1", "9"),
    fill("0x", "a"),
    fill("0x", "9"),
  ];
}

/**
 * HTML `maxLength` counts what the input shows. Separators make that longer
 * than the canonical cap, so the cap is the widest display of a full probe.
 */
export function displayMaxLength(
  maxLength: number | undefined,
  formatter: FieldFormatter | null,
  context: FieldFormatterContext | undefined,
): number | undefined {
  if (maxLength === undefined) return undefined;
  if (!formatter) return maxLength;
  let widest = 0;
  for (const probe of displayProbes(maxLength)) {
    const shown = formatter.formatDisplay(probe, context).length;
    if (shown > widest) widest = shown;
  }
  return widest > 0 ? widest : maxLength;
}

export function FormattedTextInput({
  id,
  type,
  canonical,
  formatter,
  context,
  maxLength,
  placeholder,
  ariaLabel,
  spellCheck,
  autoComplete = "off",
  onChange,
}: {
  id?: string;
  type?: string;
  canonical: string;
  formatter: FieldFormatter | null;
  context?: FieldFormatterContext;
  maxLength?: number;
  placeholder?: string;
  ariaLabel?: string;
  spellCheck?: boolean;
  autoComplete?: string;
  onChange: (next: string) => void;
}) {
  const bound = useFormattedCaret(canonical, formatter, context, onChange);
  /* SAFETY: formatter attributes are a runtime bag; `type` is outside the
     declared contract and must not override a concealed password. */
  const {
    autoComplete: _formatterComplete,
    type: _formatterType,
    ...attributes
  } = bound.attributes as typeof bound.attributes & {
    readonly type?: string;
  };
  return (
    <input
      ref={bound.ref}
      id={id}
      aria-label={ariaLabel}
      spellCheck={spellCheck}
      placeholder={placeholder}
      {...attributes}
      type={type}
      autoComplete={autoComplete}
      maxLength={displayMaxLength(maxLength, formatter, context)}
      value={bound.display}
      onChange={bound.onChange}
    />
  );
}

function selectedCountry(value: string): string {
  const code = normalizeCountryCode(value);
  return /^[A-Z]{2}$/u.test(code) ? code : "";
}

/** ISO 3166-1 alpha-2. The stored value is the uppercase code. */
export function CountrySelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const normalized = normalizeCountryCode(value);
  const selected = selectedCountry(value);
  const known = COUNTRIES.some((country) => country.code === selected);

  useLayoutEffect(() => {
    if (normalized && normalized !== value) onChange(normalized);
  }, [value, normalized, onChange]);

  return (
    <select
      id={id}
      autoComplete="country"
      value={selected}
      onChange={(event) => onChange(event.target.value.toUpperCase())}
    >
      <option value="">—</option>
      {selected !== "" && !known ? (
        <option value={selected}>{selected}</option>
      ) : null}
      {COUNTRIES.map((country) => (
        <option key={country.code} value={country.code}>
          {country.name}
        </option>
      ))}
    </select>
  );
}

/**
 * A licence number's shape depends on the country and region, so those two
 * lead the document section. Display only: the manifest order is unchanged.
 */
const DRIVERS_LICENSE_LEAD = [
  "issuingCountry",
  "issuingRegion",
  "licenseNumber",
] as const;

export function editorSectionFields(
  typeId: string,
  sectionId: string,
  fields: readonly FieldDefinition[],
): readonly FieldDefinition[] {
  if (typeId !== "drivers-license" || sectionId !== "document") return fields;
  const lead: FieldDefinition[] = [];
  for (const id of DRIVERS_LICENSE_LEAD) {
    const field = fields.find((candidate) => candidate.id === id);
    if (field) lead.push(field);
  }
  const rest = fields.filter(
    (field) => !DRIVERS_LICENSE_LEAD.some((id) => id === field.id),
  );
  return [...lead, ...rest];
}

function shownText(
  typeId: string,
  fieldId: string,
  text: string,
  context: FieldFormatterContext,
  partId?: string,
): string {
  if (text === "") return "";
  const formatter = fieldFormatterFor(typeId, fieldId, partId);
  if (!formatter || !formatsLosslessly(formatter, text, context)) return text;
  return formatter.formatDisplay(text, context);
}

/** Read-only text. Formatters group and case it; an empty value stays empty. */
export function formattedFieldText(
  typeId: string,
  field: FieldDefinition,
  value: FieldValue | undefined,
  values: FieldValues,
): string {
  if (value === undefined) return "";
  const spec = FIELD_TYPES[field.type];
  if (spec.valueKind === "record") {
    if (isString(value) || Array.isArray(value))
      return displayText(field, value);
    const context = fieldFormatterContext(values, {
      fieldId: field.id,
      parts: value,
    });
    return spec.parts
      .map((part) =>
        shownText(typeId, field.id, value[part.id] ?? "", context, part.id),
      )
      .filter((text) => text !== "")
      .join(", ");
  }
  if (Array.isArray(value)) {
    const context = fieldFormatterContext(values);
    return value
      .filter(isString)
      .map((text) => shownText(typeId, field.id, text, context))
      .filter((text) => text !== "")
      .join(", ");
  }
  if (!isString(value)) return displayText(field, value);
  return shownText(typeId, field.id, value, fieldFormatterContext(values));
}
