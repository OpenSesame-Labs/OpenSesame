import {
  outcomeWantsSignIn,
  readAuthOutcome,
} from "@opensesame/app-core/lib/auth-outcome.js";
import {
  isGuestSessionTomb,
  presentedTomb,
} from "@opensesame/app-core/lib/duress/store/decoy-scratch.js";
import { isGuestVaultId } from "@opensesame/app-core/lib/guest-vault-id.js";
import { currentSession } from "@opensesame/app-core/lib/identity.js";
import { dismissNotice } from "@opensesame/app-core/lib/notices.js";
import { PERSONAL_PROJECT_ID } from "@opensesame/app-core/lib/projects.js";
import type { FederatedProviderSummary } from "@opensesame/app-core/lib/providers.js";
import { noWayIn } from "@opensesame/app-core/lib/settings.js";
import { loadSetup } from "@opensesame/app-core/lib/setup.js";
import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { SentCode } from "@opensesame/app-core/lib/vault/remote-code.js";
import {
  MAX_PIN_LENGTH,
  MIN_PIN_LENGTH,
  type SecondStepId,
  checkWebauthnHost,
  listSecondSteps,
  pinPolicyProblems,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  type DeviceVault,
  deviceHasSeveralVaults,
  listDeviceVaults,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import { setGuideTextReady } from "@opensesame/app-core/tutorial/registry/state.js";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFileWaitingForVault } from "../bindings/pending-import.js";
import { IconEye, IconEyeOff } from "../components/Icons.js";
import { checkForAppUpdate } from "../lib/pwa-update.js";
import { useVault, useVaultStore } from "../lib/vault/hooks.js";
import { focusGuideTextTarget } from "../tutorial/coach/guide-text-focus.js";
import { attachGuideTextReady } from "../tutorial/registry/guide-text-ready.js";
import { GuideTarget } from "../tutorial/registry/react.jsx";
import { RequirementsGate } from "./capabilities/RequirementsGate.js";
import { FrontDoor } from "./FrontDoor.js";
import { useJoinRoad } from "./join/JoinRoad.js";
import { SetupScreen, type SetupStep } from "./SetupScreen.js";
import { useUnlockBusy } from "./unlock/GuestRoad.js";
import { PendingImportNote } from "./unlock/ImportRoad.js";
import {
  RESEND_COOLDOWN_MS,
  isCeremonyMethod,
  isTypedProtector,
  unlockGoVerb,
  unlockTitle,
} from "./unlock/labels.js";
import {
  MethodTabs,
  NoPrimaryNote,
  PinConfirmation,
  SealActions,
  SignInConfigurationNote,
  UnlockSteps,
} from "./unlock/Notes.js";
import { PasskeyChoice } from "./unlock/PasskeyChoice.js";
import { ProtectorField } from "./unlock/ProtectorField.js";
import { SecondStepFields } from "./unlock/SecondStepFields.js";
import { SignInPanel } from "./unlock/SignInPanel.js";
import { TrustedUnlockGate } from "./unlock/TrustedUnlockGate.js";
import { UnlockFoot } from "./unlock/UnlockFoot.js";
import { UnlockStage } from "./unlock/UnlockStage.js";
import { UnlockUserMenu } from "./unlock/UnlockUserMenu.js";
import { useUnlockFormFocus } from "./unlock/unlock-form-focus.js";
import { submitUnlockForm } from "./unlock/unlock-form-submit.js";
import {
  fallbackUnlockMethod,
  unlockMethodTabs,
} from "./unlock/unlock-method-tabs.js";
import { useFederatedProviders } from "./unlock/use-federated-providers.js";
import { usePasskeyCeremony } from "./unlock/use-passkey-ceremony.js";
import { usePasskeyRoad } from "./unlock/use-passkey-road.js";
import {
  useCountdown,
  useUnlockRoute,
  useUnlockTargets,
} from "./unlock/use-unlock-gate.js";
import { useUnlockIdleGuide } from "./unlock/use-unlock-idle-guide.js";
import { useUnlockLockV5 } from "./unlock/use-unlock-lock-v5.js";
import { VaultsScreen } from "./VaultsScreen.js";
import "./unlock.css";

export const unlockScreenDependencies = {
  currentSession,
  loadSetup,
  noWayIn,
  deviceHasSeveralVaults,
  listDeviceVaults,
};

type SetupCeremony = { step?: SetupStep; join?: boolean };

/**
 * A device with no vault opens on the front door — set up your own, or join
 * a session (ADR 0150 §1). Nothing is put in front of those roads (ADR 0090).
 * Once setup is answered or skipped, the vault is sealed with a passkey. A
 * shared link opens join itself (ADR 0136). A file chosen at the door retires
 * it for that seal (ADR 0188).
 */
export function UnlockScreen() {
  const { status, tomb } = useVault();
  const [ceremony, setCeremony] = useState<SetupCeremony | null>(null);
  // Several vaults open on the choice (ADR 0089); one goes straight to it.
  const [vaultsOpen, setVaultsOpen] = useState(() =>
    unlockScreenDependencies.deviceHasSeveralVaults(),
  );
  const providers = useFederatedProviders();
  const join = useJoinRoad();
  // A locked screen is idle time: ask the service worker for a newer shell.
  useEffect(() => {
    void checkForAppUpdate();
  }, []);
  // A file waits for the vault it is for (ADR 0188). Guest prepare leaves
  // status empty (no wrap on disk), which is Unlock, not the door.
  const startsFromFile = useFileWaitingForVault(status);
  const guestTomb = isGuestSessionTomb(tomb ?? null);
  const [road, setRoad] = useState<"create" | "signin">(() =>
    outcomeWantsSignIn(readAuthOutcome()) ? "signin" : "create",
  );
  const frontDoor =
    status === "empty" &&
    !guestTomb &&
    unlockScreenDependencies.loadSetup() === null &&
    (road === "create" || (road === "signin" && startsFromFile));

  // Once unlocked, only the reveal holds the gate, and UnlockForm ends it.
  if (join.screen && status !== "unlocked") return join.screen;
  if (ceremony && status !== "unlocked") {
    return (
      <SetupScreen
        step={ceremony.step}
        join={ceremony.join}
        onDone={() => setCeremony(null)}
      />
    );
  }
  if (vaultsOpen && status !== "unlocked") {
    return (
      <VaultsScreen
        providers={providers}
        onPicked={() => setVaultsOpen(false)}
      />
    );
  }
  if (frontDoor) {
    return (
      <FrontDoor
        onOpenSetup={(join) => setCeremony({ step: undefined, join })}
        onOpenJoin={join.open}
      />
    );
  }
  return (
    <UnlockForm
      providers={providers}
      onOpenSetup={(step, join) => setCeremony({ step, join })}
      onOpenVaults={() => setVaultsOpen(true)}
      signInFirst={road === "signin"}
      onCreate={() => setRoad("create")}
    />
  );
}

function UnlockForm({
  providers,
  onOpenSetup,
  onOpenVaults,
  signInFirst,
  onCreate,
}: {
  providers: FederatedProviderSummary[];
  onOpenSetup: (step?: SetupStep, join?: boolean) => void;
  /** Back to the front door: every vault on this device (ADR 0089). */
  onOpenVaults: () => void;
  /** First run after an identity return; otherwise seal with a passkey only. */
  signInFirst: boolean;
  /** Leave sign-in and show the passkey seal. */
  onCreate: () => void;
}) {
  const {
    submitRef,
    secretRef,
    passkeyRef,
    setupRef,
    methodsRef,
    sealRef,
    sealPinRef,
    sealPinEntryRef,
    sealPinConfirmRef,
    sealActionsRef,
  } = useUnlockTargets();
  const {
    status,
    tomb,
    header,
    lockedOutUntil,
    failedAttempts,
    durable,
    awaitingSecondStep,
    trustedUnlock,
  } = useVault();
  const store = useVaultStore();
  // The road on screen: a scratch guest or decoy reads as the guest road.
  const activeTomb = presentedTomb(tomb ?? PERSONAL_PROJECT_ID);
  // A guest vault, legacy or isolated, may enroll a key (ADR 0091).
  const guestUnlock = isGuestVaultId(activeTomb) && status !== "unlocked";
  const firstRun = status === "empty" && !guestUnlock;
  const vaultCrumb =
    unlockScreenDependencies.deviceHasSeveralVaults() ||
    activeTomb !== PERSONAL_PROJECT_ID
      ? (unlockScreenDependencies
          .listDeviceVaults()
          .find((vault) => vault.id === activeTomb)?.label ?? activeTomb)
      : null;
  const passkeyHost = checkWebauthnHost();
  const passkeyOk = usePasskeyRoad(passkeyHost.ok);
  const signInStage = firstRun && signInFirst;
  // First run seals with a passkey only (ADR 0180). A password is not offered.
  // A returning vault shows the key ceremony; sign-in lives in the user menu. Mid-MFA the code field is the screen.
  const [signingIn, setSigningIn] = useState(() =>
    outcomeWantsSignIn(readAuthOutcome()),
  );
  const returning = !firstRun && !awaitingSecondStep;
  const showSignIn = returning && signingIn;
  const nothingSignsIn = unlockScreenDependencies.noWayIn();

  const methods = useMemo<UnlockTabId[]>(
    () => unlockMethodTabs({ firstRun, header, passkeyOk }),
    [firstRun, header, passkeyOk],
  );
  // A guest tomb with no key at all: guest entry itself is the road in.
  const guestKeyless = guestUnlock && methods.length === 0;
  // An authenticator code but no key it could follow: nothing here can open
  // this vault, so say so rather than draw tabs that all fail.
  const noPrimary = !firstRun && !guestUnlock && methods.length === 0;
  // Enrolled second steps use the same tab vocabulary as keys.
  const secondSteps = firstRun ? [] : listSecondSteps(header);
  const hasTotpStep = !firstRun && !noPrimary && secondSteps.length > 0;
  const [method, setMethod] = useState<UnlockTabId | null>(null);
  const [awaitingPasskeyDuressCode, setAwaitingPasskeyDuressCode] =
    useState(false);
  const fallbackMethod = fallbackUnlockMethod({
    firstRun,
    header,
    passkeyOk,
    methods,
  });
  const activeMethod =
    method && methods.includes(method) ? method : fallbackMethod;
  const showMethodTabs =
    !awaitingSecondStep &&
    !awaitingPasskeyDuressCode &&
    !noPrimary &&
    methods.length > 0;
  // A field is drawn only for a method this vault actually enrolled — the
  // fallback resolves to "password" with no wraps, and that could only fail.
  // The duress code reuses the PIN field after a passkey unlock.
  const showsPrimaryField =
    !awaitingSecondStep && methods.includes(activeMethod);
  const keyed = showMethodTabs && showsPrimaryField;
  useUnlockRoute(signInStage, showSignIn, keyed ? activeMethod : "");
  const showsPinField =
    !awaitingSecondStep &&
    (awaitingPasskeyDuressCode ||
      (showsPrimaryField && activeMethod === "pin"));

  const [password, setPassword] = useState("");
  const [protectorSecret, setProtectorSecret] = useState("");
  const [pin, setPin] = useState("");
  const [totp, setTotp] = useState("");
  const [secondStep, setSecondStep] = useState<SecondStepId | null>(null);
  const activeSecondStep: SecondStepId =
    secondStep && secondSteps.includes(secondStep)
      ? secondStep
      : (secondSteps[0] ?? "totp");
  // A code by email or text is sent the moment that tab is picked, once;
  // "Send it again" clears the mark and a fresh one goes out.
  const [sent, setSent] = useState<SentCode | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const requestedFor = useRef<SecondStepId | null>(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recovery, setRecovery] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useUnlockBusy();
  const [error, setError] = useState<string | null>(null);
  const [showReset, setShowReset] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const protectorRef = useRef<HTMLInputElement>(null);
  const totpRef = useRef<HTMLInputElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const { stage: lockStage } = useUnlockLockV5(status);

  const lockedFor = useCountdown(lockedOutUntil);
  const ceremony = usePasskeyCeremony(
    setAwaitingPasskeyDuressCode,
    setBusy,
    setError,
    setMethod,
  );
  const { passkeyAbort, cancelPasskeyCeremony, attachment } = ceremony;

  const formGated = lockedFor > 0;
  const pendingFocus = useUnlockFormFocus({
    busy,
    signInStage,
    showSignIn,
    formGated,
    awaitingSecondStep,
    awaitingPasskeyDuressCode,
    guestKeyless,
    activeMethod,
    status,
    totpRef,
    pinRef,
    passwordRef,
    protectorRef,
    goRef,
    formRef,
  });

  useUnlockIdleGuide({
    enabled:
      returning &&
      !showSignIn &&
      !signInStage &&
      !awaitingSecondStep &&
      !guestKeyless &&
      !noPrimary &&
      showMethodTabs,
    busy: busy || lockedFor > 0,
  });

  const resendIn = useCountdown(
    sentAt === null ? null : sentAt + RESEND_COOLDOWN_MS,
  );

  useEffect(() => {
    if (!awaitingSecondStep) {
      requestedFor.current = null;
      setSent(null);
      setSentAt(null);
      setRecoveryMode(false);
      setRecovery("");
      return;
    }
    if (activeSecondStep === "totp" || recoveryMode) return;
    if (requestedFor.current === activeSecondStep) return;
    requestedFor.current = activeSecondStep;
    let live = true;
    setSent(null);
    setBusy(true);
    store.requestSecondStepCode(activeSecondStep).then(
      (result) => {
        if (!live) return;
        setSent(result);
        setSentAt(Date.now());
        setBusy(false);
      },
      (caught) => {
        if (!live) return;
        setError(
          caught instanceof Error ? caught.message : "The code was not sent.",
        );
        setBusy(false);
      },
    );
    return () => {
      live = false;
    };
  }, [awaitingSecondStep, activeSecondStep, recoveryMode, store, setBusy]);

  async function onSubmit(event: FormEvent) {
    await submitUnlockForm({
      event,
      busy,
      submitting,
      setBusy,
      setError,
      firstRun,
      guestKeyless,
      awaitingSecondStep,
      awaitingPasskeyDuressCode,
      setAwaitingPasskeyDuressCode,
      recoveryMode,
      activeMethod,
      activeSecondStep,
      store,
      passkeyAbort,
      attachment,
      onSealUnsupported: ceremony.sealUnsupported,
      pin,
      confirm,
      password,
      protectorSecret,
      recovery,
      totp,
      setPin,
      setConfirm,
      setPassword,
      setProtectorSecret,
      setRecovery,
      setTotp,
      pinRef,
      passwordRef,
      protectorRef,
      totpRef,
      pendingFocus,
    });
  }

  function pickMethod(id: UnlockTabId): void {
    cancelPasskeyCeremony();
    // The fallback notice steers toward one tab; picking any other ends that.
    dismissNotice("unlock:authenticator");
    setMethod(id);
    setError(null);
    setConfirm("");
    setProtectorSecret("");
    setReveal(false); // one toggle serves every field
  }

  const pinProblems =
    firstRun && activeMethod === "pin" ? pinPolicyProblems(pin) : [];
  const sealPin = firstRun && activeMethod === "pin";
  const pinEntryReady = sealPin && pinProblems.length === 0;
  useEffect(() => {
    setGuideTextReady("unlock.seal-pin-entry", pinEntryReady);
    return () => setGuideTextReady("unlock.seal-pin-entry", false);
  }, [pinEntryReady]);
  const releaseSecretReady = useRef<(() => void) | null>(null);
  const trackSecretReady = useCallback((element: HTMLInputElement | null) => {
    releaseSecretReady.current?.();
    releaseSecretReady.current = element
      ? attachGuideTextReady("unlock.secret", element)
      : null;
  }, []);
  const bindPasswordField = useCallback(
    (element: HTMLInputElement | null) => {
      passwordRef.current = element;
      secretRef(element);
      trackSecretReady(element);
    },
    [secretRef, trackSecretReady],
  );
  const bindProtectorField = useCallback(
    (element: HTMLInputElement | null) => {
      protectorRef.current = element;
      secretRef(element);
      trackSecretReady(element);
    },
    [secretRef, trackSecretReady],
  );
  const bindPinField = useCallback(
    (element: HTMLInputElement | null) => {
      pinRef.current = element;
      secretRef(element);
      sealPinEntryRef(sealPin ? element : null);
      if (sealPin) trackSecretReady(null);
      else trackSecretReady(element);
    },
    [sealPin, sealPinEntryRef, secretRef, trackSecretReady],
  );
  const pinProblem =
    activeMethod === "pin" && pin.length > 0 ? (pinProblems[0] ?? null) : null;
  const createBlocked = firstRun
    ? activeMethod !== "passkey" || !passkeyHost.ok || !passkeyOk
    : isCeremonyMethod(activeMethod)
      ? !passkeyHost.ok
      : activeMethod !== "pin" || pinProblems.length > 0 || pin !== confirm;

  let unlockBlocked = true;
  if (guestKeyless) unlockBlocked = false;
  else if (noPrimary) unlockBlocked = true;
  else if (awaitingSecondStep)
    unlockBlocked = recoveryMode
      ? recovery.replace(/[^a-z0-9]/gi, "").length < 8
      : totp.replace(/\s/g, "").length < 6;
  else if (awaitingPasskeyDuressCode) unlockBlocked = pin.length < 4;
  else if (isCeremonyMethod(activeMethod)) unlockBlocked = !passkeyHost.ok;
  else if (isTypedProtector(activeMethod))
    unlockBlocked = protectorSecret.trim().length === 0;
  else if (activeMethod === "pin") unlockBlocked = pin.length < 4;
  else unlockBlocked = !password;

  const disabled =
    busy || lockedFor > 0 || (firstRun ? createBlocked : unlockBlocked);
  const goVerb = unlockGoVerb({
    busy,
    firstRun,
    awaitingSecondStep,
    awaitingPasskeyDuressCode,
    guestUnlock,
    activeMethod,
  });

  if (trustedUnlock) {
    return (
      <UnlockStage {...lockStage}>
        <TrustedUnlockGate
          challenge={trustedUnlock}
          onCancel={() => {
            store.cancelTrustedUnlock();
            setError(null);
          }}
        />
      </UnlockStage>
    );
  }

  return (
    <UnlockStage {...lockStage}>
      <div className="unlock__heading">
        <h1 className="unlock__title">
          {unlockTitle({
            signIn: showSignIn || signInStage,
            signInStage,
            firstRun,
            awaitingSecondStep,
          })}
        </h1>
        {!firstRun ? (
          <UnlockUserMenu
            disabled={busy}
            currentVaultId={activeTomb}
            signingIn={showSignIn}
            showAllVaults={vaultCrumb !== null}
            onOpenVaults={onOpenVaults}
            onSignIn={() => {
              cancelPasskeyCeremony();
              if (awaitingSecondStep) store.cancelTotpChallenge();
              setError(null);
              setSigningIn(true);
            }}
            onUnlock={() => {
              setError(null);
              setSigningIn(false);
            }}
            onPickVault={(vault: DeviceVault) => {
              cancelPasskeyCeremony();
              setError(null);
              setBusy(true);
              void switchVault(vault.id)
                .then(() => setSigningIn(false))
                .catch((caught) => {
                  setError(
                    caught instanceof Error
                      ? caught.message
                      : "Could not switch vault.",
                  );
                })
                .finally(() => setBusy(false));
            }}
          />
        ) : null}
      </div>

      <PendingImportNote />

      <RequirementsGate
        onOpenSetup={(join) => onOpenSetup("capabilities", join)}
      />
      {/* Setup left no way in: one sentence and the road that fixes it. */}
      <SignInConfigurationNote
        shown={nothingSignsIn && (signInStage || showSignIn)}
        keyRef={setupRef}
        onConfigure={() => onOpenSetup("identity")}
      />

      {signInStage ? (
        <GuideTarget id="unlock.signin">
          <SignInPanel
            placement="primary"
            providers={providers}
            onUseLocalOnly={onCreate}
            onSignedIn={() => {
              setSigningIn(false);
              onCreate();
            }}
          />
        </GuideTarget>
      ) : showSignIn ? (
        <GuideTarget id="unlock.signin">
          <SignInPanel
            placement="secondary"
            providers={providers}
            onSignedIn={() => setSigningIn(false)}
          />
        </GuideTarget>
      ) : (
        <form
          className="unlock__form"
          ref={formRef}
          onSubmit={(e) => void onSubmit(e)}
        >
          {hasTotpStep ? (
            <UnlockSteps
              awaitingSecondStep={awaitingSecondStep}
              authenticatorOnly={
                secondSteps.length === 1 && secondSteps[0] === "totp"
              }
            />
          ) : null}

          {noPrimary ? <NoPrimaryNote /> : null}

          {showMethodTabs ? (
            <MethodTabs
              listRef={methodsRef}
              methods={methods}
              active={activeMethod}
              disabled={lockedFor > 0}
              tabRef={(id) =>
                id === "passkey"
                  ? passkeyRef
                  : firstRun && id === "pin"
                    ? sealPinRef
                    : undefined
              }
              onPick={pickMethod}
            />
          ) : null}

          {awaitingSecondStep ? (
            <SecondStepFields
              secondSteps={secondSteps}
              activeSecondStep={activeSecondStep}
              recoveryMode={recoveryMode}
              hasRecoveryCodes={!!header?.unlocks?.recovery}
              sent={sent}
              resendIn={resendIn}
              busy={busy}
              lockedFor={lockedFor}
              totp={totp}
              recovery={recovery}
              totpRef={totpRef}
              onPickStep={(id) => {
                setSecondStep(id);
                setTotp("");
                setError(null);
              }}
              onTotp={setTotp}
              onRecovery={setRecovery}
              onUseRecoveryCode={() => {
                setRecoveryMode(true);
                setError(null);
              }}
              onUseCode={() => {
                setRecoveryMode(false);
                setRecovery("");
                setError(null);
              }}
              onResend={() => {
                requestedFor.current = null;
                setSent(null);
                setSentAt(null);
                setTotp("");
                setError(null);
              }}
              onStartOver={() => {
                store.cancelTotpChallenge();
                setTotp("");
                setRecovery("");
                setRecoveryMode(false);
                setError(null);
              }}
              onComplete={() => formRef.current?.requestSubmit()}
            />
          ) : null}

          {(firstRun || !awaitingSecondStep) &&
          isCeremonyMethod(activeMethod) ? (
            <PasskeyChoice
              host={passkeyHost}
              seals={firstRun && activeMethod === "passkey"}
              value={attachment}
              onPick={ceremony.pickAttachment}
            />
          ) : null}

          {showsPinField ? (
            <div className="field">
              <label htmlFor="unlock-pin">
                {awaitingPasskeyDuressCode
                  ? "Code"
                  : firstRun
                    ? "Device PIN"
                    : "PIN"}
              </label>
              <input
                id="unlock-pin"
                ref={bindPinField}
                type={reveal ? "text" : "password"}
                inputMode="numeric"
                autoComplete={firstRun ? "new-password" : "one-time-code"}
                value={pin}
                title={
                  firstRun
                    ? `${MIN_PIN_LENGTH}–${MAX_PIN_LENGTH} characters, no spaces. Do not use the same character throughout or a sequence of digits.`
                    : undefined
                }
                aria-invalid={pinProblem ? true : undefined}
                aria-describedby={pinProblem ? "unlock-pin-hint" : undefined}
                data-guide-pin-ready={
                  sealPin ? pinProblems.length === 0 : undefined
                }
                {...(sealPin
                  ? {
                      "data-guide-text-ready": pinEntryReady ? "true" : "false",
                    }
                  : {})}
                disabled={busy || lockedFor > 0}
                onChange={(event) => {
                  const next = event.target.value;
                  setPin(next);
                  if (sealPin && pinPolicyProblems(next).length === 0) {
                    focusGuideTextTarget("unlock.seal-pin-confirm");
                  }
                }}
              />
              {pinProblem ? (
                <p id="unlock-pin-hint" className="hint" aria-live="polite">
                  {pinProblem}
                </p>
              ) : null}
            </div>
          ) : null}

          {showsPrimaryField &&
          (activeMethod === "recovery" || activeMethod === "age") ? (
            <ProtectorField
              method={activeMethod}
              value={protectorSecret}
              reveal={reveal}
              disabled={busy || lockedFor > 0}
              inputRef={bindProtectorField}
              onValue={setProtectorSecret}
              onReveal={() => setReveal((value) => !value)}
            />
          ) : null}

          {showsPrimaryField && !firstRun && activeMethod === "password" && (
            <div className="field">
              <label htmlFor="master">Password</label>
              <div className="unlock__reveal">
                <input
                  id="master"
                  ref={bindPasswordField}
                  type={reveal ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  disabled={busy || lockedFor > 0}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setReveal((value) => !value)}
                  aria-label={reveal ? "Hide password" : "Show password"}
                >
                  {reveal ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                </button>
              </div>
            </div>
          )}

          {firstRun && activeMethod === "pin" ? (
            <PinConfirmation
              value={confirm}
              onChange={setConfirm}
              inputRef={sealPinConfirmRef}
              reveal={reveal}
              disabled={busy}
              mismatch={confirm.length > 0 && pin !== confirm}
              ready={pinProblems.length === 0 && pin === confirm}
            />
          ) : null}

          <SealActions
            guideRef={firstRun ? sealActionsRef : undefined}
            buttonRef={(element) => {
              goRef.current = element;
              submitRef(element);
              sealRef(firstRun ? element : null);
            }}
            firstRun={firstRun}
            activeMethod={activeMethod}
            header={header}
            awaitingSecondStep={awaitingSecondStep}
            durable={durable}
            error={error}
            aside={ceremony.aside}
            lockedFor={lockedFor}
            failedAttempts={failedAttempts}
            disabled={disabled}
            busy={busy}
            goVerb={goVerb}
            ceremony={
              isCeremonyMethod(activeMethod) &&
              !awaitingSecondStep &&
              !awaitingPasskeyDuressCode
            }
            showAction={!noPrimary}
          />
        </form>
      )}

      <UnlockFoot
        firstRun={firstRun}
        offerPassword={false}
        showSignIn={showSignIn}
        showReset={showReset}
        guestKeyless={guestKeyless}
        busy={busy}
        setError={setError}
        onUsePassword={() => undefined}
        onShowReset={setShowReset}
        canRecover={methods.includes("recovery") && showMethodTabs}
        onUseRecovery={() => pickMethod("recovery")}
        secretRef={protectorRef}
        onDeleteVault={() => void store.destroy()}
      />
    </UnlockStage>
  );
}
