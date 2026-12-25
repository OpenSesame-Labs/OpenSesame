import { COUNTRIES } from "@opensesame/app-core/lib/vault/countries.js";
import {
  type FieldFormatter,
  type FieldFormatterContext,
  applyFieldEdit,
  normalizeCountryCode,
} from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { type ChangeEvent, useLayoutEffect, useRef } from "react";

type Caret = { readonly start: number; readonly end: number };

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
  formatter: FieldFormatter | null,
  context: FieldFormatterContext | undefined,
  onChange: (next: string) => void,
) {
  const ref = useRef<HTMLInputElement>(null);
  const pending = useRef<Caret | null>(null);
  const display = formatter
    ? formatter.formatDisplay(canonical, context)
    : canonical;

  useLayoutEffect(() => {
    const input = ref.current;
    const caret = pending.current;
    if (!input || !caret) return;
    pending.current = null;
    if (document.activeElement !== input) return;
    // `display` is the dependency: the caret is restored after React writes it.
    if (input.value !== display) input.value = display;
    input.setSelectionRange(caret.start, caret.end);
  }, [display]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (!formatter) {
      onChange(input.value);
      return;
    }
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const applied = applyFieldEdit(formatter, input.value, start, end, context);
    const caret: Caret = {
      start: applied.selectionStart,
      end: applied.selectionEnd,
    };
    if (applied.canonical === canonical) {
      input.value = applied.display;
      input.setSelectionRange(caret.start, caret.end);
      return;
    }
    pending.current = caret;
    onChange(applied.canonical);
    requestAnimationFrame(() => {
      const node = ref.current;
      if (!node || document.activeElement !== node) return;
      if (pending.current !== null && pending.current !== caret) return;
      node.setSelectionRange(caret.start, caret.end);
    });
  }

  return {
    ref,
    display,
    attributes: formatter?.inputAttributes(context) ?? {},
    onChange: handleChange,
  };
}

/**
 * HTML `maxLength` counts what the input shows. Separators make that longer
 * than the canonical cap, so the cap is the display width of a full probe.
 * A formatter that drops an all-digit probe (an IBAN needs letters first)
 * would otherwise clamp the field to zero; keep the canonical cap then.
 */
function displayMaxLength(
  maxLength: number | undefined,
  formatter: FieldFormatter | null,
  context: FieldFormatterContext | undefined,
): number | undefined {
  if (maxLength === undefined) return undefined;
  if (!formatter) return maxLength;
  const shown = formatter.formatDisplay("9".repeat(maxLength), context).length;
  return shown > 0 ? shown : maxLength;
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
  onChange: (next: string) => void;
}) {
  const bound = useFormattedCaret(canonical, formatter, context, onChange);
  return (
    <input
      ref={bound.ref}
      id={id}
      type={type}
      aria-label={ariaLabel}
      spellCheck={spellCheck}
      placeholder={placeholder}
      {...bound.attributes}
      autoComplete="off"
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
  const selected = selectedCountry(value);
  const known = COUNTRIES.some((country) => country.code === selected);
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
