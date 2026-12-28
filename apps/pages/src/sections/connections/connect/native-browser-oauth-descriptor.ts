/** Public browser authorization forms describe the provider's actual consent model. */
import type { ConnectPlan } from "@opensesame/app-core/lib/connect-plan.js";
import {
  type NativeBrowserOAuthProfile,
  nativeBrowserOAuthScopeSupported,
} from "@opensesame/app-core/lib/native-browser-oauth-profile.js";
import type {
  NativeField,
  NativeMethodDescriptor,
} from "./native-connector-ui.js";

import { nativeGitBackupFields } from "./native-git-backup-fields.js";

function fields(
  profile: NativeBrowserOAuthProfile,
  callbackUrl: string,
): NativeField[] {
  if (profile.mode === "openrouter-key") return [];
  const result: NativeField[] = [
    {
      id: "client_id",
      label: `${profile.name} public client ID`,
      kind: "text",
      secret: false,
      required: true,
      readOnly: profile.mode === "cimd",
      defaultValue:
        profile.mode === "cimd"
          ? new URL("native-client.json", callbackUrl).href
          : undefined,
    },
  ];
  if (profile.mode !== "device-code")
    result.push({
      id:
        profile.mode === "google-token" ? "javascript_origin" : "redirect_uri",
      label:
        profile.mode === "google-token"
          ? "Authorized JavaScript origin"
          : "OAuth callback URL",
      kind: "url",
      secret: false,
      required: false,
      readOnly: true,
      displayOnly: true,
      defaultValue:
        profile.mode === "google-token"
          ? new URL(callbackUrl).origin
          : profile.mode === "implicit"
            ? new URL("native-implicit.html", callbackUrl).href
            : callbackUrl,
    });
  for (const parameter of profile.publicParameters) {
    if (parameter === "domain")
      result.push({
        id: parameter,
        label: `${profile.name} tenant domain`,
        kind: "text",
        secret: false,
        required: true,
        placeholder:
          profile.id === "auth0"
            ? "acme.us.auth0.com"
            : profile.id === "okta"
              ? "acme.okta.com"
              : "dbc-example.cloud.databricks.com",
      });
    if (parameter === "integration_id")
      result.push({
        id: parameter,
        label: "OAuth integration ID",
        kind: "text",
        secret: false,
        required: false,
        help: "Enables revoking this app’s consent when disconnecting.",
      });
    if (parameter === "tenant")
      result.push({
        id: parameter,
        label: "Microsoft tenant ID",
        kind: "text",
        secret: false,
        required: false,
        defaultValue: "common",
        help: "Use a directory UUID, common, organizations, or consumers. Register this callback as a Single-page application redirect.",
      });
    if (parameter === "instance_url")
      result.push({
        id: parameter,
        label: "GitLab instance",
        kind: "url",
        secret: false,
        required: false,
        readOnly: true,
        defaultValue: "https://gitlab.com",
        help: "Turn off Confidential when registering the app on GitLab.com.",
      });
  }
  return result;
}

function methodLabel(profile: NativeBrowserOAuthProfile): string {
  return profile.id === "vercel"
    ? "Sign in with Vercel"
    : profile.mode === "cimd"
      ? "Managed OAuth"
      : profile.mode === "openrouter-key"
        ? "Authorize with OpenRouter"
        : "Bring Your Own OAuth App";
}
function methodInstructions(profile: NativeBrowserOAuthProfile): string {
  return profile.id === "vercel"
    ? "Authorize your Vercel account with a public Sign in with Vercel app. This connection verifies account identity."
    : profile.id === "codeberg"
      ? "Authorize your Codeberg account with a public OAuth app. Codeberg manages OAuth access without granular permission scopes."
      : profile.mode === "cimd"
        ? "The provider checks public app details at the address below before asking for approval. No client secret is needed."
        : profile.mode === "openrouter-key"
          ? "Authorize with OpenRouter to create a key for this connection. Review its provider settings before granting access."
          : profile.mode === "google-token"
            ? "Register the JavaScript origin below with Google. Approve access in the popup and repeat when the token expires."
            : profile.mode === "device-code"
              ? "Enter your Twitch public client ID and select permissions. Sign in opens Twitch’s device authorization page to approve this connection."
              : "Register a public browser application. Copy the callback below and select the permissions you need. No client secret is used.";
}
export function nativeBrowserOAuthDescriptor(
  plan: ConnectPlan,
  profile: NativeBrowserOAuthProfile,
  callbackUrl: string,
): NativeMethodDescriptor {
  const compiled = plan.methods.find((method) => method.kind === "oauth");
  const choices =
    compiled?.kind === "oauth" ? (compiled.preset?.scopes ?? []) : [];
  const permissions = new Map(
    (profile.id === "codeberg"
      ? []
      : choices.filter((choice) =>
          nativeBrowserOAuthScopeSupported(profile, choice.name),
        )
    ).map((choice) => [choice.name, choice]),
  );
  for (const name of profile.requiredScopes)
    permissions.set(name, {
      name,
      description:
        "Required to verify the provider account for this connection.",
      default: true,
    });
  const inputFields = fields(profile, callbackUrl);
  if (profile.id === "codeberg")
    inputFields.push(
      ...nativeGitBackupFields(
        "Your Codeberg account must have repository write access.",
      ),
    );
  return {
    id: "oauth",
    authorizeFirst: true,
    available: true,
    label: methodLabel(profile),
    instructions: methodInstructions(profile),
    fields: inputFields,
    scopeGroups: permissions.size
      ? [
          {
            actor: "user",
            label: "User permissions",
            help: "Only permissions needed to verify your account are required.",
            choices: [...permissions.values()],
            requiredScopes: profile.requiredScopes,
          },
        ]
      : [],
    links: [
      {
        label: `${profile.name} browser authorization guide`,
        url: profile.docsUrl,
      },
    ],
  };
}
