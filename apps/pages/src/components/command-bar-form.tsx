import type { CommandVoiceProps } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { SlashSuggestion } from "@opensesame/app-core/lib/command-bar/slash.js";
import {
  type Constructable,
  isFunction,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import type { ComponentType, FormEvent, RefObject } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router";
import { useComposition } from "../bindings/capabilities.js";
import { toggleCommandBarMic } from "../lib/command-bar/focus.js";
import type { useFieldSearch } from "../lib/command-bar/use-field-search.js";
import { landFocus } from "../lib/focus.js";
import { featureSetup } from "../lib/setup-suggestions.js";
import {
  COMMAND_LIST_ID,
  commandOptionId,
  type useCommandSuggestions,
} from "./CommandSuggestions.js";
import { IconArrowRight, IconTerminal, IconX } from "./Icons.js";
import { SetupTip } from "./SetupTip.js";

function RunKey({ off }: { off: boolean }) {
  return (
    <button
      type="submit"
      className="command-bar__go"
      aria-label="Run command"
      title="Run"
      disabled={off}
    >
      <IconArrowRight size={16} />
    </button>
  );
}

type FormProps = {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  setValue: (next: string) => void;
  notice: string | null;
  setNotice: (next: string | null) => void;
  busy: boolean;
  run: (utterance: string) => Promise<void>;
  asks: boolean;
  touch: boolean;
  search: ReturnType<typeof useFieldSearch>;
  suggestions: ReturnType<typeof useCommandSuggestions>;
  choose: (suggestion: SlashSuggestion) => void;
  onSubmit: (event: FormEvent) => void;
  Voice?: ComponentType<CommandVoiceProps>;
  guideOpen: boolean;
  toggleGuide: () => void;
  listening: boolean;
  onListening: (active: boolean) => void;
};
function fieldKey(
  event: React.KeyboardEvent<HTMLInputElement>,
  { listening, search, suggestions, choose }: FormProps,
) {
  if (event.nativeEvent.isComposing) return;
  if (listening) {
    if (event.key === "Enter") {
      event.preventDefault();
      toggleCommandBarMic();
    }
    return;
  }
  if (
    search.onEscape(event, suggestions.open) ||
    suggestions.onKeyDown(event, choose)
  ) {
    return;
  }
}
export function CommandBarForm(props: FormProps) {
  const {
    inputRef,
    value,
    setValue,
    notice,
    setNotice,
    busy,
    run,
    asks,
    touch,
    search,
    suggestions,

    onSubmit,
    Voice,
    listening,
    onListening,
    guideOpen,
    toggleGuide,
  } = props;
  return (
    <form
      className="command-bar__form"
      onSubmit={(event) => {
        if (!listening) return onSubmit(event);
        event.preventDefault();
        toggleCommandBarMic();
      }}
    >
      <label className="visually-hidden" htmlFor="command-bar-input">
        Command
      </label>
      <input
        ref={inputRef}
        id="command-bar-input"
        className="command-bar__input"
        type="text"
        role="combobox"
        enterKeyHint="go"
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded={suggestions.open}
        aria-controls={suggestions.open ? COMMAND_LIST_ID : undefined}
        aria-activedescendant={
          suggestions.open ? commandOptionId(suggestions.active) : undefined
        }
        placeholder={commandPlaceholder(asks, touch)}
        value={value}
        data-owns-escape={
          listening ||
          notice !== null ||
          suggestions.open ||
          search.live !== null
            ? ""
            : undefined
        }
        readOnly={listening}
        disabled={busy}
        onFocus={() => suggestions.setFocused(true)}
        onBlur={() => suggestions.setFocused(false)}
        onKeyDown={(event) => fieldKey(event, props)}
        onChange={(event) => {
          suggestions.setDismissed(false);
          setNotice(null);
          setValue(event.target.value);
        }}
      />
      {Voice ? (
        <Voice
          value={value}
          onListening={onListening}
          setValue={setValue}
          setNotice={setNotice}
          run={run}
          busy={busy}
        />
      ) : null}
      {!listening &&
        (value === "" && !busy ? (
          <button
            type="button"
            className="command-bar__go"
            title="Command guide and voice control"
            aria-label="Command guide"
            aria-expanded={guideOpen}
            aria-controls={guideOpen ? guideId : undefined}
            onClick={toggleGuide}
          >
            <IconTerminal size={18} />
          </button>
        ) : (
          <RunKey off={busy || value.trim() === "" || search.empty} />
        ))}
    </form>
  );
}

export const guideId = "command-guide";

function VoiceHint({ ready, close }: { ready: boolean; close: () => void }) {
  const { plan } = useComposition();
  // The on-device model, an optional feature, provides the voice input.
  if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES !== false && ready)
    return (
      <p>
        Press the mic, say a command, then press it again to run. Use Cancel or
        Esc to discard it. Your browser may process audio online. Never dictate
        secrets.
      </p>
    );
  // SAFETY: the browser may expose either name. Only test for a function.
  // The optional voice module owns construction and microphone permission.
  const browser: {
    SpeechRecognition?: Constructable;
    webkitSpeechRecognition?: Constructable;
  } = overlapCast(globalThis);
  const speech =
    isFunction(browser.SpeechRecognition) ||
    isFunction(browser.webkitSpeechRecognition);
  const setup = speech && plan && featureSetup(plan, "assist");
  if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false || !setup) {
    return (
      <p>
        In-app voice input is unavailable here. Use your device’s voice controls
        to select buttons by name or dictate into the command bar.
      </p>
    );
  }
  return (
    <>
      <p>
        Turn on <strong>On-device model</strong> to show the mic in supported
        browsers. Your browser may process audio online. Never dictate secrets.
      </p>
      <Link to={setup.to} state={{ fromSetup: true }} onClick={close}>
        Open voice settings
      </Link>
    </>
  );
}

/** A requested reference. Closing or trying an example never submits it. */
export function CommandGuide({
  voice,
  close,
  fill,
}: {
  voice: boolean;
  close: () => void;
  fill: (example: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      className="command-guide"
      data-key-capture=""
      id={guideId}
      aria-label="Command guide"
    >
      <div className="command-guide__heading">
        <IconTerminal size={18} />
        <h2>Command guide</h2>
        <button
          type="button"
          ref={closeRef}
          className="icon-btn"
          aria-label="Close command guide"
          onClick={close}
        >
          <IconX size={16} />
        </button>
      </div>
      <p>Pick an example, then press Enter or the arrow to run it.</p>
      <div className="command-guide__examples">
        {["New item", "Open favorites", "Focus Support", "Shortcuts"].map(
          (phrase) => (
            <button
              type="button"
              key={phrase}
              aria-label={`Try ${phrase}`}
              onClick={() => fill(phrase)}
            >
              {phrase}
            </button>
          ),
        )}
      </div>
      <h3>Voice control</h3>
      <VoiceHint ready={voice} close={close} />
    </section>
  );
}

/**
 * The field's hint. A phone's field is 178px wide at 320, so the desktop line
 * is cut mid-word there. The shorter hint keeps help visible and is short enough
 * to be read whole (`verify:mobile` measures it at every width).
 */
export function commandPlaceholder(asks: boolean, touch: boolean): string {
  if (touch) return asks ? "Ask · /help" : "Command · /help";
  return asks
    ? "Ask or type a command · /help for examples"
    : "Type a command or /help for keyboard and voice";
}

type Topic = "assist" | "autofill";

/** The command bar survives navigation. Keep a suggestion and its result
 * together, even when the clipboard write finishes after the user leaves. */
export function useCommandNotice() {
  const { key } = useLocation();
  // Voice recording owns a recognizer for the life of setNotice. Only
  // reporting a command result should depend on the current location.
  const [result, setNotice] = useState<
    string | { message: string; topic: Topic; key: string } | null
  >(null);
  const report = useCallback(
    (message: string, topic?: Topic) => {
      setNotice(topic ? { message, topic, key } : message);
    },
    [key],
  );
  const offer = isString(result) ? null : result;
  const stale = offer !== null && offer.key !== key;
  useEffect(() => {
    if (stale) setNotice(null);
  }, [stale]);
  return {
    notice: isString(result) ? result : stale ? null : (offer?.message ?? null),
    tip: stale ? null : (offer?.topic ?? null),
    setNotice,
    report,
  };
}

/** Success and failure notices clear on their own so the strip cannot cover the shell. */
const COMMAND_NOTICE_DISMISS_MS = 4000;

export function CommandBarNotice({
  notice,
  setNotice,
  open,
  tip,
}: {
  notice: string | null;
  setNotice: (next: string | null) => void;
  open: boolean;
  tip: Topic | null;
}) {
  const status = useRef<HTMLOutputElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (notice === null || open) {
      setHovered(false);
      setFocused(false);
      return;
    }
    if (hovered || focused) return;
    // A suggestion can mount after the status. Give it more reading time
    // only when it actually appeared.
    let timer = setTimeout(() => {
      if (status.current?.querySelector(".setup-tip")) {
        timer = setTimeout(() => setNotice(null), 8000);
      } else setNotice(null);
    }, COMMAND_NOTICE_DISMISS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, setNotice, hovered, focused, open]);

  if (notice === null || open) return null;

  return (
    <output
      className="command-bar__status"
      aria-live="polite"
      ref={status}
      onPointerEnter={(event) => setHovered(event.pointerType === "mouse")}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span className="command-bar__status-text">
        {notice}
        {tip ? (
          <SetupTip
            topic={tip}
            onOpen={() => setNotice(null)}
            onDismiss={() => setNotice(null)}
          />
        ) : null}
      </span>
      <button
        type="button"
        className="icon-btn command-bar__status-dismiss"
        aria-label="Dismiss command status"
        title="Dismiss"
        onClick={(event) => {
          setNotice(null);
          if (event.detail === 0)
            landFocus(document.getElementById("command-bar-input"));
        }}
      >
        <IconX size={14} />
      </button>
    </output>
  );
}
