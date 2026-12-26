import { pinPolicyProblems } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { type FormEvent, useState } from "react";
import { CeremonyShell } from "../../../components/CeremonyShell.js";
import { FieldShell } from "../../../components/FieldShell.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { type KeyView, keyIcon } from "./key-kinds.js";
import type { Run } from "./run.js";

/**
 * ADR 0180: a PIN never seals the vault header, so enrolling one is refused
 * even where a caller still reaches this card. The panel shows the message
 * as a tray notice.
 */
export class PinSealRefused extends Error {
  constructor() {
    super("A PIN cannot seal a vault. Use a passkey.");
    this.name = "PinSealRefused";
  }
}

/** The key a person makes up and types: how it is said, checked and kept. */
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
} as const;

export type TypedKind = keyof typeof TYPED;

function useTypedForm(kind: TypedKind) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const problem = first.length > 0 ? TYPED[kind].problems(first) : null;
  const strongEnough = first.length > 0 && problem === null;
  const matches = second.length > 0 && first === second;
  async function save() {
    // ADR 0180: a typed PIN never wraps the vault header. Refuse before any
    // store call so no path through this card can seal with one.
    throw new PinSealRefused();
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
 * The one card a typed key is set or changed in: a PIN. Changing it asks for
 * no old value: the vault is already open, and a person who came in by their
 * recovery key does not know it.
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
      </CeremonyShell>
    </form>
  );
}
