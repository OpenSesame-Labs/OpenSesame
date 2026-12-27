/** Passive detection only. Session creation stays in the optional module. */
import {
  type BoundaryValue,
  isFunction,
  isString,
  overlapCast,
} from "@opensesame/os-domain";

export type LocalModelAvailabilityState =
  "unavailable" | "downloadable" | "downloading" | "available";

/**
 * The language a session is created for. Chrome warns on every request that
 * omits it ("No output language was specified") and says quality suffers;
 * the support surface is authored in English, so that is what is declared.
 */
export const LOCAL_MODEL_LANGUAGES: readonly string[] = ["en"];

export const textExpectation = {
  expectedInputs: [{ type: "text", languages: LOCAL_MODEL_LANGUAGES }],
  expectedOutputs: [{ type: "text", languages: LOCAL_MODEL_LANGUAGES }],
} as const;

export function normalizeAvailability(
  value: BoundaryValue,
): LocalModelAvailabilityState {
  if (!isString(value)) return "unavailable";
  switch (value) {
    // Chrome shipped `readily`/`after-download` before the spec renamed the
    // states; a browser mid-rename must not read as an absent model.
    case "available":
    case "readily":
      return "available";
    case "downloading":
      return "downloading";
    case "downloadable":
    case "after-download":
      return "downloadable";
    default:
      return "unavailable";
  }
}

type TextModel = {
  availability: (options: typeof textExpectation) => Promise<BoundaryValue>;
  create: () => void;
};

/** Browsers can expose the API on hardware that cannot run it. Query just
 * the text modality we actually use, with no input, session or download. */
export async function commandModelState(): Promise<LocalModelAvailabilityState> {
  try {
    // SAFETY: both methods on the optional browser interface are checked
    // before use and the platform return value is normalized.
    const platform: { LanguageModel?: TextModel } = overlapCast(globalThis);
    const model = platform.LanguageModel;
    if (!model || !isFunction(model.availability) || !isFunction(model.create))
      return "unavailable";
    return normalizeAvailability(await model.availability(textExpectation));
  } catch {
    return "unavailable";
  }
}

export async function commandModelAvailable(): Promise<boolean> {
  const state = await commandModelState();
  return state === "available" || state === "downloadable";
}
