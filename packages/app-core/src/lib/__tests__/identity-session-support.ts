import { type BoundaryValue, overlapCast } from "@opensesame/os-domain";
import { vi } from "vitest";
import type { VaultState } from "../vault/store-state.js";

export const HOST = "http://127.0.0.1:18787";
export const IDENTITY = "http://127.0.0.1:18788";

export function jsonResponse(body: BoundaryValue, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const spy = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

export function provisionalBody(token = "identity_tok") {
  return {
    principalId: "principal_1",
    accessToken: token,
    expiresAt: "2099-01-01T00:00:00Z",
  };
}

/** The default plumbing: no cookie, provisional mint works, revoke works. */
export function stubBasic(
  handler?: (url: string, init?: RequestInit) => Response | undefined,
) {
  return stubFetch((url, init) => {
    const override = handler?.(url, init);
    if (override) return override;
    if (url === `${IDENTITY}/v1/principals/me`) return jsonResponse({}, 401);
    if (url === `${IDENTITY}/v1/principals/provisional`) {
      return jsonResponse(provisionalBody());
    }
    if (url === `${IDENTITY}/v1/principals/provisional/revoke`) {
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: "unexpected" }, 500);
  });
}

export function unlockedSnapshot(
  session: Pick<VaultState, "tomb" | "guest" | "durable">,
): VaultState {
  return {
    status: "unlocked",
    ...session,
    header: null,
    items: [],
    folders: [],
    prefs: {
      autoLockMinutes: 0,
      lockOnHide: false,
      signOutOnLock: false,
      clipboardClearSeconds: 30,
      theme: "system",
    },
    lockedOutUntil: null,
    failedAttempts: 0,
    awaitingSecondStep: false,
  };
}

/** A fresh transport per directory suite. */
export function directoryTransport(
  seams: typeof import("../identity.js").identitySeams,
) {
  const identityFetch = vi.fn();
  Object.assign(seams, {
    identityFetch,
    identityBase: () => "http://127.0.0.1:8788",
  });
  type LastCall = { url: string; init: RequestInit };

  function lastCall(): LastCall {
    const call = identityFetch.mock.calls.at(-1);
    if (!call) throw new Error("identityFetch was not called");
    return { url: String(call[0]), init: call[1] ? overlapCast(call[1]) : {} };
  }

  return { identityFetch, lastCall };
}
/** Await a call expected to fail, returning the thrown error as an Error. */
export async function failureOf(
  promise: Promise<BoundaryValue> | Promise<void>,
): Promise<Error> {
  try {
    await promise;
  } catch (caught) {
    return caught instanceof Error ? caught : new Error(String(caught));
  }
  throw new Error("expected the call to fail");
}
