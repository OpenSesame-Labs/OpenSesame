import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serialize } from "node:v8";
import { isFunction, isString } from "../../../scripts/lib/json-boundary.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");

// Opt in only with a private, trusted local cache. Never consume PR-supplied
// entries in a deployment. Cache only the pure minifier, not the build gates.
export function terserCache(directory) {
  if (!directory) return false;
  let hits = 0;
  let misses = 0;
  return {
    name: "opensesame-terser-cache",
    apply: "build",
    async configResolved(config) {
      const plugin = config.plugins.find((item) => item.name === "vite:terser");
      if (!isFunction(plugin?.renderChunk) || config.build.minify !== "terser")
        return;
      const options = config.build.terserOptions;
      if (options.nameCache || config.build.sourcemap || config.build.lib)
        return;
      const lock = await readFile(join(config.root, "../../package-lock.json"));
      const namespace = digest(
        serialize([process.version, digest(lock), options]),
      );
      const path = join(directory, namespace);
      await mkdir(path, { recursive: true, mode: 0o700 });
      const render = plugin.renderChunk;
      plugin.renderChunk = async function (code, chunk, output, ...rest) {
        if (output.sourcemap)
          return render.call(this, code, chunk, output, ...rest);
        const key = digest(serialize([output.format, code]));
        const file = join(path, key);
        try {
          const entry = JSON.parse(await readFile(file, "utf8"));
          if (
            isString(entry?.code) &&
            digest(key + entry.code) === entry.checksum
          ) {
            hits++;
            return { code: entry.code, map: undefined };
          }
        } catch (error) {
          if (error.code !== "ENOENT" && !(error instanceof SyntaxError))
            throw error;
        }
        misses++;
        const result = await render.call(this, code, chunk, output, ...rest);
        if (isString(result?.code) && result.map == null) {
          const tmp = `${file}.${randomUUID()}`;
          await writeFile(
            tmp,
            JSON.stringify({
              code: result.code,
              checksum: digest(key + result.code),
            }),
            { flag: "wx", mode: 0o600 },
          );
          await rename(tmp, file);
        }
        return result;
      };
    },
    closeBundle() {
      console.log(`[terser-cache] ${hits} hits, ${misses} misses`);
    },
  };
}
