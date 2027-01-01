import {
  syntheticTailscaleApiKey,
  syntheticTailscaleAuthKey,
  syntheticTailscaleClientId,
  syntheticTailscaleClientKey,
  syntheticTailscaleLeakMessage,
} from "./synthetic-tailscale-key.js";

export type NativeTailscaleFixtures = {
  apiToken: string;
  accessToken: string;
  clientId: string;
  clientSecret: string;
  authKey: string;
  replacementClientSecret: string;
  leakMessage: string;
  token: (tailnet?: string) => {
    providerId: string;
    displayName: string;
    parameters: { tailnet: string };
    credentials: { api_token: string };
  };
  oauth: () => {
    providerId: string;
    displayName: string;
    parameters: Record<string, never>;
    credentials: { client_id: string; client_secret: string };
  };
  exchange: {
    match: RegExp;
    method: string;
    body: {
      access_token: string;
      token_type: string;
      expires_in: number;
    };
  };
};

/** Fresh synthetic Tailscale credentials and route stubs for one test. */
export function createNativeTailscaleFixtures(): NativeTailscaleFixtures {
  const apiToken = syntheticTailscaleApiKey();
  const accessToken = syntheticTailscaleApiKey();
  const clientId = syntheticTailscaleClientId();
  const clientSecret = syntheticTailscaleClientKey();
  const authKey = syntheticTailscaleAuthKey();
  const replacementClientSecret = syntheticTailscaleClientKey();
  const leakMessage = syntheticTailscaleLeakMessage(apiToken);
  return {
    apiToken,
    accessToken,
    clientId,
    clientSecret,
    authKey,
    replacementClientSecret,
    leakMessage,
    token: (tailnet = "-") => ({
      providerId: "tailscale",
      displayName: "Tailscale",
      parameters: { tailnet },
      credentials: { api_token: apiToken },
    }),
    oauth: () => ({
      providerId: "tailscale",
      displayName: "Tailscale",
      parameters: {},
      credentials: { client_id: clientId, client_secret: clientSecret },
    }),
    exchange: {
      match: /\/oauth\/token$/,
      method: "POST",
      body: {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: 3600,
      },
    },
  };
}

export const devices = {
  match: /\/tailnet\/[^/]+\/devices\?fields=default$/,
  body: {
    devices: [
      {
        id: "12345",
        hostname: "laptop",
        addresses: ["100.64.0.1", "fd7a::1"],
        authorized: true,
      },
      { id: "n6789", hostname: "phone", addresses: [], authorized: false },
    ],
  },
};
