import { spawn } from "node:child_process";

/** The tailnet sync verifier's throwaway drive daemon, owned by its caller. */
export function startSyncDrive({ binary, port, operator, origin, slots }) {
  const daemon = spawn(
    binary,
    ["daemon", "run", "--listen", `127.0.0.1:${port}`],
    {
      env: {
        ...process.env,
        OPENSESAME_OPERATOR_TOKEN: operator,
        OPENSESAME_CORS_ORIGINS: origin,
        OPENSESAME_VAULT_DRIVE_DIR: slots,
        OPENSESAME_DAEMON_NETWORK_BRIDGE: "0",
        OPENSESAME_ENV: "development",
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  // A run that dies before its own cleanup must not leave the port taken.
  process.once("exit", () => daemon.kill("SIGKILL"));
  return daemon;
}

/** Wait for this daemon, not for another one that already holds the port. */
export async function driveReady(daemon, drive, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // The pause comes first: a daemon refused its port has stopped by then.
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (daemon.exitCode !== null || daemon.signalCode !== null)
      throw new Error("the drive daemon stopped; is its port already in use?");
    const healthy = await fetch(`${drive}/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) return;
  }
  throw new Error("timed out waiting for the drive");
}
