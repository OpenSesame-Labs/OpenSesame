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
      help: "Enter each recipient’s age or SSH public key. Only these recipients can read the secrets.",
      placeholder: "age1… or ssh-ed25519 …",
    },
    identity: {
      help: "Paste the matching private age key once. It’s encrypted immediately.",
      placeholder: "AGE-SECRET-KEY-…",
    },
    credential_id: {
      help: "The ID for this passkey. To add a passkey, open Keys to this vault.",
      placeholder: "Credential ID",
    },
    recipient: {
      help: "Enter your YubiKey’s public address. The private key stays on the device.",
      placeholder: "age1yubikey…",
    },
    slot: {
      help: "Leave blank for the default YubiKey slot.",
      placeholder: "9a",
    },
    pin: {
      help: "Enter your device PIN only if prompted.",
      placeholder: "Paste PIN once",
    },
    region: {
      help: "The provider region containing the resource, for example us-east-1.",
      placeholder: "us-east-1",
    },
    access_key_id: {
      help: "Use a separate access key with only the permissions you need.",
      placeholder: "AKIA…",
    },
    secret_access_key: {
      help: "Paste the matching secret key. You won’t see it again.",
      placeholder: "Paste secret access key once",
    },
    session_token: {
      help: "Enter a token only for a temporary login.",
      placeholder: "Optional temporary token",
    },
    endpoint: {
      help: "The full service or vault URL shown in the provider console.",
      placeholder: "https://example.vault.azure.net",
    },
    api_key_header: {
      help: "Use x-api-key unless your server specifies another header.",
      placeholder: "x-api-key",
    },
    config_id: {
      help: "Keep the default unless your server uses multiple key configurations.",
      placeholder: "default",
    },
    domain: {
      help: "Enter your Auth0 domain without a path. Leave Audience blank for the Management API.",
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
      help: "Paste the secret value, not its name or ID.",
      placeholder: "Paste client secret value once",
    },
    project_id: {
      help: "The cloud project that owns the secret or service account.",
      placeholder: "my-project-id",
    },
    service_account_json: {
      help: "Paste the service account JSON key. Limit access to what this connection needs.",
      placeholder: "Paste service-account JSON once",
    },
    service_account_token: {
      help: "A dedicated 1Password service-account token with access only to the vaults this connection needs.",
      placeholder: "Paste service-account token once",
    },
    access_token: {
      help: "Limit this token to the organization or project you need.",
      placeholder: "Paste access token once",
    },
    organization_id: {
      help: "The provider organization identifier. Leave blank when the access token already selects it.",
      placeholder: "Optional organization ID",
    },
    token: {
      help: "Create a restricted token for this connection.",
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
      help: "Choose a default vault or leave blank to choose one each time.",
      placeholder: "Engineering",
    },
    service: {
      help: "The name used to group these entries in your device’s keychain.",
      placeholder: "opensesame",
    },
    database_path: {
      help: "Full path to the KeePass .kdbx file on this device.",
      placeholder: "/home/user/secrets.kdbx",
    },
    password: {
      help: "Enter the database password. You won’t see it again.",
      placeholder: "Paste database password once",
    },
    store_dir: {
      help: "Full path to the password-store folder on this device.",
      placeholder: "/home/user/.password-store",
    },
    remote_url: {
      help: "Copy the HTTPS or SSH clone address for your repository.",
      placeholder: "https://git.example.com/org/store.git",
    },
    auth_mode: {
      help: "Choose how to sign in to your repository.",
      placeholder: "https_token",
    },
    ssh_private_key: {
      help: "Paste the private SSH key for this repository. It’s encrypted immediately.",
      placeholder: "-----BEGIN OPENSSH PRIVATE KEY-----",
    },
    ssh_passphrase: {
      help: "Optional passphrase for the sealed SSH private key.",
      placeholder: "Passphrase if the key has one",
    },
    namespace: {
      help: "Optional name to keep these entries separate.",
      placeholder: "team-name",
    },
    location: {
      help: "The path or remote location where encrypted values are stored.",
      placeholder: "/absolute/path or provider location",
    },
    key: {
      help: "Paste this location’s encryption key once. It’s encrypted immediately.",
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
      help: "Create a restricted API key for this connection.",
      placeholder: "Paste API key once",
    },
  }),
);

export function fieldGuidance(field: ConfigurationField): FieldGuidance {
  if (field.required && field.name === "session_token") {
    return {
      help: "Paste the session token from your provider. It’s encrypted immediately.",
      placeholder: "Paste session token once",
    };
  }
  if (field.required && field.name === "namespace") {
    return {
      help: "A name to keep this connection’s entries separate.",
      placeholder: "team-name",
    };
  }
  if (!field.required) {
    const delegated = new Map<string, FieldGuidance>(
      Object.entries({
        region: {
          help: "Leave blank to use the AWS region on this device.",
          placeholder: "Auto-detect on this device",
        },
        access_key_id: {
          help: "Leave blank to use your AWS settings. Otherwise enter the matching secret key too.",
          placeholder: "Use this device’s identity",
        },
        secret_access_key: {
          help: "Leave blank to use your AWS settings. Any key you enter is encrypted immediately.",
          placeholder: "Use this device’s identity",
        },
        tenant_id: {
          help: "Leave blank to use the Azure directory on this device.",
          placeholder: "Auto-detect on this device",
        },
        client_id: {
          help: "Leave blank to use your current Azure sign-in or managed identity.",
          placeholder: "Use this device’s identity",
        },
        client_secret: {
          help: "Leave blank to use your Azure sign-in. Any secret you enter is encrypted immediately.",
          placeholder: "Use this device’s identity",
        },
        project_id: {
          help: "Leave blank to use your default Google Cloud project.",
          placeholder: "Auto-detect on this device",
        },
        service_account_json: {
          help: "Leave blank to use Google Cloud access on this device. Any key you enter is encrypted immediately.",
          placeholder: "Use this device’s identity",
        },
        service_account_token: {
          help: "Leave blank to use your current 1Password CLI session. Any key you enter is encrypted immediately.",
          placeholder: "Use this device’s session",
        },
        session_token: {
          help: "Leave blank to use your unlocked Bitwarden CLI session. Any token you enter is encrypted immediately.",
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
