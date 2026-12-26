/**
 * The passkey gate of a first vault: the door must stay passkey-only after a
 * create fails, and the walk must have seen that create fail.
 *
 * Shared by `verify-first-vault.mjs` so its walk stays readable, and kept
 * apart because the honesty lives here: a prompt that never ran, or never
 * settled, is a failure — not a quiet pass that only checked which controls
 * were still on the page.
 */
import assert from "node:assert/strict";

/** How long the failure UI has to say what happened to the create. */
export const GATE_REJECTION_MS = 15_000;
/**
 * A browser may never settle credentials.create (WebKit usually, and a
 * Chrome with no authenticator). The walk aborts the request after this,
 * and reads the outcome back from the page, so it can prove the create ran
 * and how it ended rather than infer it from which controls remain.
 */
export const GATE_ABORT_MS = 400;
/** How much longer the door is watched after the create has ended. */
export const GATE_SETTLE_MS = 2_000;

/**
 * True once a gate-only create has failed and the seal can be tried again.
 * Contains, same as the unit test's aria-label check. An exact attribute
 * match misses a label that also carries a reason.
 */
export function passkeyCreateFailed() {
  const button = document.querySelector(
    'button[aria-label*="Create vault with passkey"]',
  );
  if (!(button instanceof HTMLButtonElement)) return false;
  if (button.getAttribute("aria-busy") === "true") return false;
  const said = document.querySelector(".unlock__said");
  return (said?.textContent ?? "").trim().length > 0;
}

/**
 * Runs in the page: wrap credentials.create so the request is aborted after
 * `abortMs`, and record that it ran and how it ended.
 *
 * A WebKit built without a credentials container has nothing to wrap. That is
 * recorded too (`available: false`), so the walk can say which gate it ran —
 * the seal refused before any create could be asked — instead of passing
 * as though a create had been aborted.
 */
export function armCreateAbort(abortMs) {
  const credentials = navigator.credentials;
  const state = {
    available: Boolean(credentials),
    calls: 0,
    settled: !credentials,
    outcome: credentials ? null : "unavailable",
  };
  globalThis.__firstVaultCreate = state;
  if (!credentials) return;
  const create = credentials.create.bind(credentials);
  credentials.create = (options) => {
    state.calls += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), abortMs);
    const own = options?.signal;
    const signal =
      own && "any" in AbortSignal
        ? AbortSignal.any([own, controller.signal])
        : controller.signal;
    return Promise.resolve(create({ ...options, signal }))
      .then(
        (credential) => {
          state.outcome = credential ? "created" : "null";
          return credential;
        },
        (error) => {
          state.outcome = error?.name ?? "rejected";
          throw error;
        },
      )
      .finally(() => {
        clearTimeout(timer);
        state.settled = true;
      });
  };
}

/** The recorded create call, read from the page. */
export function readCreateProbe() {
  return globalThis.__firstVaultCreate ?? null;
}

/** Gate-only: abort credentials.create quickly and record the outcome. */
export async function armCreateAbortIn(page) {
  await page.evaluate(armCreateAbort, GATE_ABORT_MS);
}

/** No password road may appear on the passkey seal, whatever went wrong. */
export async function assertNoPasswordCreate(page) {
  assert.equal(
    await page.getByLabel("Type it again", { exact: true }).count(),
    0,
    "no repeat-password field on passkey seal",
  );
  assert.equal(
    await page.getByLabel("Password", { exact: true }).count(),
    0,
    "passkey failure must not offer password vault create",
  );
  assert.equal(
    await page
      .getByRole("heading", { level: 1, name: "Create your vault" })
      .count(),
    0,
    "no legacy password create heading",
  );
}

/** Wait until the seal can be pressed: the loopback host accepted, the action enabled. */
export async function waitUntilSealReady(
  page,
  walk,
  seal,
  acceptHost,
  patience,
) {
  const started = Date.now();
  while (Date.now() - started < patience.timeout) {
    await acceptHost(page, walk);
    if (await seal.isVisible().catch(() => false)) {
      if (!(await seal.isDisabled().catch(() => true))) return;
    }
    await page.waitForTimeout(250);
  }
  await seal.waitFor(patience);
  assert.equal(
    await seal.isDisabled(),
    false,
    "the passkey seal is enabled once the host is accepted",
  );
}

/**
 * What the walk could see of the create, once it has ended.
 */
async function settledCreate(page) {
  return page
    .waitForFunction(
      () => {
        const state = globalThis.__firstVaultCreate;
        return state && state.calls > 0 && state.settled ? state : null;
      },
      null,
      { timeout: GATE_ABORT_MS + GATE_REJECTION_MS },
    )
    .then((handle) => handle.jsonValue())
    .catch(() => null);
}

/**
 * Keep looking for the rest of the window, then prove the door: a late
 * failure must not land after the walk has stopped watching.
 */
async function doorStaysPasskeyOnly(page, name) {
  await page.waitForTimeout(GATE_SETTLE_MS);
  await assertNoPasswordCreate(page);
  const after = await page.evaluate(readCreateProbe);
  // Where a create could be asked, exactly the one that failed was.
  if (after?.available) {
    assert.equal(after.calls, 1, `${name}: no second create while it waited`);
  }
  const stays = await page
    .getByRole("button", { name: "Create vault with passkey", exact: true })
    .count();
  assert.equal(stays, 1, `${name}: the door is still the passkey seal`);
}

/**
 * Press the seal on a gate-only walk and see the create fail. Returns the
 * sentence to print, which names the engine that ran and what was observed.
 */
export async function observeFailedCreate({
  page,
  engine,
  walk,
  press,
  seal,
  note,
}) {
  const name = `${walk.name}${note ? ` ${note}` : ""}`;
  await armCreateAbortIn(page);
  await press(walk, seal);
  const armed = await page.evaluate(readCreateProbe);
  assert.ok(armed, `${name}: the create call was not recorded`);
  let how;
  if (!armed.available) {
    // No credentials container: no create can be asked. The gate is then
    // that the seal is refused, in the page, and the door stays. That is a
    // different proof from an aborted create, and the line says so.
    await page.waitForFunction(passkeyCreateFailed, null, {
      timeout: GATE_REJECTION_MS,
    });
    how =
      "a create refused before it ran (this browser has no navigator.credentials)";
  } else {
    // The create must have run, and must have settled. When the walk's abort
    // ended it the form stays quiet by design, so the proof is the recorded
    // call; any other refusal the form has to say out loud.
    const probe = await settledCreate(page);
    assert.ok(
      probe,
      `${name}: credentials.create never ran or never settled (${JSON.stringify(
        await page.evaluate(readCreateProbe),
      )})`,
    );
    assert.equal(probe.calls, 1, `${name}: exactly one create was asked`);
    assert.notEqual(probe.outcome, "created", `${name}: no vault was made`);
    if (probe.outcome === "AbortError") {
      how = "aborted create";
    } else {
      await page.waitForFunction(passkeyCreateFailed, null, {
        timeout: GATE_REJECTION_MS,
      });
      how = `a create the browser refused (${probe.outcome})`;
    }
  }
  await doorStaysPasskeyOnly(page, name);
  return `PASS ${name} [${engine}]: passkey seal screen stays passkey-only after ${how}`;
}
