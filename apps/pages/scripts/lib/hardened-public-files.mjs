import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { publicPathTarget } from "./capability-distribution.mjs";

const HOSTED_FILE = /static-auth\/\d+\.\d+\.\d+\//;

/**
 * Keep the sign-in SDK release this build links to and drop the earlier ones.
 * The public site keeps every release it has published, because sites pin them
 * by hash (ADR 0096). A hardened build is one private origin's: it never
 * published those files and nothing in it links to them.
 */
function keepCurrentSdk(dist) {
  const root = join(dist, "static-auth");
  const record = join(root, "manifest.json");
  if (!existsSync(record)) return;
  const manifest = JSON.parse(readFileSync(record, "utf8"));
  const current = `static-auth/${manifest.version}/`;
  if (!existsSync(join(dist, current)))
    throw new Error(`[capability-compose] no SDK release at ${current}`);
  for (const entry of readdirSync(root, { withFileTypes: true }))
    if (entry.isDirectory() && entry.name !== manifest.version)
      rmSync(join(root, entry.name), { recursive: true });
  const artifacts = manifest.artifacts.filter(
    ({ path }) => !HOSTED_FILE.test(path) || path.includes(current),
  );
  writeFileSync(
    record,
    `${JSON.stringify({ ...manifest, artifacts }, null, 2)}\n`,
  );
}

/** Remove the public files a hardened build must not carry. */
export function pruneHardenedFiles(state, dist) {
  for (const file of state.publicFiles)
    if (state.isExcluded(file.capability))
      rmSync(join(dist, publicPathTarget(file.path)), {
        force: true,
        recursive: true,
      });
  keepCurrentSdk(dist);
}
