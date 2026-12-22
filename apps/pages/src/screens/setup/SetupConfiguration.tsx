/**
 * The screen in front of the tabbed ceremony: Default, Minimal, Full,
 * Custom. Choice objects, the same road as the front door.
 *
 * Default comes first, says it is the recommended one and is where the
 * keyboard lands (ADR 0221): first-run testers took the first road they
 * saw, and while that was Minimal they sealed a vault with no password
 * type in it. Each road says what the vault will hold in plain words, and
 * one line above them says the choice is not final. It is a statement, not
 * a question title.
 *
 * The choices are one keyboard group: Tab reaches them in document
 * order (the door's roads are the same), and the arrow keys walk
 * the row — Left/Right by one, Home/End to the edges — so the
 * whole row is reachable without Tab-ing through every road.
 */

import { RoadButton } from "../../components/GateTools.js";
import {
  IconCheck,
  IconDownload,
  IconLayers,
  IconSettings,
} from "../../components/Icons.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import "../door.css";

export type ConfigurationChoice = "minimal" | "default" | "full" | "custom";

const CHOICES: ReadonlyArray<{
  id: ConfigurationChoice;
  name: string;
  kind: string;
  Icon: typeof IconCheck;
  /** The one a person with no reason to choose otherwise should take. */
  recommended?: true;
  /** Marked for people who already know which types they want off. */
  advanced?: true;
}> = [
  {
    id: "default",
    name: "Default",
    kind: "Recommended. Passwords, passkeys, cards and notes, plus sign-in, connections and access.",
    Icon: IconCheck,
    recommended: true,
  },
  {
    id: "minimal",
    name: "Minimal",
    kind: "Advanced. Plain secrets and files only. No password, card or note types until you turn them on.",
    Icon: IconDownload,
    advanced: true,
  },
  {
    id: "full",
    name: "Full",
    kind: "Turn on all available features.",
    Icon: IconLayers,
  },
  {
    id: "custom",
    name: "Custom",
    kind: "Choose which features to turn on.",
    Icon: IconSettings,
  },
];

function roadClass(choice: (typeof CHOICES)[number]): string {
  if (choice.recommended) return "road road--lead";
  if (choice.advanced) return "road road--advanced";
  return "road";
}

export function SetupConfiguration({
  busy,
  pending,
  onChoose,
}: {
  busy: boolean;
  pending: ConfigurationChoice | null;
  onChoose: (id: ConfigurationChoice) => void;
}) {
  const defaultRef = useGuideTarget<HTMLButtonElement>("setup.default");
  const minimalRef = useGuideTarget<HTMLButtonElement>("setup.minimal");
  const fullRef = useGuideTarget<HTMLButtonElement>("setup.full");
  const customRef = useGuideTarget<HTMLButtonElement>("setup.custom");
  const roadRefs = {
    default: defaultRef,
    minimal: minimalRef,
    full: fullRef,
    custom: customRef,
  };
  return (
    <>
      <h1 className="setup__title">Set up your vault</h1>
      <p className="door__lede capset__lede">
        Choose what this vault holds. Any choice can be changed later in
        Settings, under Features.
      </p>
      <fieldset className="capset__roads" aria-label="Setup configuration">
        {CHOICES.map((choice) => (
          <RoadButton
            key={choice.id}
            ref={roadRefs[choice.id]}
            className={roadClass(choice)}
            descriptionId={`setup-config-${choice.id}`}
            aria-busy={pending === choice.id}
            disabled={busy}
            onClick={() => onChoose(choice.id)}
            name={choice.name}
            icon={<choice.Icon size={20} />}
            description={choice.kind}
          />
        ))}
      </fieldset>
      <div
        className="first-visit-host"
        data-first-visit-offer
        data-first-visit-return="setup.default"
      />
    </>
  );
}
