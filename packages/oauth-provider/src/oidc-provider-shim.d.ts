/**
 * Minimal ambient types for panva/oidc-provider (ESM, no bundled .d.ts).
 * Only the surface OpenSesame configures is declared.
 */
declare module "oidc-provider" {
  import type { BoundaryValue, JsonObject } from "@opensesame/os-domain";

  export type KoaContext = BoundaryValue;

  export type ClientMetadata = {
    client_id: string;
    client_name?: string;
    client_secret?: string;
    redirect_uris?: string[];
    grant_types?: string[];
    response_types?: string[];
    token_endpoint_auth_method?: string;
    subject_type?: "public" | "pairwise";
    sector_identifier_uri?: string;
    scope?: string;
    application_type?: "web" | "native";
    jwks?: { keys: JsonObject[] };
    tls_client_auth_san_dns?: string;
    tls_client_auth_san_uri?: string;
    tls_client_certificate_bound_access_tokens?: boolean;
  };

  export type AdapterPayload = JsonObject & {
    grantId?: string;
    userCode?: string;
    uid?: string;
    consumed?: number;
  };

  export interface Adapter {
    upsert(
      id: string,
      payload: AdapterPayload,
      expiresIn?: number,
    ): Promise<void>;
    find(id: string): Promise<AdapterPayload | undefined>;
    findByUserCode?(userCode: string): Promise<AdapterPayload | undefined>;
    findByUid?(uid: string): Promise<AdapterPayload | undefined>;
    destroy(id: string): Promise<void>;
    revokeByGrantId?(grantId: string): Promise<void>;
    consume?(id: string): Promise<void>;
  }

  export type AdapterConstructor = new (name: string) => Adapter;

  export type Configuration = {
    fetchResponseBodyLimits?: {
      "client_id metadata document"?: number;
      jwks_uri?: number;
      sector_identifier_uri?: number;
    };
    adapter?: AdapterConstructor;
    clients?: ClientMetadata[];
    cookies?: JsonObject;
    features?: BoundaryValue;
    jwks?: { keys: JsonObject[] };
    pkce?: {
      required?: (ctx: KoaContext, client: BoundaryValue) => boolean;
    };
    subjectTypes?: Array<"public" | "pairwise">;
    pairwiseIdentifier?: (
      ctx: KoaContext,
      accountId: string,
      client: {
        clientId?: string;
        sectorIdentifier?: string;
        [k: string]: import("@opensesame/os-domain").JsonValue | undefined;
      },
    ) => Promise<string> | string;
    findAccount?: (
      ctx: KoaContext,
      id: string,
    ) => Promise<
      | {
          accountId: string;
          claims: (
            use: string,
            scope: string,
          ) => Promise<JsonObject> | JsonObject;
        }
      | undefined
    >;
    /**
     * Additional authorization/PAR/device/CIBA request parameters that reach
     * `ctx.oidc.params` and the interaction session (oidc-provider 9.x).
     * Accepts an iterable of names, or an object mapping each name to a
     * validator called as `(ctx, value, client)` — `null`/`undefined` registers
     * the name without validation.
     */
    extraParams?:
      | string[]
      | Record<
          string,
          | ((
              ctx: KoaContext,
              value: string | undefined,
              client: BoundaryValue,
            ) => void | Promise<void>)
          | null
        >;
    /** Seconds, or a function of the request, artifact and client (`lifetimes.ts`). */
    ttl?: Record<
      string,
      | number
      | ((ctx: KoaContext, artifact: KoaContext, client: KoaContext) => number)
    >;
    /** Static additions merged into the discovery document. */
    discovery?: JsonObject;
    clientAuthMethods?: string[];
    routes?: Record<string, string>;
    scopes?: string[];
    claims?: JsonObject;
    interactions?: JsonObject;
    extraClientMetadata?: {
      properties?: string[];
      validator?: (
        ctx: KoaContext,
        key: string,
        value: BoundaryValue,
        metadata: BoundaryValue,
      ) => void;
    };
    /** Draws an error for the browser (`pages.ts`). */
    renderError?: (
      ctx: KoaContext,
      out: Readonly<Record<string, string | undefined>>,
      error: Error,
    ) => Promise<void>;
    assertJwtClientAuthClaimsAndHeader?: (
      ctx: KoaContext,
      claims: JsonObject,
      header: JsonObject,
      client: BoundaryValue,
    ) => void | Promise<void>;
  };

  export class Provider {
    constructor(issuer: string, configuration?: Configuration);
    /** A Node request listener, mounted beside the product's own routes. */
    callback(): (
      req: import("node:http").IncomingMessage,
      res: import("node:http").ServerResponse,
    ) => void;
    InitialAccessToken: new (
      payload: JsonObject,
    ) => {
      save(): Promise<string>;
    };
    Client: {
      find(id: string): Promise<BoundaryValue>;
    };
  }

  type OidcErrorConstructor = new (message?: string) => Error;

  export const errors: Record<string, OidcErrorConstructor | undefined> & {
    InvalidTarget: OidcErrorConstructor;
    InvalidRequest: OidcErrorConstructor;
    InvalidClient: OidcErrorConstructor;
    InvalidClientAuth: OidcErrorConstructor;
  };
  export default Provider;
}
