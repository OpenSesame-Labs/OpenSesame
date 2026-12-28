import { replicateOperationInput } from "@opensesame/app-core/lib/ai-connections/replicate-inference.js";
import {
  type AiConnectionDraft,
  isAiImageFamily,
  isAiRemoteJobFamily,
  isAiSpeechFamily,
} from "@opensesame/app-core/lib/ai-connections/types.js";
import { useId } from "react";
import { FieldShell } from "../../../components/FieldShell.js";
import { BedrockConnectionHelp } from "./BedrockConnectionFields.js";
import { VertexConnectionHelp } from "./VertexConnectionFields.js";

type Fields = {
  draft: AiConnectionDraft;
  busy: boolean;
  onChange: <Key extends keyof AiConnectionDraft>(
    field: Key,
    value: AiConnectionDraft[Key],
  ) => void;
};
export function replicateVerificationInput(
  draft: AiConnectionDraft,
  content: string,
) {
  return replicateOperationInput({
    model: draft.model,
    messages: [{ role: "user", content }],
  });
}
export function predictionInputReady(
  draft: AiConnectionDraft,
  content: string,
) {
  try {
    replicateVerificationInput(draft, content);
    return true;
  } catch {
    return false;
  }
}
export function PredictionInput({
  label,
  value,
  busy,
  onChange,
}: {
  label: string;
  value: string;
  busy: boolean;
  onChange?: (value: string) => void;
}) {
  return (
    <FieldShell
      label={label}
      value={value}
      disabled={busy}
      mono
      autoComplete="off"
      onValueChange={onChange}
    />
  );
}
function ConnectionDetails() {
  return (
    <details className="conn-client-alt">
      <summary>Connection setup</summary>
      <p>
        Your vault stores the API key. Use Tailscale or allow this site and its
        request headers in the service’s browser settings.
      </p>
    </details>
  );
}

function SpeechConnectionSetup({ family }: Pick<AiConnectionDraft, "family">) {
  return (
    <>
      <p>
        Testing and saving send your audio to the selected service for
        transcription. Charges may apply. OpenSesame clears the sample when you
        save or lock the vault.
      </p>
      {isAiRemoteJobFamily(family) ? (
        <p>
          We request transcript deletion before accepting results or when you
          cancel. Leaving or locking may prevent deletion. Processing and
          charges can continue even after deletion.
        </p>
      ) : null}
      <ConnectionDetails />
    </>
  );
}

export function AiConnectionSetup({ draft, busy, onChange }: Fields) {
  const tokenParameterId = useId();
  if (isAiImageFamily(draft.family))
    return (
      <>
        <p>
          Testing and saving send this prompt to generate an image. Charges may
          apply even if you cancel. OpenSesame saves neither the prompt nor the
          image.
        </p>
        <ConnectionDetails />
      </>
    );
  if (isAiSpeechFamily(draft.family))
    return <SpeechConnectionSetup family={draft.family} />;
  if (draft.family === "replicate_predictions")
    return (
      <>
        <p>
          Testing and saving run a prediction and may cost money. OpenSesame
          saves your token in this vault and discards the test input.
        </p>
        <details className="conn-client-alt">
          <summary>Model setup</summary>
          <p>
            Enter the model owner/name or version ID and the JSON input for that
            model. Results show links as plain text.
          </p>
        </details>
      </>
    );
  const notice = (
    <p>
      Testing and saving send a short prompt to the selected service. It can
      return up to 16 tokens. Charges may apply.
    </p>
  );
  if (draft.family === "bedrock_converse")
    return (
      <>
        {notice}
        <BedrockConnectionHelp />
      </>
    );
  if (draft.vertex)
    return (
      <>
        {notice}
        <VertexConnectionHelp draft={draft} />
      </>
    );
  return (
    <>
      {notice}
      <details className="conn-client-alt">
        <summary>Connection setup</summary>
        {draft.family === "openai_chat" ? (
          <div className="field">
            <label htmlFor={tokenParameterId}>Output token parameter</label>
            <select
              id={tokenParameterId}
              value={draft.tokenParameter}
              disabled={busy}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "max_tokens" || value === "max_completion_tokens")
                  onChange("tokenParameter", value);
              }}
            >
              <option value="max_completion_tokens">
                max_completion_tokens
              </option>
              <option value="max_tokens">max_tokens</option>
            </select>
          </div>
        ) : null}
        <p>
          {draft.azure
            ? "Include custom paths. We add /openai/v1 or the dated deployment path."
            : "Include the API prefix in the base URL."}{" "}
          Use Tailscale or allow this site and its request headers in the
          service’s browser settings.
        </p>
        {draft.azure?.credential === "entra-token" ? (
          <p>
            Supply an Entra access token. This form does not sign in or refresh
            it.
          </p>
        ) : null}
        <p>
          Your vault stores the key and sends it only to the selected address.
          Enter it again if you change the address or sign-in method.
        </p>
      </details>
    </>
  );
}
