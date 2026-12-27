/**
 * Two selects: voice slug and inference slug. Agent Harnesses owns provider
 * setup; this only picks which connected (or built-in) slug each role uses.
 */

import {
  type ModelProviderRecord,
  withInference,
  withVoice,
} from "@opensesame/app-core/lib/model-provider.js";
import {
  type ModelSlugOption,
  choiceFromSlug,
  choiceToSlug,
} from "@opensesame/app-core/lib/model-slugs.js";
import { type ReactElement, useId } from "react";
import "./ai-model-roles.css";

export type ModelRoleSelectsProps = {
  readonly forReset?: boolean;
  readonly record: ModelProviderRecord;
  readonly busy: boolean;
  readonly voiceOptions: readonly ModelSlugOption[];
  readonly inferenceOptions: readonly ModelSlugOption[];
  readonly onCommit: (next: ModelProviderRecord) => void;
};

export function ModelRoleSelects(props: ModelRoleSelectsProps): ReactElement {
  const voiceId = useId();
  const inferenceId = useId();
  const modelLabel = props.forReset
    ? "AI model for password changes"
    : "Inference";
  const voiceValue = props.voiceOptions.some(
    (option) => option.value === choiceToSlug(props.record.voice),
  )
    ? choiceToSlug(props.record.voice)
    : (props.voiceOptions[0]?.value ?? "");
  const inferenceValue = props.inferenceOptions.some(
    (option) => option.value === choiceToSlug(props.record.inference),
  )
    ? choiceToSlug(props.record.inference)
    : props.forReset
      ? "unavailable"
      : "";
  const automatic = props.inferenceOptions.some(
    (option) => option.choice.kind === "browser",
  );

  return (
    <div className="ai-roles">
      {props.forReset ? null : (
        <>
          <label className="label" htmlFor={voiceId}>
            Voice
          </label>
          <select
            id={voiceId}
            aria-label="Voice model"
            disabled={props.busy || props.voiceOptions.length === 0}
            value={voiceValue}
            onChange={(event) => {
              const choice = choiceFromSlug(
                event.target.value,
                props.voiceOptions,
              );
              if (choice) props.onCommit(withVoice(props.record, choice));
            }}
          >
            {props.voiceOptions.length === 0 ? (
              <option value="">Unavailable</option>
            ) : null}
            {props.voiceOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </>
      )}

      <label className="label" htmlFor={inferenceId}>
        {modelLabel}
      </label>
      <select
        id={inferenceId}
        aria-label={props.forReset ? modelLabel : "Inference model"}
        data-model-role="inference"
        disabled={props.busy}
        value={inferenceValue}
        onChange={(event) => {
          const choice = choiceFromSlug(
            event.target.value,
            props.inferenceOptions,
          );
          if (choice) props.onCommit(withInference(props.record, choice));
        }}
      >
        {inferenceValue === "unavailable" ? (
          <option value="unavailable" disabled>
            Saved model unavailable
          </option>
        ) : null}
        {props.inferenceOptions.map((option) => (
          <option key={option.value || "none"} value={option.value}>
            {automatic && option.value === ""
              ? "Use this browser automatically"
              : option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
