import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import {
  type LoginMethod,
  type VaultItem,
  parseTotp,
} from "@opensesame/vault-core";
import { type RefObject, useLayoutEffect, useRef } from "react";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Land once per draft, including a switch of type, without interrupting typing. */
export function useDraftFocus(
  form: RefObject<HTMLFormElement | null>,
  draft: VaultItem | null,
  enabled: boolean,
) {
  const landed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const root = form.current;
    if (!enabled || !root || !draft || landed.current === draft.id) return;
    landed.current = draft.id;
    const controls = [
      ...root.querySelectorAll<Control>("input, textarea, select"),
    ].filter(
      (el) =>
        !el.closest(".editor__titlerow, [hidden]") &&
        !el.matches(":disabled, [readonly], [type=hidden], [type=file]"),
    );
    const primary =
      draft.kind === "card"
        ? root.querySelector<HTMLInputElement>("#number")
        : draft.kind === "credential" && draft.method.type === "api-key"
          ? root.querySelector<HTMLInputElement>("input[id$='-key']")
          : draft.kind === "typed"
            ? controls.find(
                (el) => el.closest("[data-required]") && !el.value.trim(),
              )
            : undefined;
    const target =
      primary ??
      root.querySelector<HTMLButtonElement>(
        "[data-required] button:has(+ input[type=file])",
      ) ??
      controls[0] ??
      root.querySelector<HTMLInputElement>(".editor__name");
    target?.focus();
    if (
      target instanceof HTMLInputElement &&
      target.value &&
      (target.type === "password" ||
        (target.id === "username" && /^user_[0-9a-f]{16}$/.test(target.value)))
    )
      target.select();
  }, [enabled, draft, form]);
}

// Date.parse rolls February 31 into March and accepts bare numbers as dates.
// Check the written calendar day separately from the optional time zone.
function validExpiry(value: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(value)?.[0];
  if (!day || !Number.isFinite(Date.parse(value))) return false;
  const parsed = new Date(day);
  return (
    Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day)
  );
}

function methodError(method: LoginMethod): string | null {
  switch (method.type) {
    case "authenticator":
      if (method.secret) {
        try {
          parseTotp(method.secret);
        } catch {
          return "Enter a valid authenticator secret or TOTP link.";
        }
      }
      break;
    case "token":
      if (method.expiresAt && !validExpiry(method.expiresAt))
        return "Enter a valid token expiry date.";
      break;
    case "api-key":
      if (method.header && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(method.header))
        return "Enter a valid HTTP header name.";
      break;
    case "oauth":
      if (method.tokenUrl) {
        const url = URL.parse(method.tokenUrl);
        if (
          !url ||
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          return "Enter an HTTP or HTTPS token URL without credentials.";
      }
      break;
    case "password":
      if (
        method.generator.id === "manual" &&
        method.secret.length > FIELD_LIMITS.secret
      )
        return "The password exceeds the field length limit.";
      break;
  }
  return null;
}

/** Check supplied facts without making optional fields mandatory or echoing secrets. */
export function itemFieldError(item: VaultItem): string | null {
  if (item.notes.length > FIELD_LIMITS.text)
    return "The notes exceed the field length limit.";
  switch (item.kind) {
    case "secret":
      if (item.value.length > FIELD_LIMITS.secret)
        return "The secret exceeds the field length limit.";
      break;
    case "account":
      for (const method of item.methods) {
        const error = methodError(method);
        if (error) return error;
      }
      break;
    case "credential":
      return methodError(item.method);
    case "card":
      if (item.number && !/^\d{12,19}$/.test(item.number.replace(/[\s-]/g, "")))
        return "Enter a card number with 12 to 19 digits.";
      if (item.expMonth && !/^(0?[1-9]|1[0-2])$/.test(item.expMonth))
        return "Enter an expiry month from 1 to 12.";
      if (item.expYear && !/^\d{4}$/.test(item.expYear))
        return "Enter a four-digit expiry year.";
      if (item.code && !/^\d{3,4}$/.test(item.code))
        return "Enter a three- or four-digit security code.";
      break;
    case "certificate":
      if (
        !item.certificatePem &&
        item.ttlHours &&
        !/^[1-9]\d*$/.test(item.ttlHours)
      )
        return "Enter a positive whole number of hours.";
      break;
    case "passkey":
      if (!item.rpId.trim()) return "Enter the relying party domain.";
      if (
        /[\s*:/?#@\\]/.test(item.rpId) ||
        !URL.canParse(`https://${item.rpId}`)
      )
        return "Enter the relying party domain without a scheme or path.";
      break;
  }
  return null;
}
