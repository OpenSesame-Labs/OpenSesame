import { createPkcePair } from "@opensesame/sdk-browser";
import type { LocalAuthorizationRequest } from "@opensesame/static-auth";
import { mintVaultKey } from "@opensesame/vault-core";
import { vi } from "vitest";
import { webLocksDouble } from "./__tests__/web-locks-double.js";
import {
  consumeLocalAccessRequest,
  decideLocalAccessRequest,
} from "./local-access-requests.js";
import { configureLocalApplication } from "./local-applications.js";
import { authenticator, origin, rpID } from "./local-authenticator.fixture.js";
import {
  approveLocalApplication,
  redeemLocalApplicationCode,
} from "./local-authorization.js";
import {
  type LocalDirectoryChange,
  readLocalDirectory,
} from "./local-directory.js";
import { changeLocalDirectory } from "./local-directory-admin.js";
import { enrollLocalPasskey } from "./local-passkeys.js";
import { createLocalApplicationRequest } from "./local-request-authorization.js";
import type { LocalSession } from "./local-sessions.js";
import { signInLocalIdentity } from "./local-sessions.js";
import { lockAllTombs, unlockTomb } from "./vfs.js";

export async function consumedApplicationRequest(
  tomb: string,
  session: LocalSession,
  request: LocalAuthorizationRequest,
  principalId = session.principalId,
) {
  const pending = await createLocalApplicationRequest(tomb, session, request);
  const approved = await decideLocalAccessRequest(tomb, {
    ...pending,
    principalId,
    decision: "approve",
  });
  return consumeLocalAccessRequest(tomb, session, approved, async (row) => row);
}

export async function localRequestFixture() {
  vi.spyOn(Date, "now").mockReturnValue(1788998400000);
  const tomb = `local-requests-${crypto.randomUUID()}`;
  unlockTomb(tomb, (await mintVaultKey()).vaultKey);
  const device = await authenticator();
  const queues = new Map<string, Promise<void>>();
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("location", new URL(origin));
  vi.stubGlobal("navigator", {
    credentials: device,
    locks: {
      // One queue per lock name, as the real Lock Manager holds distinct
      // names concurrently. A single queue would deadlock any action that
      // takes a second ledger lock, which the product allows.
      request: <T>(
        name: string,
        optionsOrAction: LockOptions | (() => Promise<T>),
        maybeAction?: () => Promise<T>,
      ) => {
        const action =
          optionsOrAction instanceof Function ? optionsOrAction : maybeAction;
        if (!action) throw new TypeError("A lock request needs a callback.");
        const next = (queues.get(name) ?? Promise.resolve()).then(action);
        queues.set(
          name,
          next.then(
            () => undefined,
            () => undefined,
          ),
        );
        return next;
      },
    },
  });
  const { change } = directoryActions(() => tomb);
  for (const kind of ["person", "organization", "application"] as const)
    await change({ action: "create", kind, name: `Test ${kind}` });
  const directory = await readLocalDirectory(tomb);
  const person = directory.entries.find((row) => row.kind === "person");
  const org = directory.entries.find((row) => row.kind === "organization");
  const app = directory.entries.find((row) => row.kind === "application");
  if (!person || !org || !app) throw new Error("Missing request fixture");
  await change({
    action: "membership",
    principalId: person.id,
    organizationId: org.id,
    role: "owner",
  });
  await configureLocalApplication(tomb, 0, app.id, {
    applicationId: app.id,
    organizationId: org.id,
    redirectUris: ["https://rp.example.test/callback"],
    scopes: ["openid"],
  });
  await enrollLocalPasskey(tomb, person.id);
  const session = await signInLocalIdentity(tomb, person.id);
  return {
    change,
    tomb,
    personId: person.id,
    applicationId: app.id,
    organizationId: org.id,
    session,
    device,
  };
}

/** Shared authorization policy fixture; request-code capacity tests use this same policy. */
export function authorizationConfiguration(
  applicationId: string,
  organizationId: string,
  redirectUri: string,
  scopes = ["openid", "resource:read", "resource:write"],
) {
  return {
    applicationId,
    organizationId,
    redirectUris: [redirectUri],
    scopes,
    scopeRoles: scopes.map((scope) => ({
      scope,
      roles: ["owner" as const],
    })),
  };
}

// Match jsdom's typed arrays to the Node buffers returned by TextEncoder.
export function stubNodeArrays() {
  const bytes = new TextEncoder().encode("");
  vi.stubGlobal("Uint8Array", bytes.constructor);
  vi.stubGlobal("ArrayBuffer", bytes.buffer.constructor);
}

export function resetLocalRequest() {
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

/** Resolve the current test vault and read its revision for every edit. */
export function directoryActions(currentTomb: () => string) {
  async function change(command: LocalDirectoryChange) {
    const tomb = currentTomb();
    return changeLocalDirectory(
      tomb,
      (await readLocalDirectory(tomb)).revision,
      command,
    );
  }
  async function create(
    kind: "person" | "application" | "organization" | "agent",
    name: string = kind,
  ) {
    const directory = await change({ action: "create", kind, name });
    const entry = directory.entries.find((row) => row.name === name);
    if (!entry) throw new Error(`Missing fixture identity ${name}`);
    return entry.id;
  }
  return { change, create };
}

export async function setupAuthorization(
  profile: "authorization" | "authorization-receipts",
) {
  // Real crypto/timers run, but VM wall-clock corrections must not invalidate fixtures.
  vi.spyOn(Date, "now").mockReturnValue(1788998400000);
  const tomb = `${profile}-${crypto.randomUUID()}`;
  unlockTomb(tomb, (await mintVaultKey()).vaultKey);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("location", { origin, hostname: rpID });
  vi.stubGlobal("navigator", {
    credentials: await authenticator(),
    locks: webLocksDouble(),
  });
  const { create, change } = directoryActions(() => tomb);
  const person = await create("person");
  const org = await create("organization");
  const app = await create("application");
  const addOwner = (principalId: string) =>
    change({
      action: "membership",
      organizationId: org,
      principalId,
      role: "owner",
    });
  await addOwner(person);
  if (profile === "authorization")
    await addOwner(await create("person", "Backup owner"));
  const pkce = await createPkcePair();
  const request: LocalAuthorizationRequest = {
    applicationId: app,
    redirectUri: "https://rp.example.test/callback",
    scopes: ["openid", "resource:read"],
    state: pkce.state,
    nonce: pkce.nonce,
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: "S256",
  };
  const configuration = () =>
    authorizationConfiguration(
      app,
      org,
      request.redirectUri,
      profile === "authorization-receipts"
        ? ["openid", "resource:read"]
        : undefined,
    );
  await configureLocalApplication(tomb, 0, app, configuration());
  await enrollLocalPasskey(tomb, person);
  const session = await signInLocalIdentity(tomb, person);
  const verifier = pkce.codeVerifier;
  async function approve() {
    return approveLocalApplication(
      tomb,
      session,
      request,
      await consumedApplicationRequest(tomb, session, request),
    );
  }
  function redeem(code: string, codeVerifier = verifier) {
    return redeemLocalApplicationCode(tomb, {
      code,
      codeVerifier,
      applicationId: app,
      redirectUri: request.redirectUri,
    });
  }
  return {
    tomb,
    person,
    app,
    org,
    request,
    verifier,
    session,
    configuration,
    change,
    approve,
    redeem,
  };
}
