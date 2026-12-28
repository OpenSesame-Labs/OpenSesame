import { featureEnv } from "../host/capability-artifacts.js";
/**
 * The shell's recommender (ADR 0221): it listens for what a person just did
 * and makes the one recommendation that act brings up, once.
 *
 * The registry and the policy are app-core's (`lib/recommendations.ts`). This
 * is the part that knows the device: which switches are off and could be on,
 * which integration sections are drawn, whether a backup is saved. The
 * recommendation is an ordinary notice — it rings as a toast with one worded
 * key and stays in the tray until it is dismissed — so there is no second
 * surface and nothing new for a screen reader to learn.
 *
 * A "turn on" key is the feature's own switch, pressed from here: the same
 * proposal, the same commit and the same consent receipt as Settings ›
 * Features (ADR 0130). Nothing is fetched or activated before that press.
 *
 * It draws nothing, and guidance switched off silences it.
 */

import {
  type FeatureId,
  featureById,
  featureState,
  isSwitchable,
  switchFeature,
} from "@opensesame/app-core/lib/capabilities/features.js";
import type { IntegrationId } from "@opensesame/app-core/lib/capabilities/integrations.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import {
  loadGuidance,
  rememberRecommendationMade,
  tipsMaySpeak,
} from "@opensesame/app-core/lib/guidance.js";
import {
  type AppendStatusNoticeInput,
  appendStatusNotice,
  dismissNotice,
} from "@opensesame/app-core/lib/notices.js";
import { passwordResetVaultUiSeams } from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import {
  CORE_RECOMMENDATIONS,
  RECOMMENDATIONS,
  type Recommendation,
  type RecommendationFacts,
  type RecommendationTrigger,
  pickRecommendation,
  signalRecommendation,
  subscribeRecommendationSignals,
} from "@opensesame/app-core/lib/recommendations.js";
import { sessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { vaultJustCreated } from "@opensesame/app-core/lib/vault/pending-import.js";
import { capsuleRecordsFor } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useContext, useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { useComposition } from "../bindings/capabilities.js";
import { backupFile, fileScope } from "../lib/backup-file-sync.js";
import { hasBackup } from "../lib/setup-suggestions.js";
import { useIdentityConfigured } from "../lib/use-configured.js";
import { useVault } from "../lib/vault/hooks.js";
import { useIntegrationsDrawn } from "../sections/settings/use-integrations-drawn.js";
import {
  commitProposal,
  currentRoots,
} from "../sections/settings/useCapabilityChange.js";
import { guideSnapshotActive } from "../tutorial/guide-snapshot-active.js";
import { SupportContext } from "../tutorial/support-context.js";
import { SetupSession } from "./SetupTipSession.js";
import { offerTelemetry } from "./telemetry-offer.js";

/**
 * What the recommender needs to know about this device, read at the moment a
 * signal arrives. Everything but readiness and the saved backup, which are
 * asked for then.
 */
export type RecommenderDevice = Readonly<{
  featureOn: (id: FeatureId) => boolean;
  featureAvailable: (id: FeatureId) => boolean;
  integrationDrawn: (id: IntegrationId) => boolean;
  /** The plan's approved capabilities, for the readiness check. */
  approved: readonly string[] | undefined;
}>;

/** The device as the composition, the roads and the configuration say it is. */
function useDevice(): RecommenderDevice {
  const { plan } = useComposition();
  const identityApi = useIdentityConfigured();
  const drawn = useIntegrationsDrawn();
  return {
    featureOn: (id) => featureState(featureById(id), plan).on,
    featureAvailable: (id) => {
      const feature = featureById(id);
      return (
        isSwitchable(feature, plan, featureEnv(identityApi)) &&
        featureState(feature, plan).available.length > 0
      );
    },
    integrationDrawn: (id) =>
      drawn.some(({ integration }) => integration.id === id),
    approved: plan?.approvedCapabilities,
  };
}

/** Switch a feature on in place: its own switch, pressed from a notice. */
async function turnOn(feature: FeatureId): Promise<string | null> {
  if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false) return "";
  const snapshot = capabilityPorts.compositionStore.getSnapshot();
  const proposal = switchFeature(
    {
      roots: currentRoots(snapshot.selection),
      alternatives: snapshot.selection?.chosenAlternatives ?? {},
    },
    featureById(feature),
    true,
    snapshot.plan,
    capabilityPorts.CAPABILITY_CATALOG,
  );
  return commitProposal(snapshot, proposal);
}

export const recommenderSeams = {
  /** After the act's own navigation and toast have settled. */
  delayMs: 700,
  useDevice,
  /** Resolves null when the switch landed, else why it did not. */
  turnOn,
  backupSaved: hasBackup,
  guest: () => vaultStore.getSnapshot().guest === true,
  /** A recovery key opens this vault, and somebody has said they hold it. */
  recoveryKeySaved: (): boolean => {
    const { header, prefs } = vaultStore.getSnapshot();
    return capsuleRecordsFor(header, "recovery").some(
      (record) => record.protectorId !== prefs.unansweredRecoveryKey,
    );
  },
  /** What password reset lacks now: a runtime, a model, or nothing. */
  passwordResetBlocker: async (
    approved: readonly string[] | undefined,
  ): Promise<"runtime" | "model" | null> => {
    if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false) return null;
    const readiness =
      await passwordResetVaultUiSeams.evaluateReadiness(approved);
    if (
      readiness.ok ||
      readiness.reason === "feature-off" ||
      readiness.reason === "approval"
    )
      return null;
    return readiness.reason;
  },
};

/** A core-only build could never want the ones that need a feature. */
const OFFERED =
  import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false
    ? CORE_RECOMMENDATIONS
    : RECOMMENDATIONS;

const noticeId = (id: string) => `recommend.${id}`;

/**
 * Put the recommendation's one tray row, replacing what it said before. It
 * is appended, not set: a recommendation is an arrival, so it rings as a
 * toast, where a standing page condition would only move the badge.
 */
function ring(id: string, notice: Omit<AppendStatusNoticeInput, "id">): void {
  dismissNotice(id);
  appendStatusNotice({ ...notice, id });
}

/**
 * The switch in flight, if any. A switch reads the installation's selection
 * and commits it with one feature added; two pressed close together would
 * both read the same selection, and the second commit would drop the first
 * feature while both confirmations said it was on. So they take turns: each
 * reads the selection only after the one before it has landed.
 */
let switching: Promise<unknown> = Promise.resolve();

/** Why a switch did not land, as a sentence; a throw is a refusal too. */
function refusal(feature: FeatureId): Promise<string | null> {
  const turn = switching.then(async () => {
    try {
      return await recommenderSeams.turnOn(feature);
    } catch {
      return "";
    }
  });
  switching = turn;
  return turn;
}

function make(entry: Recommendation, navigate: (to: string) => void): void {
  const id = noticeId(entry.id);
  const { action } = entry;
  const run = () => {
    if (action.kind === "open") {
      dismissNotice(id);
      navigate(action.to);
      return;
    }
    // A core-only build has no optional feature to switch on in place.
    if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false) return;
    const title = featureById(action.feature).title;
    const settings = {
      to: action.next ?? `/settings/features#feature-${action.feature}`,
      label: `Open ${title} settings`,
    };
    void refusal(action.feature).then((refused) => {
      if (refused === null) {
        ring(id, {
          tone: "info",
          title: `${title} is on`,
          body: action.next
            ? "One step is left: open its settings to finish connecting it."
            : "It can be switched off again in Settings, under Features.",
          open: settings,
        });
        return;
      }
      ring(id, {
        tone: "warn",
        title,
        body: refused
          ? `It could not be turned on: ${refused}`
          : "It could not be turned on.",
        open: {
          ...settings,
          to: `/settings/features#feature-${action.feature}`,
        },
      });
    });
  };
  ring(id, {
    tone: "info",
    title: entry.title,
    body: entry.body,
    // The act is a closure and is not kept across a reload; the route is. A
    // restored row still leads to where the recommendation is answered.
    open: {
      to:
        action.kind === "open"
          ? action.to
          : `/settings/features#feature-${action.feature}`,
      label: entry.label,
    },
    act: {
      label: entry.label,
      icon: action.kind === "feature" ? "power" : "settings",
      // Going to a settings section leaves the tray: it closes first, so it
      // is not left over the page the key just opened.
      opens: action.kind === "open",
      worded: true,
      compactTitle: entry.compactTitle,
      run,
    },
  });
}

export function Recommender(): null {
  useEffect(() => offerTelemetry(() => refusal("telemetry")), []);
  const navigate = useNavigate();
  const device = recommenderSeams.useDevice();
  const support = useContext(SupportContext);
  const session = useContext(SetupSession);
  // Read at signal time: a signal must see the device as it is then, and the
  // subscription must not be torn down and rebuilt on every plan change.
  const live = useRef({ device, navigate });
  live.current = { device, navigate };

  useEffect(() => {
    const guiding = () =>
      Boolean(support?.view().guideReserved) ||
      guideSnapshotActive(support?.view().guide ?? null);
    const quiet = () => sessionTutorialsPaused() || guiding();
    // The first sign-in is when a walkthrough is most likely to start, and
    // it is also the one moment the vault-opened tip exists for. So that one
    // signal is held while a walkthrough runs and heard when it is over,
    // instead of being lost. Tips paused for the session still drop it.
    let held: RecommendationTrigger | null = null;
    const hold = (trigger: RecommendationTrigger): boolean => {
      if (!quiet()) return false;
      if (trigger === "vault.opened" && guiding() && !sessionTutorialsPaused())
        held = trigger;
      return true;
    };
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let mounted = true;
    const guidanceFor = (trigger: RecommendationTrigger) => {
      if (hold(trigger)) return null;
      const guidance = loadGuidance();
      return tipsMaySpeak(guidance) && !vaultStore.getSnapshot().decoy
        ? guidance
        : null;
    };
    const consider = async (trigger: RecommendationTrigger) => {
      if (!guidanceFor(trigger)) return;
      // Readiness is asked only where a recommendation turns on it.
      const passwordResetBlocker =
        trigger === "password.generated" &&
        live.current.device.featureOn("password-reset")
          ? await recommenderSeams.passwordResetBlocker(
              live.current.device.approved,
            )
          : null;
      // The check takes a moment. Everything else is read after it, so a
      // person who switched guidance off meanwhile, or a shell that is
      // gone, is not answered with a recommendation recorded as made.
      if (!mounted) return;
      const guidance = guidanceFor(trigger);
      if (!guidance) return;
      const now = live.current;
      const facts: RecommendationFacts = {
        featureOn: now.device.featureOn,
        featureAvailable: now.device.featureAvailable,
        // A guest can save an item too. Reserve the once-per-device backup
        // suggestion for a vault the person has chosen to keep.
        integrationDrawn: (id) =>
          (id !== "backups" || !recommenderSeams.guest()) &&
          now.device.integrationDrawn(id),
        backupSaved: backupCovered(trigger),
        recoveryKeySaved: recommenderSeams.recoveryKeySaved(),
        passwordResetBlocker,
      };
      const made = new Set(guidance.recommendations);
      const entry = pickRecommendation(trigger, facts, made, OFFERED);
      if (entry === null || (session && !session.allowNotice(entry.id))) return;
      rememberRecommendationMade(entry.id);
      make(entry, now.navigate);
    };
    const hear = (trigger: RecommendationTrigger) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        // A readiness check that fails leaves nothing to recommend.
        void consider(trigger).then(undefined, () => undefined);
      }, recommenderSeams.delayMs);
      timers.add(timer);
    };
    const stop = subscribeRecommendationSignals((trigger) => {
      if (!hold(trigger)) hear(trigger);
    });
    const release = support?.subscribe(() => {
      if (held === null || quiet()) return;
      const trigger = held;
      held = null;
      hear(trigger);
    });
    return () => {
      mounted = false;
      stop();
      release?.();
      for (const timer of timers) clearTimeout(timer);
    };
  }, [session, support]);

  return null;
}

/**
 * Opening a vault is an act (ADR 0221 §5): it is the first thing a person
 * does with one, and the moment to say that nothing keeps a copy of it
 * anywhere but this browser. The shell says it happened, once per vault it
 * opens, and the recommender above decides whether that earns the backups
 * recommendation: only while no backup is saved, and only once per device.
 *
 * A guest session is not a vault a person keeps, so it says nothing; a guest
 * vault that gains its first key becomes one, and says it then. Mounted
 * after the recommender, so the signal is heard. It draws nothing.
 */
export function VaultOpenedSignal(): null {
  const { status, guest } = useVault();
  const kept = status === "unlocked" && guest !== true;
  useEffect(() => {
    // A vault made a moment ago has its own first question on screen, the
    // recovery key, and holds nothing yet to lose (ADR 0232).
    if (kept && !vaultJustCreated()) signalRecommendation("vault.opened");
  }, [kept]);
  return null;
}

// Post-save file choices already cover this recommendation.
function backupCovered(trigger: RecommendationTrigger) {
  const scope = fileScope(vaultStore.getSnapshot());
  return (
    (scope !== null &&
      (trigger === "item.saved" || backupFile.state(scope) === "synced")) ||
    recommenderSeams.backupSaved()
  );
}
