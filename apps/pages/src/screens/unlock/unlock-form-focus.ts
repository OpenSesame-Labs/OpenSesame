import { type RefObject, useEffect } from "react";
import { firstControl, landFocus } from "../../lib/focus.js";
import {
  type PendingFocus,
  useRefocusAfterFailure,
} from "./use-refocus-after-failure.js";

/** Land the caret on the live unlock control for this ceremony. */
export function useUnlockFormFocus(args: {
  busy: boolean;
  signInStage: boolean;
  showSignIn: boolean;
  formGated: boolean;
  awaitingSecondStep: boolean;
  awaitingPasskeyDuressCode?: boolean;
  guestKeyless: boolean;
  activeMethod: string;
  status: string;
  totpRef: RefObject<HTMLInputElement | null>;
  pinRef: RefObject<HTMLInputElement | null>;
  passwordRef: RefObject<HTMLInputElement | null>;
  protectorRef: RefObject<HTMLInputElement | null>;
  backRef?: RefObject<HTMLButtonElement | null>;
  goRef: RefObject<HTMLButtonElement | null>;
  formRef: RefObject<HTMLFormElement | null>;
}): PendingFocus {
  const {
    busy,
    signInStage,
    showSignIn,
    formGated,
    awaitingSecondStep,
    awaitingPasskeyDuressCode = false,
    guestKeyless,
    activeMethod,
    backRef,
    status,
    totpRef,
    pinRef,
    passwordRef,
    protectorRef,
    goRef,
    formRef,
  } = args;
  // biome-ignore lint/correctness/useExhaustiveDependencies: status is a hydrate signal
  useEffect(() => {
    if (signInStage || showSignIn || formGated) return;
    if (awaitingSecondStep) landFocus(totpRef.current);
    else if (awaitingPasskeyDuressCode) landFocus(pinRef.current);
    else if (
      guestKeyless ||
      activeMethod === "passkey" ||
      activeMethod === "agePasskey"
    ) {
      if (
        !landFocus(goRef.current) &&
        !landFocus(firstControl(formRef.current))
      )
        landFocus(backRef?.current);
    } else if (activeMethod === "pin") landFocus(pinRef.current);
    else if (activeMethod === "recovery" || activeMethod === "age")
      landFocus(protectorRef.current);
    else landFocus(passwordRef.current);
  }, [
    activeMethod,
    backRef,
    awaitingSecondStep,
    awaitingPasskeyDuressCode,
    guestKeyless,
    signInStage,
    showSignIn,
    formGated,
    status,
  ]);
  // A failed attempt asks for the caret back; granted once the form re-enables.
  return useRefocusAfterFailure(busy, formGated);
}
