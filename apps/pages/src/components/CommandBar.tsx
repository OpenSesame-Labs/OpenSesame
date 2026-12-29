import {
  activatedGeneration,
  subscribeActivated,
} from "@opensesame/app-core/lib/capabilities/change.js";
import { leaseIsCurrent } from "@opensesame/app-core/lib/capabilities/lease.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { executeCommand } from "@opensesame/app-core/lib/command-bar/execute.js";
import {
  orSearch,
  readCommand,
} from "@opensesame/app-core/lib/command-bar/parse.js";
import type { SlashSuggestion } from "@opensesame/app-core/lib/command-bar/slash.js";
import type { AppCommand } from "@opensesame/app-core/lib/command-bar/types.js";
import { reportGuideActivation } from "@opensesame/app-core/tutorial/registry/targets.js";
import { listedItems } from "@opensesame/vault-core";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useHref, useNavigate } from "react-router";
import { useComposition } from "../bindings/capabilities.js";
import { useContributions } from "../bindings/contributions.js";
import { runScreenCommand } from "../lib/command-bar/screen-command.js";
import { useFieldSearch } from "../lib/command-bar/use-field-search.js";
import { useCopySecret, useVault } from "../lib/vault/hooks.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { useSupportIfMounted } from "../tutorial/support-access.js";
import {
  CommandSuggestions,
  useCommandSuggestions,
} from "./CommandSuggestions.js";
import {
  CommandBarForm,
  CommandBarNotice,
  CommandGuide,
  useCommandNotice,
} from "./command-bar-form.js";
import { useCoarsePointer } from "./use-coarse-pointer.js";
import "./command-bar.css";

function useCommandNames(items: ReturnType<typeof useVault>["items"]) {
  return useMemo(
    () =>
      listedItems(items)
        .filter((item) => item.deletedAt === null)
        .map((item) => item.name),
    [items],
  );
}

function useCommandActions() {
  const navigate = useNavigate();
  const [assist] = useContributions("command-assist");
  const copy = useCopySecret();
  const { items, status } = useVault();
  const names = useCommandNames(items);
  const { notice, setNotice, tip, report } = useCommandNotice();
  function noMatch(text: string, reason: string) {
    report(reason, !assist && !text.startsWith("/") ? "assist" : undefined);
  }
  async function execute(command: AppCommand, current: () => boolean) {
    let topic: "assist" | "autofill" | undefined =
      !assist && command.action === "help" ? "assist" : undefined;
    const outcome = await executeCommand(command, {
      onPasswordCopied: () => {
        topic = "autofill";
      },
      navigate: (path) => {
        if (current()) navigate(path);
      },
      copy: (value) =>
        current() ? copy(value) : Promise.resolve("unavailable"),
      items: () => (current() ? items : []),
      vaultLocked: () => !current() || status !== "unlocked",
    });
    return { outcome, topic };
  }
  return {
    navigate,
    assist,
    names,
    notice,
    setNotice,
    tip,
    report,
    noMatch,
    execute,
  };
}

function useCommandRunner() {
  const actions = useCommandActions();
  const { navigate, assist, names, notice, setNotice, tip } = actions;
  const base = useHref("/");
  const activation = useCommandActivation();
  const [value, setValue] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { canAsk, support } = useSupportRoad(assist != null);

  function commandCompleted() {
    setValue("");
    reportGuideActivation("shell.command-bar");
  }
  async function run(utterance: string) {
    const text = utterance.trim();
    if (!text || busy) return;
    const current = activation.capture();
    if (current === null || !current()) return;
    const local = runScreenCommand(text, {
      base,
      navigate,
      support,
      guide: () => setGuideOpen(true),
    });
    if (local) {
      if (local.ok) commandCompleted();
      setNotice(local.message);
      return;
    }
    setBusy(true);
    setNotice("Working…");
    try {
      const interpreted = orSearch(
        assist
          ? await assist.interpret(text, { itemNames: names })
          : readCommand(text),
        text,
        names,
      );
      if (!current()) return;
      if (interpreted.source === "none") {
        if (canAsk && support !== null) {
          support.open("ask");
          void support.ask(text);
          setNotice(null);
          setValue("");
          return;
        }
        actions.noMatch(text, interpreted.reason);
        return;
      }
      const { outcome, topic } = await actions.execute(
        interpreted.command,
        current,
      );
      if (!current()) return;
      actions.report(outcome.message, topic);
      if (outcome.ok) commandCompleted();
    } finally {
      if (!current()) setNotice(null);
      setBusy(false);
    }
  }

  return {
    value,
    setValue,
    notice,
    setNotice,
    busy: busy || !activation.ready,
    run,
    names,
    input,
    guideOpen,
    setGuideOpen,
    Voice: assist?.Voice,
    asks: assist != null,
    tip,
  };
}

export { commandPlaceholder } from "./command-bar-form.js";

/** An optional model adds interpretation and speech to local commands. */
function useCommandBar() {
  const runner = useCommandRunner();
  const { value, setValue, setNotice, busy, run, names } = runner;

  const [recording, setRecording] = useState(false);
  const listening = Boolean(runner.Voice) && recording;
  const typed = listening ? "" : value;
  const suggestions = useCommandSuggestions(typed, names);
  const { guideOpen, setGuideOpen } = runner;
  const onListening = useCallback(
    (active: boolean) => {
      if (active) setGuideOpen(false);
      setRecording(active);
    },
    [setGuideOpen],
  );
  const closeGuide = () => {
    setGuideOpen(false);
    runner.input.current?.focus();
  };
  const toggleGuide = () => {
    if (guideOpen) return closeGuide();
    setNotice(null);
    setGuideOpen(true);
  };
  const search = useFieldSearch({
    value: typed,
    setValue,
    // No stale notice from the last command, and the suggestions open again.
    onFill: () => {
      setNotice(null);
      suggestions.setDismissed(false);
    },
  });

  const choose = (suggestion: SlashSuggestion) => {
    if (busy) return;
    setValue(suggestion.insert);
    if (!suggestion.run) {
      suggestions.setDismissed(false);
      return;
    }
    suggestions.setDismissed(true);
    void run(suggestion.insert);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    suggestions.setDismissed(true);
    if (search.live !== null) {
      search.commit();
      if (!search.empty) reportGuideActivation("shell.command-bar");
      return;
    }
    void run(value);
  };

  const barRef = useGuideTarget<HTMLElement>("shell.command-bar", {
    activation: "manual",
    ready: Boolean(search.live?.trim()),
  });
  return {
    barRef,
    runner,
    listening,
    closeGuide,
    toggleGuide,
    search,
    suggestions,
    choose,
    onSubmit,
    onListening,
  };
}

export function CommandBar() {
  const {
    barRef,
    runner,
    listening,
    closeGuide,
    toggleGuide,
    search,
    suggestions,
    choose,
    onSubmit,
    onListening,
  } = useCommandBar();
  const { value, setValue, notice, setNotice, busy, run } = runner;
  const { guideOpen, setGuideOpen } = runner;
  const touch = useCoarsePointer();
  return (
    <search
      className="command-bar"
      data-owns-escape={notice !== null ? "" : undefined}
      ref={barRef}
      onFocus={(event) => {
        if (event.target === runner.input.current) setGuideOpen(false);
      }}
      onBlur={(event) => {
        if (guideOpen && !event.currentTarget.contains(event.relatedTarget))
          setGuideOpen(false);
      }}
      onKeyDownCapture={(event) => {
        if (
          (!guideOpen && (notice === null || listening)) ||
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          event.defaultPrevented
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (guideOpen) return closeGuide();
        setNotice(null);
        runner.input.current?.focus();
      }}
    >
      <CommandBarForm
        inputRef={runner.input}
        value={value}
        setValue={setValue}
        notice={notice}
        setNotice={setNotice}
        busy={busy}
        run={run}
        asks={runner.asks}
        touch={touch}
        search={search}
        suggestions={suggestions}
        choose={choose}
        onSubmit={onSubmit}
        Voice={runner.Voice}
        listening={listening}
        onListening={onListening}
        guideOpen={guideOpen}
        toggleGuide={toggleGuide}
      />
      {guideOpen && !listening ? (
        <CommandGuide
          voice={Boolean(runner.Voice)}
          close={closeGuide}
          fill={(example) => {
            setValue(example);
            suggestions.setDismissed(true);
            closeGuide();
          }}
        />
      ) : null}
      {suggestions.open && !guideOpen ? (
        <CommandSuggestions
          suggestions={suggestions.suggestions}
          active={suggestions.active}
          onHover={suggestions.setActive}
          onChoose={choose}
        />
      ) : null}
      {listening ? (
        <output className="command-bar__status command-bar__recording">
          Listening… Press the mic to run. Never dictate secrets.
        </output>
      ) : (
        <CommandBarNotice
          tip={runner.tip}
          notice={notice}
          setNotice={setNotice}
          open={suggestions.open}
        />
      )}
    </search>
  );
}

/** Support discovers the model when it first opens. An unknown state
 * allows asking, but a known absence should keep the no-match result. */
function useSupportRoad(hasAssist: boolean) {
  const supportAccess = useSupportIfMounted();
  const availability = supportAccess?.view.availability ?? null;
  const canAsk =
    hasAssist &&
    supportAccess !== null &&
    (availability === null || availability.kind === "ready") &&
    !supportAccess.view.thinking;
  return { canAsk, support: supportAccess?.support ?? null };
}

/** A command belongs to the completed activation pass in which it began. */
function useCommandActivation() {
  const snapshot = useComposition();
  const activated = useSyncExternalStore(
    subscribeActivated,
    activatedGeneration,
    activatedGeneration,
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const ready = snapshot.plan === null || snapshot.generation === activated;
  const capture = () => {
    const original = compositionStore.getSnapshot();
    if (original.plan !== null && activatedGeneration() !== original.generation)
      return null;
    const lease =
      original.plan === null ? null : compositionStore.currentLease();
    return () =>
      mounted.current &&
      compositionStore.getSnapshot().generation === original.generation &&
      (lease === null ||
        leaseIsCurrent(lease, compositionStore.getSnapshot().generation));
  };
  return { ready, capture };
}
