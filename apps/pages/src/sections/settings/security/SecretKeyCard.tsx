import {
  MIN_MASTER_PASSWORD_LENGTH,
  masterPasswordProblem,
} from "@opensesame/app-core/lib/vault/prefs.js";
import { pinPolicyProblems } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { type FormEvent, useState } from "react";
import { CeremonyShell } from "../../../components/CeremonyShell.js";
import { FieldShell } from "../../../components/FieldShell.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useVaultStore } from "../../../lib/vault/hooks.js";
import { type KeyView, keyIcon } from "./key-kinds.js";
import type { Run } from "./run.js";

/** The two keys a person makes up and types: how each is said, checked and kept. */
const TYPED = {
  pin: {
    name: "PIN · this device",
    noun: "PIN",
    again: { add: "Confirm PIN", change: "Confirm new PIN" },
    problems: (value: string) => pinPolicyProblems(value)[0] ?? null,
    done: {
      add: "PIN unlock enrolled. You can unlock with this PIN next time.",
      change:
        "PIN changed. The vault key is unchanged, so no item was re-encrypted.",
    },
  },
  password: {
    name: "Password · this vault",
    noun: "password",
    again: { add: "Type it again", change: "Type it again" },
    problems: masterPasswordProblem,
    done: {
      add: "Password added. You can unlock with it next time.",
      change: "Password changed. Use the new one next time you unlock.",
    },
  },
} as const;

export type TypedKind = keyof typeof TYPED;

function useTypedForm(kind: TypedKind) {
  const store = useVaultStore();
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const problem = first.length > 0 ? TYPED[kind].problems(first) : null;
  const strongEnough = first.length > 0 && problem === null;
  const matches = second.length > 0 && first === second;
  async function save() {
    await (kind === "pin"
      ? store.enrollPin(first)
      : store.enrollPassword(first));
    setFirst("");
    setSecond("");
  }
  return {
    first,
    setFirst,
    second,
    setSecond,
    problem,
    mismatch: second.length > 0 && first !== second,
    ready: strongEnough && matches,
    save,
  };
}

const capital = (text: string) => text[0]?.toUpperCase() + text.slice(1);

function facts(authenticator: boolean) {
  return [
    {
      key: authenticator ? "Why" : "Guards",
      value: authenticator
        ? "a code guards a key, and this vault has none yet"
        : "everything in this vault",
    },
    {
      key: "Asked",
      value: authenticator
        ? "at unlock, as step 1; the code follows it"
        : "at unlock, as step 1",
    },
  ];
}

/**
 * The one card a typed key is set or changed in: a PIN, or the vault's password
 * (ADR 0231). Changing one asks for no old value: the vault is already open,
 * and a person who came in by their recovery key does not know it.
 */
export function SecretKeyCard({
  kind,
  view,
  busy,
  run,
  onDone,
  reason,
}: {
  kind: TypedKind;
  view: KeyView;
  busy: boolean;
  run: Run;
  onDone: () => void;
  reason?: "authenticator";
}) {
  const form = useTypedForm(kind);
  const words = TYPED[kind];
  const change = view === "change";
  const verb = `${change ? "Change" : "Set"} ${words.noun}`;
  const label = change ? `New ${words.noun}` : words.noun;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.ready) return;
    void run(
      async () => {
        await form.save();
        onDone();
      },
      words.done[change ? "change" : "add"],
    );
  }

  return (
    <form onSubmit={submit} aria-label={`${verb} form`}>
      <CeremonyShell
        ok
        top={change ? "Enrolled" : undefined}
        name={words.name}
        facts={facts(reason === "authenticator")}
        primary={{
          label: verb,
          submit: true,
          disabled: !form.ready,
          busy,
          onClick: () => {},
        }}
      >
        <FieldShell
          label={capital(label)}
          type="password"
          value={form.first}
          onValueChange={form.setFirst}
          autoComplete="new-password"
          lead={keyIcon(kind)}
          mono
          disabled={busy}
          status={
            form.problem ? <StatusMark tone="err" label={form.problem} /> : null
          }
        />
        <FieldShell
          label={words.again[change ? "change" : "add"]}
          type="password"
          value={form.second}
          onValueChange={form.setSecond}
          autoComplete="new-password"
          lead={keyIcon(kind)}
          mono
          disabled={busy}
          status={
            form.mismatch ? (
              <StatusMark tone="err" label="Does not match" />
            ) : form.ready ? (
              <StatusMark tone="ok" label="Matches" />
            ) : null
          }
        />
        {kind === "password" ? (
          <p className="hint" aria-live="polite">
            {form.problem ??
              `${MIN_MASTER_PASSWORD_LENGTH} characters or more. Three or four words together work well.`}
          </p>
        ) : null}
      </CeremonyShell>
    </form>
  );
}
