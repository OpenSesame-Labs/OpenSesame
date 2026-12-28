import { createServer } from "node:http";
import type { RunnerStepOutcome } from "@opensesame/api-client";
import { listen, resetSite } from "./reset-site";
import { rotationHost } from "./rotation-host";

interface StepOutcome {
  outcome: string;
  backed_up?: boolean;
  filled?: string;
  presence?: string;
  verified?: string;
}
function succeeded(o: StepOutcome) {
  return !(
    o.backed_up === false ||
    (o.outcome === "filled" && o.filled !== "Ok") ||
    (o.outcome === "presence" && o.presence !== "Present") ||
    (o.outcome === "verified" && o.verified !== "Works")
  );
}
/** The executor asks for another step until the last one, then reports the end. */
async function advanced(
  executor: Awaited<ReturnType<typeof rotationHost>>,
  outcome: RunnerStepOutcome,
  last: boolean,
) {
  const completed = await executor.answer(outcome).catch(() => false);
  return completed === (last ? true : undefined);
}
export async function resetFixture(
  id = 0,
  makeSite: typeof resetSite = resetSite,
) {
  const times: Record<string, number> = {};
  const mark = (event: string) => {
    times[event] = Date.now();
  };
  const site = await makeSite(id, mark);
  const { initial, origin } = site;
  // SAFETY: The local fixture factory is the only producer of this optional test profile.
  const standard =
    "standard" in site
      ? (site.standard as { login: string; change: string; account: string })
      : undefined;
  const handle = `candidate:${crypto.randomUUID()}`;
  const executor =
    standard && process.env.ROTATION_HOST === "rust"
      ? await rotationHost(standard.change, site.needConfirm, handle)
      : null;
  const requests = [
    { step: "navigate", url: `${origin}/change` },
    { step: "wait_for", selector: "[name=new]" },
    { step: "generate_candidate", handle },
    { step: "seal_candidate", handle },
    {
      step: "fill_credential",
      selector: "[name=current]",
      reference: "current_password",
    },
    { step: "fill_credential", selector: "[name=new]", reference: handle },
    { step: "fill_credential", selector: "[name=confirm]", reference: handle },
    { step: "assert_present", selector: "[name=new]", reference: handle },
    { step: "submit", selector: "#save" },
    { step: "verify_login", reference: handle },
    { step: "promote_candidate", handle },
  ];
  if (standard) {
    for (const request of requests) {
      if (request.url) request.url = standard.change;
      if (request.selector) request.selector = "@standard-form";
    }
  }
  const expected = [
    "done",
    "done",
    "done",
    "sealed",
    "filled",
    "filled",
    "filled",
    "presence",
    "done",
    "verified",
    "done",
  ];
  for (const i of [6, 4]) {
    if (i === 6 ? !site.needConfirm : !site.needCurrent) {
      expected.splice(i, 1);
      requests.splice(i, 1);
    }
  }
  let seq = 0;
  let failure = "";
  let blob: { id: string; ciphertext_b64: string } | undefined;
  const host = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = <T>(value: T) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(value));
    const run = {
      id: "fixture",
      origin,
      driver: "agent",
      control_state: "agent_driving",
      expires_at: new Date(Date.now() + 60000).toISOString(),
      next_seq: seq,
      closed_at:
        failure || seq === requests.length ? new Date().toISOString() : null,
    };
    switch (req.url) {
      case "/api/v1/agent/runs":
        mark("start");
        return send({ runs: [run] });
      case "/api/v1/agent/runs/fixture":
        return send(run);
      case "/api/v1/agent/runs/fixture/steps/claim":
        return send({
          run_id: run.id,
          seq,
          request: executor?.request() ?? requests[seq],
          secrets_returned: false,
          claim_expires_at: run.expires_at,
        });
      case "/api/v1/sync/push": {
        const item = JSON.parse(body).blobs[0];
        blob = {
          id: item.id,
          ciphertext_b64: Buffer.from(item.ciphertext).toString("base64"),
        };
        return send({ accepted: 1 });
      }
      case "/api/v1/sync/pull-page":
        return send({
          format: "opensesame-sync-page",
          version: 2,
          blobs: [{ ...blob, epoch: 1, ciphertext_epoch: 1 }],
          has_more: false,
          next_after: null,
        });
      case `/api/v1/agent/runs/fixture/steps/${seq}/outcome`: {
        const { outcome: o } = JSON.parse(body);
        const step = executor?.request()?.step ?? requests[seq]?.step;
        mark(`${seq}-${step}`);
        const landed = executor
          ? await advanced(executor, o, seq + 1 === requests.length)
          : o.outcome === expected[seq] && succeeded(o);
        if (!landed) failure = `failed ${step}`;
        else seq++;
        return send({ status: "settled" });
      }
      default:
        return send({ ok: true });
    }
  });
  const base = await listen(host);
  return {
    origin,
    standard,
    base,
    initial,
    total: requests.length,
    times,
    status: () => ({
      seq,
      executor: executor ? "rotation-web" : undefined,
      failure,
      ...site.metrics(),
    }),
    close() {
      executor?.close();
      site.close();
      host.close();
    },
  };
}
