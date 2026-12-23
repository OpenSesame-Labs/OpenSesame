import {
  type JsonValue,
  isString,
  isTypeofObject,
  overlapCast,
} from "@opensesame/os-domain";
import { Hono } from "hono";
import { requirePrincipal } from "../middleware/auth.js";
import type { Variables } from "../middleware/context.js";
import { hostApiEndpoint } from "../services/host-endpoint.js";
import {
  authenticatedPrincipalId,
  ensurePersonalOrganization,
  serializeMembershipMutation,
} from "./organizations.js";

/**
 * Device authorization approval — Identity plane proxy to Host API.
 * Browsers must never hold OPENSESAME_OPERATOR_TOKEN; the control-plane injects it server-side.
 */
export const deviceRoutes = new Hono<{ Variables: Variables }>();

const DEVICE_WINDOW_MS = 60_000;
/**
 * The Host's failure fence is deployment-global (10 misses/minute), so a
 * per-principal limit equal to it would let one caller saturate the fence for
 * everyone. Stay below it at both the principal and organization layers.
 */
const DEVICE_PER_PRINCIPAL = 3;
const DEVICE_PER_ORGANIZATION = 6;
const DEVICE_MAX_KEYS = 2_048;
const deviceApprovals = new Map<string, number[]>();

function consumeDeviceBudget(key: string, limit: number, now: number): boolean {
  for (const [candidate, times] of deviceApprovals) {
    const live = times.filter((at) => now - at < DEVICE_WINDOW_MS);
    if (live.length === 0) deviceApprovals.delete(candidate);
    else if (live.length !== times.length) deviceApprovals.set(candidate, live);
  }
  const recent = deviceApprovals.get(key) ?? [];
  if (recent.length >= limit) {
    deviceApprovals.set(key, recent);
    return false;
  }
  recent.push(now);
  deviceApprovals.set(key, recent);
  while (deviceApprovals.size > DEVICE_MAX_KEYS) {
    const oldest = deviceApprovals.keys().next().value;
    if (oldest === undefined) break;
    deviceApprovals.delete(oldest);
  }
  return true;
}

function deviceAllowed(principalId: string, now: number): boolean {
  return consumeDeviceBudget(
    `principal:${principalId}`,
    DEVICE_PER_PRINCIPAL,
    now,
  );
}

export function resetDeviceApprovalBudgetForTest(): void {
  deviceApprovals.clear();
}

deviceRoutes.post("/approve", requirePrincipal(), async (c) => {
  const ctx = c.get("ctx");
  const principalId = authenticatedPrincipalId(c.get("principalId"));
  if (!deviceAllowed(principalId, ctx.clock().getTime()))
    return c.json({ error: "rate_limited" }, 429);
  if (!ctx.config.operatorToken) {
    return c.json(
      {
        error: "operator_token_unconfigured",
        hint: "Set OPENSESAME_OPERATOR_TOKEN on the Identity API",
      },
      503,
    );
  }
  const parsedBody = await c.req.json<JsonValue>().catch(() => undefined);
  const body =
    parsedBody && isTypeofObject(parsedBody) && !Array.isArray(parsedBody)
      ? overlapCast(parsedBody)
      : {};
  const userCode = isString(body.user_code) ? body.user_code.trim() : "";
  if (!userCode) {
    return c.json(
      { error: "invalid_request", hint: "user_code required" },
      400,
    );
  }
  if (
    body.organization_id !== undefined &&
    (!isString(body.organization_id) || !body.organization_id.trim())
  ) {
    return c.json(
      {
        error: "invalid_request",
        hint: "organization_id must be a nonempty string",
      },
      400,
    );
  }
  let memberships =
    await ctx.stores.organizationMemberships.listByPrincipal(principalId);
  // Local/dev Pages flow: a provisional principal with no workspace yet still
  // needs a Host session. Seed the personal org on approve, not only at mint.
  if (memberships.length === 0 && ctx.config.bootstrapPersonalOrganization) {
    await ensurePersonalOrganization(ctx, principalId);
    memberships =
      await ctx.stores.organizationMemberships.listByPrincipal(principalId);
  }
  if (memberships.length === 0) {
    return c.json({ error: "organization_membership_required" }, 403);
  }
  const organizationId =
    (isString(body.organization_id) ? body.organization_id.trim() : "") ||
    (memberships.length === 1 ? memberships[0]?.organizationId : undefined);
  if (!organizationId) {
    return c.json(
      {
        error: "organization_id_required",
        hint: "Select one of your organizations",
      },
      400,
    );
  }
  if (
    !consumeDeviceBudget(
      `organization:${organizationId}`,
      DEVICE_PER_ORGANIZATION,
      ctx.clock().getTime(),
    )
  )
    return c.json({ error: "rate_limited" }, 429);
  return serializeMembershipMutation(ctx, organizationId, async () => {
    // Host also fences the revision, including a delayed in-flight approval
    // that arrives after a replica has started a withdrawal.
    const membership = await ctx.stores.organizationMemberships.findVersioned(
      organizationId,
      principalId,
    );
    const organization = await ctx.stores.organizations.get(organizationId);
    if (
      !membership ||
      membership.withdrawal ||
      !organization ||
      organization.state !== "active"
    ) {
      return c.json({ error: "organization_access_denied" }, 403);
    }
    const url = hostApiEndpoint(ctx.config.hostApiUrl, "api/v1/device/approve");
    if (!url) {
      return c.json({ error: "invalid_host_api_url" }, 500);
    }
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-opensesame-operator": ctx.config.operatorToken,
        },
        body: JSON.stringify({
          user_code: userCode,
          principal: principalId,
          organization_id: organizationId,
          organization_role: membership.membership.role,
          membership_incarnation: membership.incarnation,
          authority_revision: membership.authorityRevision,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });
      await res.body?.cancel();
      if (!res.ok) {
        ctx.log.warn(
          { status: res.status },
          "device approve proxy rejected by Host",
        );
        return c.json(
          { error: "host_approval_failed" },
          res.status === 404 ? 404 : 502,
        );
      }
      return c.json({ ok: true, status: res.status });
    } catch {
      ctx.log.warn("device approve proxy failed");
      return c.json(
        {
          error: "host_api_unreachable",
          hint: "Is Host API up on OPENSESAME_HOST_API?",
        },
        502,
      );
    }
  });
});
