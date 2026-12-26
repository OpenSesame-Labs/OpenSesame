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
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { PERSONAL_PROJECT_ID } from "@opensesame/app-core/lib/projects.js";
import type { FederatedProviderSummary } from "@opensesame/app-core/lib/providers.js";
import { noWayIn } from "@opensesame/app-core/lib/settings.js";
import { loadSetup } from "@opensesame/app-core/lib/setup.js";
import {
  type UnlockTabId,
  isProtectorUnlockMethod,
} from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { SentCode } from "@opensesame/app-core/lib/vault/remote-code.js";
import {
  type SecondStepId,
  checkWebauthnHost,
  formatWebauthnHostError,
  listSecondSteps,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  type DeviceVault,
  deviceHasSeveralVaults,
  listDeviceVaults,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useFileWaitingForVault } from "../bindings/pending-import.js";
import { checkForAppUpdate } from "../lib/pwa-update.js";
import { useVault, useVaultStore } from "../lib/vault/hooks.js";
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
  LegacyPasswordRecreateNote,
  MethodTabs,
  NoPrimaryNote,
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
  passwordWrapOnly,
  resolveActiveUnlockMethod,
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
 * How a device with no vault gets one: the create page, or sign-in where a
 * provider is configured. The create page seals with a passkey. A device-key
 * road is not offered on first run.
 */
type FirstRunRoad = "create" | "signin";

/**
 * A device with no vault opens on the page that makes one (ADR 0232); nothing
 * is put in front of it (ADR 0090), sign-in included: that is a link on the
 * page, where a provider is configured at all. A shared link opens join
 * itself (ADR 0136), and a managed instance's required roots sit beside it.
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
  // Signing out to switch account comes back to sign-in, vault or no vault.
  const [road, setRoad] = useState<FirstRunRoad>(() =>
    outcomeWantsSignIn(readAuthOutcome()) ? "signin" : "create",
  );
  // A file waits for the vault it is for, and signing in makes none (ADR 0188).
  const startsFromFile = useFileWaitingForVault(status);
  // Guest prepare leaves status empty (no wrap on disk), which is Unlock.
  const frontDoor =
    status === "empty" &&
    !isGuestSessionTomb(tomb ?? null) &&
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
        onSignIn={
          startsFromFile || unlockScreenDependencies.noWayIn()
            ? undefined
            : () => setRoad("signin")
        }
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
  /** First run, signing in; otherwise a first run here seals with a device key. */
  signInFirst: boolean;
  /** Back to the create page. */
  onCreate: () => void;
}) {
  const {
    submitRef,
    secretRef,
    passkeyRef,
    setupRef,
    methodsRef,
    sealRef,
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
  // `checkWebauthnHost()` returns a new object every call. The notice effect
  // dismisses on a dependency change, so an unchanged host must stay the same
  // value or the tray row is removed and posted again on every render.
  const probedHost = checkWebauthnHost();
  const passkeyHost = useMemo(
    () => ({
      ok: probedHost.ok,
      hostname: probedHost.hostname,
      fixUrl: probedHost.fixUrl,
      reason: probedHost.reason,
    }),
    [probedHost.ok, probedHost.hostname, probedHost.fixUrl, probedHost.reason],
  );
  const passkeyOk = usePasskeyRoad(passkeyHost.ok);
  const signInStage = firstRun && signInFirst;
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
  // A password wrap is not a tab. The vault is opened with a passkey (or a
  // recovery key, when that tab is still in `methods`), not left blocked.
  const passwordOnly = passwordWrapOnly({ firstRun, header, methods });
  useEffect(() => {
    if (!passwordOnly || passkeyHost.ok) return;
    const body = formatWebauthnHostError(passkeyHost);
    setStatusNotice({
      id: "unlock:passkey-host",
      tone: "warn",
      title: "Passkey",
      body,
    });
    return () => dismissNotice("unlock:passkey-host");
  }, [passwordOnly, passkeyHost]);
  const legacyPasswordRecreate = passwordOnly && passkeyOk;
  const [legacyRecreateConfirmed, setLegacyRecreateConfirmed] = useState(false);
  const legacyRecreateScope = `${activeTomb}:${header?.protection?.vaultId ?? "none"}:${passwordOnly}`;
  useEffect(() => {
    setLegacyRecreateConfirmed(false);
  }, [legacyRecreateScope]);
  const passkeySealRun =
    firstRun || (legacyPasswordRecreate && legacyRecreateConfirmed);
  // A guest tomb with no key at all: guest entry itself is the road in.
  // A password or PIN wrap is not "no key": it is replaced with a passkey,
  // not skipped by guest entry.
  const guestKeyless = guestUnlock && methods.length === 0 && !passwordOnly;
  // An authenticator code but no key it could follow: nothing here can open
  // this vault, so say so rather than draw tabs that all fail. A password
  // wrap steers to a passkey when WebAuthn can run.
  const noPrimary =
    !firstRun && !guestUnlock && !passwordOnly && methods.length === 0;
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
  const pickedMethod =
    method && methods.includes(method) ? method : fallbackMethod;
  const activeMethod = resolveActiveUnlockMethod({
    passwordOnly,
    pickedMethod,
    methods,
  });
  const showMethodTabs =
    !awaitingSecondStep &&
    !awaitingPasskeyDuressCode &&
    !noPrimary &&
    methods.length > 0;
  // A field is drawn only for a method this vault can open. A password wrap
  // is not one of them. The duress code reuses the PIN field after a passkey.
  const showsPrimaryField =
    !awaitingSecondStep && methods.includes(activeMethod);
  const keyed = showMethodTabs && showsPrimaryField;
  useUnlockRoute(signInStage, showSignIn, keyed ? activeMethod : "");
  const showsPinField =
    !firstRun &&
    !awaitingSecondStep &&
    (awaitingPasskeyDuressCode ||
      (showsPrimaryField && activeMethod === "pin"));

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
  const pinRef = useRef<HTMLInputElement>(null);
  const protectorRef = useRef<HTMLInputElement>(null);
  const totpRef = useRef<HTMLInputElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { stage: lockStage } = useUnlockLockV5(status);

  const lockedFor = useCountdown(lockedOutUntil);
  const ceremony = usePasskeyCeremony(
    setAwaitingPasskeyDuressCode,
    setBusy,
    setError,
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
    protectorRef,
    goRef,
    formRef,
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
    event.preventDefault();
    // A disabled control still receives a synthetic submit. PIN and an
    // unconfirmed legacy wrap must not run.
    if (disabled) return;
    // A first-run seal is passkey-only. A PIN tab or a tutorial step must
    // not submit, even when the control is somehow enabled. A protector the
    // header enrolled (a recovery key) opens the vault: it is a road, not a
    // seal, and is never blocked by the recreate flag.
    if (
      (firstRun || legacyPasswordRecreate) &&
      activeMethod !== "passkey" &&
      !isProtectorUnlockMethod(activeMethod)
    ) {
      setError("Choose a passkey for this vault.");
      return;
    }
    await submitUnlockForm({
      event,
      busy,
      setBusy,
      setError,
      firstRun,
      legacyPasswordRecreate,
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
      protectorSecret,
      recovery,
      totp,
      setPin,
      setConfirm,
      setProtectorSecret,
      setRecovery,
      setTotp,
      pinRef,
      protectorRef,
      totpRef,
      goRef,
      pendingFocus,
    });
  }

  function pickMethod(id: UnlockTabId): void {
    if (firstRun && id !== "passkey") return;
    cancelPasskeyCeremony();
    // The fallback notice steers toward one tab; picking any other ends that.
    dismissNotice("unlock:authenticator");
    setMethod(id);
    setError(null);
    setConfirm("");
    setProtectorSecret("");
    setReveal(false); // one toggle serves every field
  }

  // A PIN or password never seals the header. Only a passkey ceremony
  // can enable this button on a seal run.
  const createBlocked =
    passkeySealRun &&
    (!isCeremonyMethod(activeMethod) || !passkeyHost.ok || !passkeyOk);

  let unlockBlocked = true;
  if (guestKeyless) unlockBlocked = false;
  else if (legacyPasswordRecreate && !legacyRecreateConfirmed)
    unlockBlocked = true;
  else if (passwordOnly && !passkeyHost.ok) unlockBlocked = true;
  else if (noPrimary) unlockBlocked = true;
  else if (awaitingSecondStep)
    unlockBlocked = recoveryMode
      ? recovery.replace(/[^a-z0-9]/gi, "").length < 8
      : totp.replace(/\s/g, "").length < 6;
  else if (awaitingPasskeyDuressCode) unlockBlocked = pin.length < 4;
  else if (isCeremonyMethod(activeMethod))
    unlockBlocked = !passkeyHost.ok || !methods.includes(activeMethod);
  else if (isTypedProtector(activeMethod))
    unlockBlocked = protectorSecret.trim().length === 0;
  // A PIN wrap never opens the header. Length must not enable Unlock.
  else if (activeMethod === "pin") unlockBlocked = true;
  // Passkey and recovery are roads above. What remains is a password wrap,
  // which never enables this button.
  else
    unlockBlocked =
      !isCeremonyMethod(activeMethod) && !isTypedProtector(activeMethod);

  const disabled =
    busy ||
    lockedFor > 0 ||
    (passkeySealRun ? Boolean(createBlocked) : unlockBlocked);
  const goVerb = unlockGoVerb({
    busy,
    firstRun: passkeySealRun,
    legacyRecreate: legacyPasswordRecreate,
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
            signIn: signInStage || showSignIn,
            firstRun: passkeySealRun,
            legacyRecreate: legacyPasswordRecreate,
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

      {firstRun ? <PendingImportNote /> : null}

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
          {passwordOnly ? (
            <LegacyPasswordRecreateNote
              confirmed={legacyRecreateConfirmed}
              disabled={busy}
              passkeyOk={passkeyOk}
              host={passkeyHost}
              onDelete={() => {
                setBusy(true);
                void Promise.resolve(store.destroy()).finally(() =>
                  setBusy(false),
                );
              }}
              onConfirm={() => {
                setLegacyRecreateConfirmed(true);
                setMethod("passkey");
                setError(null);
              }}
            />
          ) : null}

          {showMethodTabs ? (
            <MethodTabs
              listRef={methodsRef}
              methods={methods}
              active={activeMethod}
              disabled={lockedFor > 0}
              tabRef={(id) => (id === "passkey" ? passkeyRef : undefined)}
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
          isCeremonyMethod(activeMethod) &&
          !(passwordOnly && !passkeyHost.ok) ? (
            <PasskeyChoice
              host={passkeyHost}
              seals={passkeySealRun && activeMethod === "passkey"}
              value={attachment}
              onPick={ceremony.pickAttachment}
            />
          ) : null}

          {showsPinField ? (
            <div className="field">
              <label htmlFor="unlock-pin">
                {awaitingPasskeyDuressCode ? "Code" : "PIN"}
              </label>
              <input
                id="unlock-pin"
                ref={(element) => {
                  pinRef.current = element;
                  secretRef(element);
                }}
                type={reveal ? "text" : "password"}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={pin}
                disabled={busy || lockedFor > 0}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
          ) : null}

          {showsPrimaryField &&
          (activeMethod === "recovery" || activeMethod === "age") ? (
            <ProtectorField
              method={activeMethod}
              value={protectorSecret}
              reveal={reveal}
              disabled={busy || lockedFor > 0}
              inputRef={(element) => {
                protectorRef.current = element;
                secretRef(element);
              }}
              onValue={setProtectorSecret}
              onReveal={() => setReveal((value) => !value)}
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
        offerBackToStart={firstRun && !signInStage}
        onBackToStart={onCreate}
        showSignIn={showSignIn}
        showReset={showReset}
        guestKeyless={guestKeyless}
        busy={busy}
        setError={setError}
        onShowReset={setShowReset}
        canRecover={methods.includes("recovery") && showMethodTabs}
        onUseRecovery={() => pickMethod("recovery")}
        secretRef={protectorRef}
        onDeleteVault={() => void store.destroy()}
      />
    </UnlockStage>
  );
}
