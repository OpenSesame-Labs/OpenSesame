import { once } from "node:events";
import { createServer } from "node:http";
import type { RunnerStepOutcome } from "@opensesame/api-client";
import { localAuth } from "./local-auth";
import { listen, resetSite } from "./reset-site";
import { rotationHost } from "./rotation-host";

function succeeded(o: RunnerStepOutcome) {
  if ("backed_up" in o && !o.backed_up) return false;
  if (o.outcome === "filled") return o.filled === "Ok";
  if (o.outcome === "presence") return o.presence === "Present";
  return o.outcome !== "verified" || o.verified === "Works";
}
function fixtureSteps(
  site: Pick<
    Awaited<ReturnType<typeof resetSite>>,
    "origin" | "needCurrent" | "needConfirm"
  >,
  handle: string,
  change?: string,
) {
  const { origin } = site;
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
  if (change !== undefined) {
    for (const request of requests) {
      if (request.url) request.url = change;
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
  return { requests, expected };
}

// The worker can finish before the browser test begins waiting.
function milestone() {
  const events = new EventTarget();
  let reached = false;
  return {
    signal() {
      reached = true;
      events.dispatchEvent(new Event("reached"));
    },
    async wait(timeout: number) {
      if (!reached)
        await once(events, "reached", { signal: AbortSignal.timeout(timeout) });
    },
  };
}
function testEvent(url: string | undefined) {
  if (!url?.startsWith("/test/")) return;
  const name = url.slice(6);
  if (["popup", "options", "privateDenied", "begin"].includes(name))
    return name;
}

export async function resetFixture(
  id = 0,
  makeSite: typeof resetSite = resetSite,
) {
  const redeemed = milestone();
  const finished = milestone();
  const denied = milestone();
  const times: Record<string, number> = {};
  const mark = (event: string) => {
    times[event] = Date.now();
    if (event === "redemptions") redeemed.signal();
    if (event === "privateDenied") denied.signal();
  };
  const site = id >= 200 ? await localAuth(id, mark) : await makeSite(id, mark);
  const { initial, origin } = site;
  // SAFETY: The local fixture factory is the only producer of this optional test profile.
  const standard =
    "standard" in site
      ? (site.standard as { login: string; change: string; account: string })
      : undefined;
  const handle = `candidate:${crypto.randomUUID()}`;
  const executor =
    standard && ("recover" in site || process.env.ROTATION_HOST === "rust")
      ? await rotationHost(standard.change, site.needConfirm, handle).catch(
          async (error) => {
            await site.close();
            throw error;
          },
        )
      : null;
  const { requests, expected } = fixtureSteps(site, handle, standard?.change);
  let seq = 0;
  let failure = "";
  let blob: { id: string; ciphertext_b64: string } | undefined;
  const next = () => executor?.request() ?? requests[seq];
  // The executor asks for another step until the last one, then reports the end.
  const settle = async (o: RunnerStepOutcome) => {
    const step = next()?.step;
    mark(`${seq}-${step}`);
    const last = seq + 1 === requests.length ? true : undefined;
    const landed = executor
      ? (await executor.answer(o).catch(() => false)) === last
      : o.outcome === expected[seq] && succeeded(o);
    if (landed) seq++;
    else failure = `failed ${step}`;
    if (failure || seq === requests.length) finished.signal();
  };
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
    if (req.url === "/settings/features/password-reset" && "recover" in site) {
      try {
        const location = await site.recover.confirm();
        return res
          .writeHead(200, {
            "content-type": "text/html",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
          })
          .end(
            `<script>location.replace(${JSON.stringify(location).replaceAll("<", "\\u003c")})</script>`,
          );
      } catch {
        return res.writeHead(409).end();
      }
    }
    if (req.url === "/test/confirmation") {
      await redeemed.wait(15000).catch(() => undefined);
      return send({ confirmed: !!times.redemptions });
    }
    const event = testEvent(req.url);
    if (event) {
      mark(event);
      return send({ ok: true });
    }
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
          request: next(),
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
        const { outcome } = JSON.parse(body);
        await settle(outcome);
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
    recover: "recover" in site ? site.recover : undefined,
    initial,
    total: requests.length,
    waitForRedemption: redeemed.wait,
    waitForFinish: finished.wait,
    waitForDenial: denied.wait,
    times,
    status: () => ({
      seq,
      executor: executor ? "rotation-web" : undefined,
      failure,
      ...site.metrics(),
    }),
    close() {
      executor?.close();
      host.close();
      return site.close();
    },
  };
}
