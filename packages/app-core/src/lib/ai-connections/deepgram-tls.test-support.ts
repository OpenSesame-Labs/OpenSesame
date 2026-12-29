/** Independently owned raw-audio TLS service; no production builder or parser defines the oracle. */
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type SpeechExchange,
  type SpeechState,
  serveSpeech,
  speechExchange,
} from "./speech-tls.test-support.js";
export const DEEPGRAM_TOKEN = "owned-deepgram-primary-token";
export const DEEPGRAM_TEXT = "search the recorded command";

export type DeepgramExchange = SpeechExchange & {
  authorization: string;
  mime: string;
  accept: string;
};
function validateRequest(
  row: DeepgramExchange,
  prefix: string,
  expectedModel: string,
) {
  const expected = `${prefix}/listen?model=${encodeURIComponent(expectedModel)}&smart_format=true&language=en&multichannel=false`;
  if (row.method !== "POST" || row.path !== expected)
    throw new Error("Unowned operation target or query");
  if (row.accept !== "application/json")
    throw new Error("Expected JSON acceptance");
  if (row.body.length < 4 || row.body.length >= 1024 * 1024)
    throw new Error("Owned audio bound");
  const wav =
    row.mime === "audio/wav" &&
    row.body.length >= 44 &&
    row.body.subarray(0, 4).toString() === "RIFF" &&
    row.body.subarray(8, 12).toString() === "WAVE";
  const webm =
    row.mime === "audio/webm" &&
    row.body.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (!wav && !webm) throw new Error("Expected raw owned WAV/WebM");
}
function transcript(mode: string) {
  if (mode === "empty") return "";
  if (mode === "whitespace") return "   \n ";
  if (mode === "oversized-text") return "a".repeat(32769);
  if (mode === "multibyte-text") return "é".repeat(20000);
  if (mode === "echo") return DEEPGRAM_TOKEN;
  return DEEPGRAM_TEXT;
}
function result(mode: string) {
  const channel = {
    alternatives: [
      { transcript: transcript(mode), confidence: 0.99, words: [] },
    ],
  };
  const payload = {
    metadata: {
      request_id: "owned-deepgram-request",
      duration: 0.2,
      channels: 1,
    },
    results: { channels: [channel] },
    untrusted_url: "https://untrusted.example/transcript",
  };
  if (mode === "provider-error")
    return { ...payload, err_code: "BAD", err_msg: "must not consume" };
  if (mode === "category-error")
    return {
      ...payload,
      category: "INVALID_JSON",
      message: "must not consume",
    };
  if (mode === "accepted") return { request_id: "accepted-is-not-transcribed" };
  if (mode === "missing-results") return { metadata: payload.metadata };
  if (mode === "missing-transcript")
    return { results: { channels: [{ alternatives: [{}] }] } };
  if (mode === "extra-channel") payload.results.channels.push(channel);
  if (mode === "empty-alternatives") channel.alternatives = [];
  if (mode === "first-alternative")
    channel.alternatives.push({
      transcript: "ignore this alternative",
      confidence: 0.1,
      words: [],
    });
  return payload;
}
function deepgramService(
  prefix: string,
  expectedModel: string,
  records: DeepgramExchange[],
  state: SpeechState,
  resolveHeld: () => void,
) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    try {
      const row = await speechExchange(request, response, {
        authorization: String(request.headers.authorization ?? ""),
        mime: String(request.headers["content-type"] ?? ""),
        accept: String(request.headers.accept ?? ""),
      });
      records.push(row);
      response.setHeader(
        "content-type",
        state.mode === "wrong-mime" ? "text/html" : "application/json",
      );
      if (
        row.authorization !== `Token ${DEEPGRAM_TOKEN}` ||
        state.mode === "unauthorized"
      ) {
        response.writeHead(401).end(
          JSON.stringify({
            err_code: "INVALID_AUTH",
            err_msg: DEEPGRAM_TOKEN,
          }),
        );
        return;
      }
      if (["forbidden", "payment", "limited"].includes(state.mode)) {
        response
          .writeHead(
            state.mode === "forbidden"
              ? 403
              : state.mode === "payment"
                ? 402
                : 429,
          )
          .end("{}");
        return;
      }
      validateRequest(row, prefix, expectedModel);
      row.authenticated = true;
      if (state.mode === "held") {
        state.heldResponse = response;
        response.flushHeaders();
        response.write('{"results":');
        resolveHeld();
        return;
      }
      if (state.mode === "oversized-body")
        response.end(" ".repeat(512 * 1024 + 1));
      else if (state.mode === "malformed") response.end('{"results":');
      else {
        if (state.mode === "accepted") response.statusCode = 202;
        response.end(JSON.stringify(result(state.mode)));
      }
    } catch {
      response.writeHead(400).end("{}");
    }
  };
}

export async function deepgramTlsFixture(
  baseUrl = "https://api.deepgram.com/v1",
  expectedModel = "nova-3",
) {
  return serveSpeech<DeepgramExchange>(
    baseUrl,
    "listen",
    (prefix, records, state, held) =>
      deepgramService(prefix, expectedModel, records, state, held),
    { channels: [{ alternatives: [{ transcript: DEEPGRAM_TEXT }] }] },
  );
}
