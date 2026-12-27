// Runs from a fresh npm prefix. Start the installed bin with no registry or
// checkout environment, then compare its HTTP response to the staged bytes.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const server = spawn(process.execPath, ["node_modules/.bin/opensesame-pages"], {
  env: { HOME: process.env.HOME, HOST: "127.0.0.1", PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
  timeout: 15000,
  killSignal: "SIGKILL",
});
try {
  const lines = createInterface({ input: server.stdout });
  const { value } = await lines[Symbol.asyncIterator]().next();
  const port = /^OpenSesame Pages PWA at http:\/\/127\.0\.0\.1:(\d+)\//u.exec(
    value,
  )?.[1];
  if (!port || Number(port) === 0)
    throw new Error("Installed Pages server did not start");
  const response = await fetch(`http://127.0.0.1:${port}/`, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  const expected = readFileSync(process.argv[2]);
  if (
    response.status !== 200 ||
    !response.headers.get("content-type")?.startsWith("text/html") ||
    !expected.length ||
    !expected.equals(Buffer.from(await response.arrayBuffer()))
  ) {
    throw new Error("Installed Pages server did not serve the staged index");
  }
} finally {
  server.kill("SIGKILL");
}
