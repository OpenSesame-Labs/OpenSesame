import type { CommandVoiceProps } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { SlashSuggestion } from "@opensesame/app-core/lib/command-bar/slash.js";
import type { ComponentType, FormEvent, RefObject } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Link } from "react-router";
import { useCapability } from "../bindings/capabilities.js";
import { toggleCommandBarMic } from "../lib/command-bar/focus.js";
import type { useFieldSearch } from "../lib/command-bar/use-field-search.js";
import {
  COMMAND_LIST_ID,
  commandOptionId,
  type useCommandSuggestions,
} from "./CommandSuggestions.js";
import { IconArrowRight, IconTerminal, IconX } from "./Icons.js";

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
  { listening, notice, setNotice, search, suggestions, choose }: FormProps,
) {
  if (listening) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      toggleCommandBarMic();
    }
    return;
  }
  if (event.key === "Escape" && notice !== null) {
    event.preventDefault();
    setNotice(null);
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
  const feature = useCapability("support.local-ai");
  if (ready)
    return (
      <p>
        Press the mic, say a command, then press it again to run. Use Cancel or
        Esc to discard it. Your browser may process audio online. Never dictate
        secrets.
      </p>
    );
  if (!feature?.distributed || !feature.permitted || feature.approved) {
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
      <Link
        to="/settings/features#feature-ai"
        state={{ focusCapability: "support.local-ai" }}
        onClick={close}
      >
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

/** Success and failure notices clear on their own so the strip cannot cover the shell. */
const COMMAND_NOTICE_DISMISS_MS = 4000;

export function CommandBarNotice({
  notice,
  setNotice,
  open,
}: {
  notice: string | null;
  setNotice: (next: string | null) => void;
  open: boolean;
}) {
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, COMMAND_NOTICE_DISMISS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, setNotice]);

  useEffect(() => {
    if (notice === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setNotice(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notice, setNotice]);

  if (notice === null || open) return null;

  return (
    <output className="command-bar__status" aria-live="polite">
      <span className="command-bar__status-text">{notice}</span>
      <button
        type="button"
        className="icon-btn command-bar__status-dismiss"
        aria-label="Dismiss command status"
        title="Dismiss"
        onClick={() => {
          setNotice(null);
        }}
      >
        <IconX size={14} />
      </button>
    </output>
  );
}
