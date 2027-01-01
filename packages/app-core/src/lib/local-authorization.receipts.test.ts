/**
 * What an application's sign-in writes to the receipts (ADR 0162): a line when
 * it signs in and a line when that ends, ids only, and none when redemption
 * fails.
 */

import { afterEach, beforeEach, expect, it } from "vitest";
import { listReceipts } from "./device-receipts.js";
import { revokeLocalApplicationGrant } from "./local-authorization.js";
import { bindLocalIamLockResets } from "./local-iam-lock-resets.js";
import {
  resetLocalRequest,
  setupAuthorization,
} from "./local-request.fixture.js";
import { revokeLocalIdentitySession } from "./local-sessions.js";
import { vaultStore } from "./vault/store.js";

let setup: Awaited<ReturnType<typeof setupAuthorization>>;
let unbindLockResets: () => void;
beforeEach(async () => {
  unbindLockResets = bindLocalIamLockResets();
  setup = await setupAuthorization("authorization-receipts");
});
afterEach(() => {
  unbindLockResets();
  vaultStore.lock();
  resetLocalRequest();
});

it("writes a receipt when an application signs in and when that ends, and not when redemption fails", async () => {
  const { tomb, person, app, org, session, approve, redeem, verifier } = setup;
  const { code } = await approve();
  await expect(redeem(code, `${verifier}x`)).rejects.toThrow();
  expect(
    (await listReceipts(tomb, 10)).filter((row) =>
      row.eventType.startsWith("access.sign_in"),
    ),
  ).toEqual([]);
  const grant = await redeem(code);
  await revokeLocalApplicationGrant(tomb, session, grant.id);
  const receipts = (await listReceipts(tomb, 10)).filter((row) =>
    row.eventType.startsWith("access.sign_in"),
  );
  expect(receipts.map((row) => row.eventType)).toEqual([
    "access.sign_in.revoked",
    "access.sign_in.granted",
  ]);
  for (const receipt of receipts)
    expect(receipt.metadata).toMatchObject({
      targetType: "application",
      targetId: app,
      subject: person,
      organizationId: org,
    });
  // The grant's id is a handle to the application's session, not the trail's.
  expect(JSON.stringify(receipts)).not.toContain(grant.id);
});

it("writes a receipt when a session is ended, for the person it was for", async () => {
  const { tomb, person, session } = setup;
  await revokeLocalIdentitySession(tomb, session.id);
  const [receipt] = await listReceipts(tomb, 5);
  expect(receipt?.eventType).toBe("access.session.revoked");
  expect(receipt?.metadata).toMatchObject({
    subject: person,
    targetType: "principal",
    targetId: person,
  });
  // The session's id is a handle to this tab's session, not the trail's.
  expect(JSON.stringify(receipt)).not.toContain(session.id);
});
