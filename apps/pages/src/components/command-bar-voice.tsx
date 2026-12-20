import type { CommandVoiceProps } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  type SpeechDiagnostics,
  createPushToTalk,
  detectSpeechRecognition,
} from "@opensesame/app-core/lib/command-bar/speech.js";
import { voiceRecognitionLang } from "@opensesame/app-core/lib/model-provider.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  focusCommandBar,
  registerCommandBarMic,
} from "../lib/command-bar/focus.js";

import { FailureNotice } from "./FailureNotice.js";
import { IconX } from "./Icons.js";
import { StatusMark } from "./StatusMark.js";
import { useCoarsePointer } from "./use-coarse-pointer.js";

/**
 * The command bar's voice input — `support.local-ai`'s, contributed through
 * `command-assist` with the model that reads what it hears. Push to talk:
 * the mic starts listening, a second press runs what was heard.
 */
export function CommandBarVoice({
  value = "",
  onListening,
  setValue,
  setNotice,
  run,
  busy,
}: CommandVoiceProps) {
  const button = useRef<HTMLButtonElement>(null);
  const mic = useVoiceListenBar(setValue, setNotice, run, busy, value);
  useEffect(() => {
    onListening?.(mic.listening);
    return () => onListening?.(false);
  }, [mic.listening, onListening]);
  return (
    <>
      {mic.speechOk ? (
        <MicButton
          buttonRef={button}
          listening={mic.listening}
          disabled={busy || mic.talk === null}
          onToggle={() => void mic.onMicToggle()}
        />
      ) : null}
      {mic.listening && (
        <button
          type="button"
          className="command-bar__go"
          aria-label="Cancel listening"
          title="Cancel listening (Esc)"
          onClick={() => {
            mic.cancelListening();
            button.current?.focus();
          }}
        >
          <IconX size={18} />
        </button>
      )}
      {mic.failure ? (
        <StatusMark tone={mic.failure.tone} label={mic.failure.message} />
      ) : null}
      <FailureNotice
        id="command-bar:voice"
        title="Voice input"
        message={mic.failure?.message}
        tone={mic.failure?.tone}
      />
    </>
  );
}

/** A press that failed: the mic key's mark and the tray's notice. */
type VoiceFailure = { message: string; tone: "warn" | "err" };

function isBlocked(code: string | null): boolean {
  return code === "not-allowed" || code === "service-not-allowed";
}

/** Why listening could not start, in the person's words. */
function startErrorNotice(code: string): string {
  if (isBlocked(code)) return "Microphone permission is blocked for this site.";
  if (code === "network")
    return "Speech recognition needs a network path in this browser.";
  return "Couldn’t start listening — try again.";
}

/** What a press that heard nothing tells the person, and where it goes. */
type Silence = { message: string; failed: boolean };

/**
 * What a finished press that heard nothing asks of the person. An engine that
 * cannot run is a failure (the tray); "speak again" is guidance, and stays in
 * the bar's status line.
 */
function silence(diag: SpeechDiagnostics): Silence {
  if (diag.lastError === "network")
    return {
      message:
        "Speech engine needs network access in this browser (try Chrome or Edge).",
      failed: true,
    };
  if (isBlocked(diag.lastError))
    return {
      message: "Microphone permission is blocked for this site.",
      failed: true,
    };
  if (!diag.started)
    return {
      message: "Speech engine never started — try Chrome or Edge on localhost.",
      failed: true,
    };
  if (diag.results === 0)
    return {
      message:
        "No speech heard. Allow the mic, speak while it is lit, then tap again.",
      failed: false,
    };
  return {
    message: "Didn’t catch that — try speaking again.",
    failed: false,
  };
}

/** What a press that ended with words in the field asks of the person. */
function endedNotice(touch: boolean): string {
  return touch
    ? "Listening ended — tap the arrow to run, or tap mic again."
    : "Listening ended — press Enter to run, or tap mic again.";
}

/** Escape while listening abandons the press. */
function useEscapeToCancel(listening: boolean, onCancel: () => void) {
  useEffect(() => {
    if (!listening) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening, onCancel]);
}

function useRecognition(
  setValue: (text: string) => void,
  setNotice: (text: string | null) => void,
) {
  const [listening, setListening] = useState(false);
  const [failure, setFailure] = useState<VoiceFailure | null>(null);
  const listeningRef = useRef(false);

  const previous = useRef("");
  const speechOk = detectSpeechRecognition() !== null;
  // The same reactive read the placeholder uses, so a hybrid device cannot
  // show one voice in the field and the other in the notice. A ref keeps the
  // recogniser from being rebuilt when the pointer changes mid-listen.
  const touch = useCoarsePointer();
  const touchRef = useRef(touch);
  touchRef.current = touch;
  const talk = useMemo(
    () =>
      createPushToTalk({
        lang: () => voiceRecognitionLang(),
        onInterim: (text) => {
          setValue(text);
        },
        onEngineEnd: (text) => {
          listeningRef.current = false;
          setListening(false);
          if (text.trim() !== "") {
            setValue(text);
            if (!touchRef.current) focusCommandBar();
            setNotice(endedNotice(touchRef.current));
            return;
          }
          setValue(previous.current);
          setNotice("Listening ended before speech. Tap mic, then speak.");
        },
        onError: (code) => {
          listeningRef.current = false;
          setListening(false);
          setValue(previous.current);
          setNotice(null);
          setFailure({ message: startErrorNotice(code), tone: "err" });
        },
      }),
    [setNotice, setValue],
  );

  useEffect(
    () => () => {
      if (listeningRef.current) setValue(previous.current);
      listeningRef.current = false;
      talk?.cancel();
    },
    [talk, setValue],
  );

  return {
    listening,
    setListening,
    failure,
    setFailure,
    listeningRef,
    previous,
    speechOk,
    talk,
  };
}
function useVoiceListenBar(
  setValue: (text: string) => void,
  setNotice: (text: string | null) => void,
  run: (utterance: string) => Promise<void>,
  busy: boolean,
  value: string,
) {
  const {
    listening,
    setListening,
    failure,
    setFailure,
    listeningRef,
    previous,
    speechOk,
    talk,
  } = useRecognition(setValue, setNotice);
  const releasing = useRef(false);
  const onMicToggle = useCallback(async () => {
    if (talk === null || busy || releasing.current) return;
    if (listeningRef.current) {
      // Keep Escape active until the browser's last result has settled.
      releasing.current = true;
      const text = (await talk.release()).trim();
      releasing.current = false;
      if (!listeningRef.current) return;
      listeningRef.current = false;
      setListening(false);
      if (text !== "") {
        setValue(text);
        await run(text);
        return;
      }
      setValue(previous.current);
      const heard = silence(talk.diagnostics());
      if (heard.failed) {
        setNotice(null);
        setFailure({ message: heard.message, tone: "err" });
      } else {
        setNotice(heard.message);
      }
      return;
    }
    previous.current = value;
    setFailure(null);
    listeningRef.current = true;
    setListening(true);
    setNotice(null);
    talk.press();
  }, [
    busy,
    run,
    setNotice,
    setValue,
    talk,
    value,
    listeningRef,
    previous,
    setListening,
    setFailure,
  ]);

  useEffect(
    () => registerCommandBarMic(() => void onMicToggle()),
    [onMicToggle],
  );

  const cancelListening = useCallback(() => {
    talk?.cancel();
    listeningRef.current = false;
    setValue(previous.current);
    setListening(false);
    setNotice("Listening cancelled.");
  }, [setNotice, setValue, talk, listeningRef, previous, setListening]);
  useEscapeToCancel(listening, cancelListening);

  return {
    speechOk,
    listening,
    talk,
    failure,
    onMicToggle,
    cancelListening,
  };
}

/** Local mic mark — kept out of Icons.tsx so that ledger does not rise. */
export function MicIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3.5a3.2 3.2 0 0 0-3.2 3.2v5.6a3.2 3.2 0 0 0 6.4 0V6.7A3.2 3.2 0 0 0 12 3.5Z" />
      <path d="M7.2 12.2a4.8 4.8 0 0 0 9.6 0" />
      <path d="M12 17v3.5" />
    </svg>
  );
}

export function MicButton({
  buttonRef,
  listening,
  disabled,
  onToggle,
}: {
  buttonRef?: import("react").Ref<HTMLButtonElement>;
  listening: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`command-bar__mic${listening ? " is-hot" : ""}`}
      aria-label={listening ? "Stop listening" : "Start listening"}
      aria-pressed={listening}
      title={
        listening
          ? "Stop listening and run command"
          : "Start listening. Your browser may process audio online. Never dictate secrets."
      }
      disabled={disabled}
      onClick={onToggle}
    >
      <MicIcon />
    </button>
  );
}
