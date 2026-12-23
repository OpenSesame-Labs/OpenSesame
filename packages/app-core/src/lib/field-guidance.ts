/**
 * Help and placeholders for a connector configuration field.
 *
 * The vault-key sheets draw AWS and Google Cloud KMS fields while
 * Connections is off, so this text cannot live in the module that
 * capability owns.
 */
import type { ConfigurationField } from "./connections.js";

type FieldGuidance = { help: string; placeholder: string };

const FIELD_GUIDANCE = new Map<string, FieldGuidance>(
  Object.entries({
    recipients: {
      help: "One or more age recipients, such as age1… or an SSH public key. Secrets are encrypted so only these recipients can decrypt them.",
      placeholder: "age1… or ssh-ed25519 …",
    },
    identity: {
      help: "The private age identity that matches a recipient. Paste it once; OpenSesame seals it immediately.",
      placeholder: "AGE-SECRET-KEY-…",
    },
    credential_id: {
      help: "The credential identifier for this WebAuthn / passkey protector. Prefer enrolling under Keys to this vault rather than as a connector.",
      placeholder: "Credential ID",
    },
    recipient: {
      help: "The public recipient produced for this YubiKey. It is safe to identify the key; the private key stays on the device.",
      placeholder: "age1yubikey…",
    },
    slot: {
      help: "The YubiKey PIV slot holding the key. Leave blank to use the provider default.",
      placeholder: "9a",
    },
    pin: {
      help: "The device PIN, only when your key requires one for this operation.",
      placeholder: "Paste PIN once",
    },
    region: {
      help: "The provider region containing the resource, for example us-east-1.",
      placeholder: "us-east-1",
    },
    access_key_id: {
      help: "An access-key ID for a dedicated, least-privilege service identity.",
      placeholder: "AKIA…",
    },
    secret_access_key: {
      help: "The matching secret access key. OpenSesame seals it and never returns it to the browser.",
      placeholder: "Paste secret access key once",
    },
    session_token: {
      help: "A temporary session token when the credential was issued by STS or a password-manager login. Leave blank for long-lived credentials.",
      placeholder: "Optional temporary token",
    },
    endpoint: {
      help: "The full service or vault URL shown in the provider console.",
      placeholder: "https://example.vault.azure.net",
    },
    api_key_header: {
      help: "The request header configured by the Better Auth API Key plugin. Its default is x-api-key.",
      placeholder: "x-api-key",
    },
    config_id: {
      help: "The Better Auth API Key plugin configuration ID. Keep default unless the server defines multiple key configurations.",
      placeholder: "default",
    },
    domain: {
      help: "Your Auth0 tenant or custom domain without a path. OpenSesame derives the Management API audience from it when Audience is blank.",
      placeholder: "tenant.us.auth0.com",
    },
    audience: {
      help: "The Auth0 API identifier. Leave blank to use https://<tenant-domain>/api/v2/ for the Management API.",
      placeholder: "Derived from tenant domain",
    },
    tenant_id: {
      help: "The directory or tenant ID that owns the application registration.",
      placeholder: "00000000-0000-0000-0000-000000000000",
    },
    client_id: {
      help: "The application or client ID from the provider app registration.",
      placeholder: "Application client ID",
    },
    client_secret: {
      help: "The client secret value, not its name or secret ID. It is sealed immediately.",
      placeholder: "Paste client secret value once",
    },
    project_id: {
      help: "The cloud project that owns the secret or service account.",
      placeholder: "my-project-id",
    },
    service_account_json: {
      help: "The complete service-account JSON credential with only the permissions this connection needs.",
      placeholder: "Paste service-account JSON once",
    },
    service_account_token: {
      help: "A dedicated 1Password service-account token with access only to the vaults this connection needs.",
      placeholder: "Paste service-account token once",
    },
    access_token: {
      help: "A provider access token scoped to the organization or project this connection should use.",
      placeholder: "Paste access token once",
    },
    organization_id: {
      help: "The provider organization identifier. Leave blank when the access token already selects it.",
      placeholder: "Optional organization ID",
    },
    token: {
      help: "A restricted provider token created for this connection. OpenSesame seals it immediately.",
      placeholder: "Paste token once",
    },
    host: {
      help: "The self-hosted service address. Leave blank to use the provider's hosted default.",
      placeholder: "https://secrets.example.com",
    },
    server_url: {
      help: "Your Bitwarden or Vaultwarden server URL. Leave blank for Bitwarden Cloud.",
      placeholder: "https://vault.example.com",
    },
    vault: {
      help: "The vault name or identifier to use by default. Leave blank to choose it per secret reference.",
      placeholder: "Engineering",
    },
    service: {
      help: "The service name used to namespace entries in the operating-system keychain.",
      placeholder: "opensesame",
    },
    database_path: {
      help: "An absolute path on this machine to the KeePass .kdbx database.",
      placeholder: "/home/user/secrets.kdbx",
    },
    password: {
      help: "The database password. OpenSesame seals it and never returns it to the browser.",
      placeholder: "Paste database password once",
    },
    store_dir: {
      help: "An absolute path on this machine to the password-store directory.",
      placeholder: "/home/user/.password-store",
    },
    remote_url: {
      help: "HTTPS or SSH clone URL for any git forge or bare host.",
      placeholder: "https://git.example.com/org/store.git",
    },
    auth_mode: {
      help: "How OpenSesame authenticates: https_token, https_basic, ssh_key, or ssh_agent.",
      placeholder: "https_token",
    },
    ssh_private_key: {
      help: "OpenSSH private key for this remote. Sealed immediately.",
      placeholder: "-----BEGIN OPENSSH PRIVATE KEY-----",
    },
    ssh_passphrase: {
      help: "Optional passphrase for the sealed SSH private key.",
      placeholder: "Passphrase if the key has one",
    },
    namespace: {
      help: "An optional namespace that keeps this connection's entries separate from others.",
      placeholder: "team-name",
    },
    location: {
      help: "The path or remote location where encrypted values are stored.",
      placeholder: "/absolute/path or provider location",
    },
    key: {
      help: "The encryption key used for this location. Paste it once; it is sealed immediately.",
      placeholder: "Paste encryption key once",
    },
    address: {
      help: "The full HTTPS address of the Vault or OpenBao server.",
      placeholder: "https://vault.example.com",
    },
    base_url: {
      help: "The full HTTPS base URL of your provider instance, including any API mount path.",
      placeholder: "https://service.example.com/api",
    },
    api_key: {
      help: "A restricted API key created for this connection. It is sealed immediately.",
      placeholder: "Paste API key once",
    },
  }),
);

export function fieldGuidance(field: ConfigurationField): FieldGuidance {
  if (field.required && field.name === "session_token") {
    return {
      help: "The session token required by this provider. Paste it once; OpenSesame seals it immediately.",
      placeholder: "Paste session token once",
    };
  }
  if (field.required && field.name === "namespace") {
    return {
      help: "The namespace used to keep this connection's entries separate from others.",
      placeholder: "team-name",
    };
  }
  if (!field.required) {
    const delegated = new Map<string, FieldGuidance>(
      Object.entries({
        region: {
          help: "Leave blank to use the region from this machine’s AWS profile, environment, container, or instance identity.",
          placeholder: "Auto-detect on this device",
        },
        access_key_id: {
          help: "Leave blank to use this machine’s AWS default credential chain. Supply this only with a matching secret access key.",
          placeholder: "Use this device’s identity",
        },
        secret_access_key: {
          help: "Leave blank to use this machine’s AWS default credential chain. A manual override is sealed immediately.",
          placeholder: "Use this device’s identity",
        },
        tenant_id: {
          help: "Leave blank to let Azure DefaultAzureCredential select this machine’s tenant. Override only for a service principal.",
          placeholder: "Auto-detect on this device",
        },
        client_id: {
          help: "Leave blank to use this machine’s managed identity or signed-in Azure CLI session.",
          placeholder: "Use this device’s identity",
        },
        client_secret: {
          help: "Leave blank to use delegated Azure credentials. A service-principal secret override is sealed immediately.",
          placeholder: "Use this device’s identity",
        },
        project_id: {
          help: "Leave blank to use the project discovered by Google Application Default Credentials.",
          placeholder: "Auto-detect on this device",
        },
        service_account_json: {
          help: "Leave blank to use Google Application Default Credentials from this machine. A JSON override is sealed immediately.",
          placeholder: "Use this device’s identity",
        },
        service_account_token: {
          help: "Leave blank to reuse the signed-in 1Password CLI session on this device. A service-account override is sealed immediately.",
          placeholder: "Use this device’s session",
        },
        session_token: {
          help: "Leave blank to reuse the unlocked Bitwarden CLI session on this device. A session-token override is sealed immediately.",
          placeholder: "Use this device’s session",
        },
      }),
    );
    const guidance = delegated.get(field.name);
    if (guidance) return guidance;
  }
  return (
    FIELD_GUIDANCE.get(field.name) ?? {
      help: `Enter the ${field.label.toLowerCase()} described in the provider setup guide.`,
      placeholder: field.secret
        ? `Paste ${field.label.toLowerCase()} once`
        : field.label,
    }
  );
}
