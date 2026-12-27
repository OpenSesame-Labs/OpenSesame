const HEADER = `opensesame-id — OpenSesame identity CLI (alias: opensesame-identity)

Usage: opensesame-id <command> [options]
       opensesame-id <command> --help
`;

const COMMANDS = new Map([
  [
    "version",
    `  version, --version, -v       Print the published package version`,
  ],
  [
    "security",
    `  security canary serve --pairing <file> --state <directory>
                               Run the owner-paired loopback canary receiver`,
  ],
  ["find", `  find <query...> [--vault <vault>] [--account <account>]`],
  ["inventory", `  inventory                   List metadata without values`],
  [
    "audit",
    `  audit                       Check organization without printing values`,
  ],
  [
    "create",
    `  create api-credential --title <title> --vault <vault> --stdin|--clipboard`,
  ],
  [
    "password",
    `  password <item> --vault <vault> --stdin|--clipboard [--apply]`,
  ],
  [
    "reveal",
    `  reveal <op://reference|os://reference> --reveal [--desktop]
                               Human-only plaintext (TTY, no agent context)`,
  ],
  [
    "run",
    `  run [--desktop] [--env NAME=<ref>...] [--mount NAME=<ref>...]
      [--grant <run-grant-id>] -- <command...>
      Supply at least one --env or --mount. Use op:// or os://vault/item/field.
      --mount sets NAME to the path of a private temporary file.
      --agent-proxy --paths NAME=/p --methods NAME=GET requires the native
      CLI and plugin. This client refuses proxy mode.`,
  ],
  [
    "env",
    `  env write <file> <NAME=op://reference...>
  env run <file> -- <command...>`,
  ],
  ["service-account", `  service-account setup|connect|status|recover|forget`],
  ["request", `  request <https-url> --secret <op://reference> [--lease <id>]`],
  [
    "lease",
    `  lease approve <https-url> --secret <ref> --desktop
      [--expires-in 10m] [--uses 1]
  lease approve-run --env NAME=<ref>... [--mount NAME=<ref>...] --desktop
      [--agent-proxy --paths NAME=/p --methods NAME=GET]
      [--expires-in 10m] [--uses 1]
      Use run --grant <id> with the same references and options.
  lease list|status <id>|revoke <id>|run-list|run-status <id>|run-revoke <id>`,
  ],
  [
    "doctor",
    `  doctor                      Inspect provider setup without authentication`,
  ],
  [
    "login",
    `  login [--device|--loopback|--no-browser|--anonymous] [--qr|--no-qr]
                  Device login is the default. QR codes are on for terminals.
                  --anonymous (alias --guest) starts a provisional guest.
                  Link an identity later to keep the same principal id.`,
  ],
  [
    "auth",
    `  auth status                 Check whether the current session is authenticated`,
  ],
  [
    "logout",
    `  logout                      End the session and clear local sign-in state`,
  ],
  ["whoami", `  whoami                      Show the signed-in identity`],
  ["project", `  project create --temporary [--name <name>]`],
  [
    "claim",
    `  claim poll <claimId>         Set OPENSESAME_CLAIM_TOKEN outside shell history`,
  ],
  ["agent", `  agent init --anonymous [--name <name>]`],
  [
    "host",
    `  host health [--host <url>]   Host API (:8787) via api-client
  host discover [--host <url>] Host PRM / readiness discovery`,
  ],
  [
    "password-reset",
    `  password-reset configure --config <file> --origin <url> --recipe <file>
      --transport cdp|extension|proxy --runtime bundled:local
      For an external --runtime <file>, also supply
      --runtime-resource <url> --model <id> --model-base-url <url>
      --model-key-env <name> --browser <path>
  password-reset run --config <file> [--item <id>]
  password-reset resume|reconcile --config <file> --run-id <id>`,
  ],
  [
    "vault",
    `  vault verify <file>          Open a vault export or offline backup
                               (master password from the terminal only)
  vault ls <file>              List that file: path and kind, never values
  vault new <kind> --name <n> [--username <name>]
                               Create an account, secret, note, or card
  vault list                   List the local vault: id, kind, and name
  vault canary pairing|inspect|enroll|remove|export
      --receiver <loopback-url> --service-id <id> --origin <url> --port <port>
      For remove or export, include the artifact ID after the action.
      For enroll, add --label <label> --owner-consent
      --artifact-kind mcp-config|connection-reference [--retention-days 1..90]
      Write output to a new file with --out <file>.
  vault retired inspect|enroll|remove|clear-stale|clear-events
      [--primary password|pin] [--factor totp|email|sms|recovery]
      For remove, include the credential ID after the action.
      Enroll with --response reject|synthetic_decoy [--retention-days 1..90].
      Authenticate at the terminal each time.
  vault import <file>          Merge a sealed export into the local vault
  vault export [--out <file>]  Write a sealed export of the local vault
  vault set|edit <item>        Change --name, --username, or --secret
  vault copy <item> [--field secret|rest|username]
                               Copy a field to the clipboard, never print it
  vault share <item>           Share a secret once; prints the link and code
  vault sync [--pair <code>]   Sync with a tailnet drive (ADR 0144); with no
                               vault here, set it up from the drive first`,
  ],
  [
    "session",
    `  session [<link>] list        Join a live session as a device (ADR 0196), wait
                               for the host's approval, list what it granted
  session [<link>] invoke <connection> <operation> [--input key=value]...
                               Use one granted connection through the host's tab
                               options: --code CODE, --name LABEL, --connection
                               ID (a hint), --timeout SECONDS (default 900)
                               The link and code are bearers: set
                               OPENSESAME_LIVE_LINK / OPENSESAME_LIVE_CODE`,
  ],
  [
    "mcp",
    `  mcp host|client              Serve MCP tools over stdio. For host HTTP, set
                               OPENSESAME_MCP_TRANSPORT=http`,
  ],
]);

const GLOBAL = `Global:
  --json          Machine-readable output (secrets redacted)
  --issuer <url>  OIDC issuer (OPENSESAME_ISSUER or http://127.0.0.1:8788)
  --api <url>     Identity control plane API base
  --client-id <id>  OIDC client (default opensesame-cli)
`;

export function helpText(topic?: string): string {
  const section = topic && COMMANDS.get(topic);
  const commands = section || [...COMMANDS.values()].join("\n");
  const options = topic === "mcp" ? "" : `\n${GLOBAL}`;
  return `${HEADER}\nCommands:\n${commands}\n${options}`;
}

export type HelpRequest = { name: "help"; topic?: string };

/** Resolve help without loading command implementations or reading state.
 * Options after -- belong to the child process of run or env run. */
export function helpRequest(argv: readonly string[]): HelpRequest | undefined {
  const separator = argv.indexOf("--");
  const args = separator < 0 ? argv : argv.slice(0, separator);
  const explicit = args.includes("--help") || args.includes("-h");
  if (argv.length && !explicit && args[0] !== "help") return undefined;
  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    if (word === "--client-id" || word === "--issuer" || word === "--api") {
      index++;
      continue;
    }
    if (!word || word.startsWith("-") || word === "help") continue;
    if (COMMANDS.has(word)) return { name: "help", topic: word };
    break;
  }
  return { name: "help" };
}
