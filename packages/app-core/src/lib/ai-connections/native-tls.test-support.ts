import type { ServerResponse } from "node:http";
import { loopbackCertificate } from "../native-loopback-certificate.test-support.js";
import { tlsFetch } from "../native-s3-backup.test-support.js";
import { deferred } from "../secret-backends/runtime.test-support.js";
import { type CapturedAiRequest, listenTls } from "./protocol.test-support.js";

export async function aiNativeTlsFixture(
  answer: string,
  tokens: readonly string[],
) {
  const chatJson = JSON.stringify({
    choices: [{ message: { content: answer } }],
    usage: { prompt_tokens: 9, completion_tokens: 4 },
  });
  const responsesJson = JSON.stringify({
    status: "completed",
    output: [
      { type: "message", content: [{ type: "output_text", text: answer }] },
    ],
  });
  const tls = loopbackCertificate("ai-operation-tls-");
  const requests: CapturedAiRequest[] = [];
  let held: ServerResponse | undefined;
  let hold = false;
  const progress = deferred<void>();
  const server = await listenTls(tls, (request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      requests.push({
        path: request.url ?? "",
        method: request.method ?? "",
        headers: request.headers,
        body,
      });
      if (
        !tokens.some(
          (token) => request.headers.authorization === `Bearer ${token}`,
        )
      ) {
        response.writeHead(401);
        response.end();
        return;
      }
      const parsed = JSON.parse(body);
      response.setHeader(
        "content-type",
        parsed.stream ? "text/event-stream" : "application/json",
      );
      if (parsed.stream) {
        response.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`,
        );
        if (hold) {
          held = response;
          progress.resolve();
        } else response.end("data: [DONE]\n\n");
      } else
        response.end(
          request.url?.endsWith("/responses") ? responsesJson : chatJson,
        );
    });
  });
  return {
    requests,
    secureFetch: tlsFetch(server.cert),
    port: server.port,
    progress,
    hold() {
      hold = true;
    },
    finish() {
      held?.end("data: [DONE]\n\n");
    },
    async close() {
      held?.destroy();
      await server.close();
    },
  };
}
