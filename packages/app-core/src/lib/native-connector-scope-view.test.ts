import { expect, it } from "vitest";
import {
  type NativeConfiguration,
  NativePendingSchema,
  type NativePrivateState,
  type NativeRuntime,
  emptyNativePrivate,
} from "./native-connector-schema.js";
import { nativeConnectorView } from "./native-connector-view.js";

const fingerprint = "a".repeat(64);
it("recognizes Google account scope aliases without granting other scopes", () => {
  const requested = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
  ];
  const configuration: NativeConfiguration = {
    version: 1,
    providerId: "google-drive",
    method: "oauth",
    displayName: "Google",
    icon: "",
    parameters: {},
    requestedScopes: { user: requested },
    targetIds: {},
    fingerprint,
  };
  const runtime: NativeRuntime = {
    verifiedAt: 100,
    identity: {
      id: "account",
      label: "Account",
      kind: "account",
      assurance: "account-verified",
    },
    targets: [],
    grants: [
      {
        actor: "user",
        label: "Account",
        permissionState: "known",
        grantedScopes: ["openid", "email"],
        expiresAt: null,
        needsReauth: false,
      },
    ],
  };
  const privateState: NativePrivateState = {
    ...emptyNativePrivate(),
    grants: {
      user: {
        providerId: "google-drive",
        actor: "user",
        kind: "oauth",
        fingerprint,
        accessToken: "test-token",
        scopes: ["openid", "email"],
        expiresAt: null,
      },
    },
    verification: { fingerprint, verifiedAt: 100, kind: "provider" },
  };
  const driveScope = "https://www.googleapis.com/auth/drive.readonly";
  const view = () =>
    nativeConnectorView("native-1", 1, configuration, runtime, privateState);
  expect(view().status).toBe("connected");
  runtime.grants[0]?.grantedScopes.push(driveScope);
  expect(view().status).toBe("reauthorize");
  runtime.grants[0]?.grantedScopes.pop();
  requested.push(driveScope);
  expect(view().status).toBe("reauthorize");
});

const nativeState = `st_${"A".repeat(20)}`;
const pending = (providerId: string, state = nativeState) => ({
  actor: "user",
  fingerprint,
  providerId,
  state,
  verifier: "a".repeat(64),
  redirectUri: "https://self-host.example.org/auth/native-connector.html",
  createdAt: 1,
  expiresAt: 100,
  scopes: [],
});

it.each(["vault", "openbao"])(
  "accepts %s's actual 23-byte native state without replacing it",
  (providerId) => {
    expect(NativePendingSchema.parse(pending(providerId)).state).toBe(
      nativeState,
    );
  },
);
it.each(["discord", "twitch", "microsoft", "vercel"])(
  "retains the minimum for app-generated %s state",
  (providerId) => {
    expect(NativePendingSchema.safeParse(pending(providerId)).success).toBe(
      false,
    );
    expect(
      NativePendingSchema.safeParse(pending(providerId, "a".repeat(43)))
        .success,
    ).toBe(true);
  },
);
it.each(["short", `st_${" ".repeat(20)}`])(
  "refuses unusable native state",
  (state) => {
    expect(NativePendingSchema.safeParse(pending("vault", state)).success).toBe(
      false,
    );
  },
);
