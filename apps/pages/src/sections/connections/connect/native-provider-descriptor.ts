/** One provider contract drives its form; no Vercel credentials are collected. */
import type { BrowserUnavailableKind } from "@opensesame/app-core/lib/browser-disposition.js";
import type {
  ConnectMethod,
  ConnectPlan,
  OauthPreset,
} from "@opensesame/app-core/lib/connect-plan.js";
import type { NativeBrowserOAuthProfile } from "@opensesame/app-core/lib/native-browser-oauth-profile.js";
import type { NativeMethod } from "@opensesame/app-core/lib/native-connector-schema.js";
import { configuredNativeOAuthPreset } from "@opensesame/app-core/lib/native-oauth-resource-preset.js";
import { nativeBrowserOAuthDescriptor } from "./native-browser-oauth-descriptor.js";
import type {
  NativeConnectorDescriptor,
  NativeMethodDescriptor,
  NativeScopeGroup,
} from "./native-connector-ui.js";
import {
  type NativeMcpAvailability,
  configuredMcpDescriptor,
  nativeMcpDescriptor,
} from "./native-mcp-configured-descriptor.js";
import {
  type NativeOAuthResourceOptions,
  nativeOAuthResourceDescriptor,
  nativePublicApplicationDescriptor,
} from "./native-oauth-resource-descriptor.js";
import {
  providerApiKeyFields,
  providerParameterField,
} from "./native-provider-fields.js";
import { nativePolicyMethod } from "./native-provider-policy.js";

export type BrowserProviderAvailability = {
  callbackUrl: string;
  apiKey: { available: boolean; reason?: string };
  oauth: {
    available: boolean;
    registeredAvailable?: boolean;
    reason?: string;
    preset?: OauthPreset;
    profile?: NativeBrowserOAuthProfile;
    scopeGroups?: NativeScopeGroup[];
  };
  mcp: NativeMcpAvailability;
};

function scopes(preset: OauthPreset): NativeScopeGroup[] {
  return [
    {
      actor: "user",
      label: "Permissions",
      help: "Permissions requested from this provider when you authorize the connection.",
      choices: preset.scopes.map((scope) => ({
        name: scope.name,
        description: scope.description,
        default: scope.default,
      })),
    },
  ];
}

function unavailableOAuthKind(
  preset: OauthPreset | null,
  reason: string | undefined,
): BrowserUnavailableKind {
  if (reason) return "no-contract";
  return preset && preset.tokenAuth !== "none"
    ? "needs-client-secret"
    : "no-public-contract";
}

function unavailableOAuthReason(preset: OauthPreset | null): string {
  if (!preset)
    return "This provider doesn’t support browser sign-in here. Use another supported connection method.";
  return preset.tokenAuth === "none"
    ? "Browser sign-in isn’t available. Try connecting through MCP if offered."
    : "Register an app with your provider and enter its client ID and secret. Your vault encrypts the secret and shares it only with the provider’s sign-in service.";
}

function oauthDescriptor(
  method: Extract<ConnectMethod, { kind: "oauth" }>,
  availability: BrowserProviderAvailability["oauth"],
  callbackUrl: string,
): NativeMethodDescriptor {
  const preset = availability.preset ?? method.preset;
  return {
    id: "oauth",
    authorizeFirst: true,
    preferredRank: 50,
    label: "Bring Your Own OAuth App",
    available: availability.available && preset !== null,
    unavailableReason: availability.reason ?? unavailableOAuthReason(preset),
    unavailableKind: unavailableOAuthKind(preset, availability.reason),
    instructions:
      "Register a public browser application with this provider. Use the callback shown below and authorize only the permissions you need.",
    fields: preset
      ? [
          {
            id: "client_id",
            label: "Public OAuth client ID",
            kind: "text",
            secret: false,
            required: true,
          },
          {
            id: "redirect_uri",
            label: "OAuth callback URL",
            kind: "url",
            secret: false,
            required: false,
            defaultValue: callbackUrl,
            readOnly: true,
            displayOnly: true,
          },
          ...preset.templateParams.map(providerParameterField),
        ]
      : [],
    scopeGroups: availability.scopeGroups ?? (preset ? scopes(preset) : []),
    links: preset?.consoleUrl
      ? [{ label: "Register an application", url: preset.consoleUrl }]
      : [],
  };
}

function apiDescriptor(
  plan: ConnectPlan,
  method: Extract<ConnectMethod, { kind: "api-key" }>,
  availability: BrowserProviderAvailability["apiKey"],
): NativeMethodDescriptor {
  const preset = method.preset;
  const available =
    availability.available &&
    !!preset &&
    ((!!preset.auth && !!preset.verify) ||
      preset.credentialVariants.some(
        (variant) => !!variant.auth && !!variant.verify,
      ));
  return {
    id: "api-key",
    label: "API Key",
    preferredRank: 30,
    available,
    unavailableReason:
      availability.reason ??
      "This browser can’t check API keys for this provider.",
    unavailableKind: availability.reason ? "no-contract" : "no-key-check",
    instructions:
      preset?.instructions ??
      "Use a provider-supported browser authentication method when available.",
    fields: preset ? providerApiKeyFields(plan.name, preset) : [],
    scopeGroups: [],
    links: preset?.keyUrl
      ? [{ label: `Create ${plan.name} credentials`, url: preset.keyUrl }]
      : [],
  };
}

function publicOAuthDescriptor(
  plan: ConnectPlan,
  availability: BrowserProviderAvailability,
  method: Extract<ConnectMethod, { kind: "oauth" }>,
): NativeMethodDescriptor {
  const configured = configuredNativeOAuthPreset(plan);
  const preset =
    availability.oauth.preset ?? method.preset ?? configured?.preset;
  const profile = availability.oauth.profile;
  const options: NativeOAuthResourceOptions = configured ?? {};
  if (availability.oauth.available && profile) {
    const publicMethod = {
      ...nativeBrowserOAuthDescriptor(plan, profile, availability.callbackUrl),
      preferredRank: 20,
    };
    return preset
      ? nativePublicApplicationDescriptor(
          preset,
          availability.callbackUrl,
          true,
          publicMethod,
          profile,
          {
            ...options,
            resourceParameter:
              profile.mode === "google-token" ? "omit" : undefined,
            accountOnly: profile.mode === "google-token",
          },
        )
      : publicMethod;
  }
  if (
    profile?.mode === "google-token" &&
    preset &&
    availability.oauth.registeredAvailable
  )
    return {
      ...nativeOAuthResourceDescriptor(preset, availability.callbackUrl, true, {
        resourceParameter: "omit",
        accountOnly: true,
      }),
      preferredRank: 35,
    };
  if (profile && !preset)
    return oauthDescriptor(
      method,
      availability.oauth,
      availability.callbackUrl,
    );
  if (profile && preset) {
    // A public profile is not an alternative to a confidential OAuth app.
    // Keep the token-auth selector and its client-secret field so a user can
    // register their own application even when the public popup is refused.
    return nativePublicApplicationDescriptor(
      preset,
      availability.callbackUrl,
      availability.oauth.available ||
        availability.oauth.registeredAvailable === true,
      nativeBrowserOAuthDescriptor(plan, profile, availability.callbackUrl),
      profile,
    );
  }
  if (preset)
    return {
      ...nativeOAuthResourceDescriptor(
        preset,
        availability.callbackUrl,
        availability.oauth.available,
        { resourceParameter: options.resourceParameter },
      ),
      preferredRank: 35,
    };
  return oauthDescriptor(method, availability.oauth, availability.callbackUrl);
}

function additionalOAuthMethod(
  plan: ConnectPlan,
  availability: BrowserProviderAvailability,
): NativeMethodDescriptor | null {
  if (availability.oauth.available && availability.oauth.profile)
    return publicOAuthDescriptor(plan, availability, {
      kind: "oauth",
      preset: availability.oauth.preset ?? null,
    });
  const configured = configuredNativeOAuthPreset(plan);
  if (configured)
    return {
      ...nativeOAuthResourceDescriptor(
        configured.preset,
        availability.callbackUrl,
        availability.oauth.registeredAvailable ?? availability.oauth.available,
        configured,
      ),
      preferredRank: 35,
    };
  if (
    (availability.oauth.available || availability.oauth.registeredAvailable) &&
    (availability.oauth.profile || availability.oauth.preset)
  )
    return publicOAuthDescriptor(plan, availability, {
      kind: "oauth",
      preset: availability.oauth.preset ?? null,
    });
  return null;
}

function providerMethods(
  plan: ConnectPlan,
  availability: BrowserProviderAvailability,
  selectedMethod?: NativeMethod,
): NativeMethodDescriptor[] {
  const primaryMethod = plan.primaryMethod
    ? (selectedMethod ?? plan.primaryMethod)
    : undefined;
  const methods: NativeMethodDescriptor[] = [];
  for (const method of plan.methods) {
    if (primaryMethod && method.kind !== primaryMethod) continue;
    if (method.kind === "api-key")
      methods.push(apiDescriptor(plan, method, availability.apiKey));
    if (method.kind === "oauth")
      methods.push(publicOAuthDescriptor(plan, availability, method));
    if (method.kind === "mcp")
      methods.push(
        configuredMcpDescriptor(
          plan.id,
          method.mcp,
          nativeMcpDescriptor(plan.id, method.mcp, availability.mcp),
        ),
      );
  }
  if (
    (!primaryMethod || primaryMethod === "oauth") &&
    !methods.some((method) => method.id === "oauth")
  ) {
    const additional = additionalOAuthMethod(plan, availability);
    if (additional) methods.unshift(additional);
  }
  return methods;
}

export function nativeProviderDescriptor(
  plan: ConnectPlan,
  availability: BrowserProviderAvailability,
  selectedMethod?: NativeMethod,
): NativeConnectorDescriptor {
  const methods = providerMethods(plan, availability, selectedMethod).map(
    (method) => nativePolicyMethod(plan.id, method),
  );
  if (methods.length === 0)
    methods.push({
      id: selectedMethod ?? "oauth",
      label: "Provider authorization",
      available: false,
      unavailableKind: "no-public-contract",
      unavailableReason: `${plan.name} only offers a hosted connection. You can’t set it up in this browser.`,
      fields: [],
      scopeGroups: [],
    });
  return {
    providerId: plan.id,
    name: plan.name,
    docsUrl: plan.docsUrl,
    disconnectExplanation:
      availability.oauth.profile?.revoke === "settings"
        ? "Disconnect removes access on this device. Revoke the app or key in your provider’s settings to end access everywhere."
        : "Disconnect removes this device’s connection. Revoke a shared key with the provider to stop all other uses.",
    methods: plan.refused
      ? methods.map((method) => ({
          ...method,
          available: false,
          unavailableKind: "policy" as const,
          unavailableReason:
            "This payment connection is unavailable under the product's connection policy.",
        }))
      : methods,
    actions: [],
  };
}
