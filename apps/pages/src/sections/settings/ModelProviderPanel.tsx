import {
  type BrowserInferenceVerdict,
  browserInference,
} from "@opensesame/app-core/lib/browser-inference.js";
import {
  type LocalModelAvailabilityState,
  commandModelState,
} from "@opensesame/app-core/lib/command-bar/model-availability.js";
import { detectSpeechRecognition } from "@opensesame/app-core/lib/command-bar/speech.js";
import {
  MODEL_PROVIDER_PRESETS,
  type ModelProviderPreset,
} from "@opensesame/app-core/lib/model-catalog.js";
import { subscribeModelKeys } from "@opensesame/app-core/lib/model-keys/active.js";
import {
  type ModelProviderRecord,
  NO_INFERENCE_CHOICE,
  type ResolvedModelPlane,
  browserInferenceForCommands,
  loadModelProvider,
  resolveModelPlane,
  saveModelProvider,
  withInference,
} from "@opensesame/app-core/lib/model-provider.js";
import {
  type ModelSlugOption,
  connectedHarnessProviderIds,
  inferenceSlugOptions,
  voiceSlugOptions,
} from "@opensesame/app-core/lib/model-slugs.js";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { FailureNotice } from "../../components/FailureNotice.js";
import { FormCommit } from "../../components/FormCommit.js";
import { IconArrowRight, IconDownload } from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import { landFocus } from "../../lib/focus.js";
import { GuideTarget } from "../../tutorial/registry/react.jsx";
import { useSupportIfMounted } from "../../tutorial/support-access.js";
import { ModelRoleSelects } from "./AiModelRoles.js";
import { featureConfigPath } from "./feature-config-path.js";

export type { ModelProviderPreset };
export { MODEL_PROVIDER_PRESETS };

type Flash = { tone: "ok" | "err"; text: string };

function planeSentence(plane: ResolvedModelPlane): string {
  switch (plane.because) {
    case "configured":
      return plane.kind === "browser"
        ? "Running on this device, in this browser. Nothing leaves the page."
        : plane.kind === "local"
          ? "Running on this machine. Nothing crosses your network."
          : "Hosted model selected. Answers require a verified connector and active Remote AI support and External connectors capabilities.";
    case "fell-back-to-browser":
      return "No provider set, so this device's own model is doing it. Nothing leaves the page — this is the narrowest arrangement available.";
    case "browser-not-ready":
      return "This device could run a model, but not without fetching one first. Until then password changes stay manual.";
    default:
      return "No model. OpenSesame opens the right settings page and you make the change yourself; it never half-tries.";
  }
}

/** A save's outcome: a mark beside the picker, and a failure also in the tray. */
function SaveFlash({ flash }: { flash: Flash | null }) {
  return (
    <>
      <FailureNotice
        id="settings:model-provider:save"
        title="Model choice"
        message={flash?.tone === "err" ? flash.text : null}
      />
      {flash ? (
        <StatusMark
          tone={flash.tone === "ok" ? "ok" : "err"}
          label={flash.text}
        />
      ) : null}
    </>
  );
}

function useModelChoice() {
  const [record, setRecord] = useState<ModelProviderRecord>(loadModelProvider);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const commit = useCallback(async (next: ModelProviderRecord) => {
    setBusy(true);
    setFlash(null);
    try {
      await saveModelProvider(next);
      setRecord(next);
      setFlash({ tone: "ok", text: "Saved." });
    } catch {
      setFlash({
        tone: "err",
        text: "Could not save this choice on this device.",
      });
    } finally {
      setBusy(false);
    }
  }, []);

  return { record, busy, flash, commit };
}

/** Use the same text-only probe as the command bar. The Support panel
 * owns the download and its explicit confirmation. Never replay a command. */
function CommandModelSetup({
  busy,
  switchModel,
}: {
  busy: boolean;
  switchModel: (() => void) | null;
}) {
  const support = useSupportIfMounted();
  const [state, setState] = useState<LocalModelAvailabilityState>();
  const open = support?.view.open;
  useEffect(() => {
    if (open) return;
    let current = true;
    void commandModelState().then((result) => {
      if (current) setState(result);
    });
    return () => {
      current = false;
    };
  }, [open]);
  if (!state) return null;
  if (
    switchModel &&
    (state === "available" || (support && state !== "unavailable"))
  )
    return (
      <FormCommit
        label="Switch commands, Support and password changes to this browser’s AI"
        busy={busy}
        onClick={switchModel}
      />
    );
  if (state === "available")
    return (
      <FormCommit
        label="Try a command in your own words"
        icon={<IconArrowRight size={18} />}
        onClick={() => landFocus(document.getElementById("command-bar-input"))}
      />
    );
  if (support && (state === "downloadable" || state === "downloading"))
    return (
      <FormCommit
        label="Open Support for the on-device model download"
        icon={<IconDownload size={18} />}
        onClick={() => support.support.open()}
      />
    );
  return (
    <StatusMark
      tone="warn"
      label="The on-device model is unavailable in this browser."
    />
  );
}

/** A text command needs neither speech nor a model that can read a page.
 * Keep any existing provider until the person chooses to replace it. */
function CommandSetupPanel() {
  const { record, busy, flash, commit } = useModelChoice();
  return (
    <>
      <CommandModelSetup
        busy={busy}
        switchModel={
          browserInferenceForCommands(record)
            ? null
            : () => void commit(withInference(record, NO_INFERENCE_CHOICE))
        }
      />
      <SaveFlash flash={flash} />
    </>
  );
}

/**
 * Voice + inference role picks. Agent Harnesses configures hosted providers;
 * this panel only chooses which slug each role uses.
 *
 * `embedded`: drawn inside a section that already has its subheader (AI on
 * Settings › Features) — no second "Models" label that would read as a
 * section of its own; the plane's mark moves into the tile.
 */
export function ModelProviderPanel({
  embedded = false,
  forReset = false,
}: {
  embedded?: boolean;
  forReset?: boolean;
} = {}) {
  const { record, busy, flash, commit } = useModelChoice();
  const [verdict, setVerdict] = useState<BrowserInferenceVerdict | null>(null);
  const [voiceOptions, setVoiceOptions] = useState<ModelSlugOption[]>(() =>
    voiceSlugOptions(detectSpeechRecognition() !== null),
  );
  const [inferenceOptions, setInferenceOptions] = useState<ModelSlugOption[]>(
    () =>
      inferenceSlugOptions({
        browserReady: false,
        connectedProviderIds: [],
      }),
  );

  useEffect(() => {
    const speechReady = detectSpeechRecognition() !== null;
    setVoiceOptions(voiceSlugOptions(speechReady));
    let live = true;
    void (async () => {
      const [browser, connected] = await Promise.all([
        browserInference(),
        connectedHarnessProviderIds(),
      ]);
      if (!live) return;
      setVerdict(browser);
      setInferenceOptions(
        inferenceSlugOptions({
          browserReady: browser.plane === "builtin",
          connectedProviderIds: connected,
        }),
      );
    })();
    return () => {
      live = false;
    };
  }, []);

  useSavedModelChoiceRefresh(verdict, setInferenceOptions);

  const plane = verdict ? resolveModelPlane(record, verdict) : null;
  // No model is a choice the Inference select already shows, not an error:
  // a red × by the heading read as a key that closed it.
  const planeMark =
    plane && plane.kind !== "none" ? (
      <StatusMark tone="ok" label={planeSentence(plane)} />
    ) : null;

  const tile = (
    <div className="conn-tile" id={embedded ? "model-provider" : undefined}>
      <div className="conn-tile__body">
        <ModelRoleSelects
          forReset={forReset}
          record={record}
          busy={busy}
          voiceOptions={voiceOptions}
          inferenceOptions={inferenceOptions}
          onCommit={(next) => void commit(next)}
        />
        {embedded ? planeMark : null}
        <SaveFlash flash={flash} />
        {forReset && !busy ? (
          <p className="setup-tip">
            <Link
              to={featureConfigPath("password-reset")}
              state={{ fromSetup: true }}
            >
              Check password reset setup
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
  if (embedded) return tile;
  return (
    <div className="conn-group" id="model-provider">
      <h3 className="conn-group__label">
        Models
        {planeMark}
      </h3>
      {tile}
    </div>
  );
}

/** The picker contributed to the AI section of Settings › Features. */
export function EmbeddedModelProviderPanel() {
  const { state } = useLocation();
  const [params] = useSearchParams();
  return (
    <GuideTarget id="settings.model-provider">
      {state?.forCommands === true ? (
        <CommandSetupPanel />
      ) : (
        <ModelProviderPanel
          embedded
          forReset={params.get("setup") === "password-reset"}
        />
      )}
    </GuideTarget>
  );
}

function useSavedModelChoiceRefresh(
  verdict: BrowserInferenceVerdict | null,
  setInferenceOptions: (options: ModelSlugOption[]) => void,
) {
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void connectedHarnessProviderIds().then((connected) => {
        if (live)
          setInferenceOptions(
            inferenceSlugOptions({
              browserReady: verdict?.plane === "builtin",
              connectedProviderIds: connected,
            }),
          );
      });
    };
    const unsubscribe = subscribeModelKeys(refresh);
    window.addEventListener("opensesame:ai-connections-changed", refresh);
    return () => {
      live = false;
      unsubscribe();
      window.removeEventListener("opensesame:ai-connections-changed", refresh);
    };
  }, [verdict?.plane, setInferenceOptions]);
}
