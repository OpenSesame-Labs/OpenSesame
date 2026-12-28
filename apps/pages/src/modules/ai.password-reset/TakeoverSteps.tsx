import { useState } from "react";
import { IconCheck, IconRefresh, IconX } from "../../components/Icons.js";
import {
  type AgentRun,
  type ClaimedStep,
  type TakeoverClient,
  claimExpired,
  expectedOutcome,
} from "./takeover-client.js";

export type Act = (
  run: () => Promise<AgentRun> | Promise<void>,
) => Promise<void>;

function ClaimedStepCard(props: {
  step: ClaimedStep;
  busy: boolean;
  settle: (outcome: { outcome: string; error?: string }) => void;
  reacquire: () => void;
}) {
  const expected = expectedOutcome(props.step.request.step);
  const expired = claimExpired(props.step);
  return (
    <div>
      <p>
        Step {props.step.seq}: {props.step.request.step ?? "step"}
        {props.step.request.selector ? ` · ${props.step.request.selector}` : ""}
        {props.step.request.url ? ` · ${props.step.request.url}` : ""}
      </p>
      <div className="keyed-row">
        {expected === "done" ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="I did this"
            title="I did this"
            disabled={props.busy}
            onClick={() => props.settle({ outcome: "done" })}
          >
            <IconCheck size={18} />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn"
          aria-label="I can't do this"
          title="I can't do this"
          disabled={props.busy}
          onClick={() =>
            props.settle({ outcome: "failed", error: "challenge" })
          }
        >
          <IconX size={18} />
        </button>
        {expired ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="Reacquire step"
            title="Reacquire step"
            disabled={props.busy}
            onClick={() => props.reacquire()}
          >
            <IconRefresh size={18} />
          </button>
        ) : null}
      </div>
      {expired ? (
        <p>This claim has expired. Reacquire the step to finish it.</p>
      ) : null}
      {expected !== null && expected !== "done" ? (
        <p>
          This step expects a {expected} result from the page driver; this panel
          never invents one.
        </p>
      ) : null}
    </div>
  );
}

/** What the person does while they hold the page: answer the steps the run hands them. */
export function HumanDriving(props: {
  busy: boolean;
  act: Act;
  client: TakeoverClient;
  runId: string;
}) {
  const [step, setStep] = useState<ClaimedStep | null>(null);
  const { act, client, runId } = props;
  return (
    <>
      <p>
        The browser session is yours — the agent cannot drive while you hold it.
        Complete the challenge in the live session, then hand back. Anything you
        do is recorded as your segment of the ceremony; passwords are never
        shown or stored here.
      </p>
      {step === null ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Check for a step"
          title="Check for a step"
          disabled={props.busy}
          onClick={() =>
            void act(async () => setStep(await client.claimStep(runId)))
          }
        >
          <IconRefresh size={18} />
        </button>
      ) : (
        <ClaimedStepCard
          step={step}
          busy={props.busy}
          reacquire={() =>
            void act(async () => setStep(await client.claimStep(runId)))
          }
          settle={(outcome) =>
            void act(async () => {
              await client.settleStep(runId, step.seq, outcome);
              setStep(null);
            })
          }
        />
      )}
    </>
  );
}
