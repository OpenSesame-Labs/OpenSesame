import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Each test server owns its directory and removes it on close. */
export function loopbackCertificate(
  prefix: string,
  beforeWrite?: (directory: string) => void,
) {
  return createCertificate(prefix, "DNS:localhost,IP:127.0.0.1", beforeWrite);
}

export function loopbackIpCertificate(prefix: string) {
  return createCertificate(prefix, "IP:127.0.0.1");
}

function createCertificate(
  prefix: string,
  names: "DNS:localhost,IP:127.0.0.1" | "IP:127.0.0.1",
  beforeWrite?: (directory: string) => void,
) {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    beforeWrite?.(directory);
    const keyFile = join(directory, "key.pem");
    const certFile = join(directory, "cert.pem");
    const args =
      `req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=${names}`.split(
        " ",
      );
    execFileSync("openssl", [...args, "-keyout", keyFile, "-out", certFile], {
      stdio: "ignore",
      timeout: 10000,
    });
    return {
      directory,
      key: readFileSync(keyFile),
      cert: readFileSync(certFile),
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
