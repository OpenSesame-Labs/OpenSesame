import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const toPosix = (path) => path.replace(/\\/g, "/");

export function chunkName(output) {
  if (output.manualChunks instanceof Function) return output.manualChunks;
  const groups = output.codeSplitting?.groups ?? [];
  if (groups.length === 0) return null;
  return (id, api) => {
    for (const group of groups) {
      // A merge group places what no name claimed; it names nothing itself.
      if (group.entriesAware) continue;
      const test = group.test;
      if (test instanceof RegExp) {
        test.lastIndex = 0;
        if (!test.test(id)) continue;
      } else if (test instanceof Function) {
        if (!test(id, api)) continue;
      } else if (test !== undefined && !id.includes(test)) {
        continue;
      }
      const name =
        group.name instanceof Function ? group.name(id, api) : group.name;
      if (name) return name;
    }
    return undefined;
  };
}

export function installChunkName(output, name) {
  const current = Array.isArray(output.codeSplitting?.groups)
    ? output.codeSplitting
    : {};
  output.codeSplitting = {
    ...current,
    includeDependenciesRecursively: false,
    groups: [
      { name, includeDependenciesRecursively: false, minSize: 0 },
      ...(current.groups ?? []).map((group) => ({
        ...group,
        includeDependenciesRecursively: false,
        minSize: group.minSize ?? 0,
      })),
    ],
  };
  output.strictExecutionOrder = true;
  Reflect.deleteProperty(output, "manualChunks");
  Reflect.deleteProperty(output, "onlyExplicitManualChunks");
  Reflect.deleteProperty(output, "experimentalMinChunkSize");
}

const FIRST_LOAD = "first-load";

/** Every module a page runs before its first `import()`. */
function staticClosure(roots, api) {
  const seen = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(api.getModuleInfo(id)?.importedIds ?? []));
  }
  return seen;
}

/**
 * Join the small chunks the first screen always loads together.
 *
 * Rolldown cuts one chunk per set of importers, so the page opened with 159
 * scripts, each repeating its imports. `$initial` holds this to modules the
 * page runs before any `import()`: a lazy screen loads nothing it did not load
 * before. The sign-in callback pages are entries too, and small on purpose, so
 * whatever they run (`apart`) stays where Rolldown puts it. The threshold is as
 * high as it goes before one part passes the hardened largest-asset budget.
 */
export function firstLoadGroup(apart, eligible) {
  let held;
  return {
    name: (id, api) => {
      held ??= staticClosure(apart, api);
      return eligible(id) && !held.has(id) ? FIRST_LOAD : undefined;
    },
    tags: ["$initial"],
    entriesAware: true,
    entriesAwareMergeThreshold: 300_000,
    minShareCount: 2,
    priority: -1,
  };
}

/** Rolldown names each part of a merge group after every importer it has. */
export function chunkFileName({ name }) {
  const shown = name.startsWith(`${FIRST_LOAD}~`) ? FIRST_LOAD : "[name]";
  return `assets/${shown}-[hash].js`;
}

/**
 * Assets keep Vite's hashed names, except the on-device OCR model: Tesseract
 * builds its URL as `<langPath>/eng.traineddata.gz`, so the file keeps that
 * name and the hash moves to its folder (scan to fill, ADR 0234).
 */
export function assetFileName({ names = [] }) {
  return names.includes("eng.traineddata.gz")
    ? "assets/ocr-[hash]/[name][extname]"
    : "assets/[name]-[hash][extname]";
}

const CORE = "tesseract-core-simd-lstm";
const CORE_URL = new RegExp(`/tesseract\\.js-core/${CORE}\\.wasm\\.js\\?url$`);

/**
 * Tesseract's recognizer core as a script and a WebAssembly file (scan to
 * fill, ADR 0234). The app names the package's one-file core, which carries
 * the WebAssembly as text inside 3.9 MB of JavaScript. The package also ships
 * the two apart, so the build writes those instead. The script looks for its
 * WebAssembly by name, beside the worker that loads it (`assets/`), so that
 * name takes the file's hash here. Nothing else names the WebAssembly, so each
 * chunk that names the script is also given it: that is how the service worker
 * learns to keep it for use offline.
 */
export function ocrCore() {
  let core;
  return {
    name: "opensesame-tesseract-core",
    apply: "build",
    enforce: "pre",
    load(id) {
      const path = toPosix(id);
      if (!CORE_URL.test(path)) return null;
      const stem = path.slice(0, -".wasm.js?url".length);
      const wasm = readFileSync(`${stem}.wasm`);
      const hash = createHash("sha256").update(wasm).digest("hex").slice(0, 8);
      const file = `${CORE}-${hash}.wasm`;
      this.emitFile({
        type: "asset",
        fileName: `assets/${file}`,
        source: wasm,
      });
      const parts = readFileSync(`${stem}.js`, "utf8").split(`"${CORE}.wasm"`);
      if (parts.length !== 3)
        throw new Error("Tesseract's core no longer names its WebAssembly");
      const script = this.emitFile({
        type: "asset",
        name: `${CORE}.js`,
        source: parts.join(JSON.stringify(file)),
      });
      core = { script, wasm: `assets/${file}` };
      return `export default "__VITE_ASSET__${script}__"`;
    },
    generateBundle: {
      order: "pre",
      handler(_options, bundle) {
        if (!core) return;
        const script = this.getFileName(core.script);
        const owners = Object.values(bundle)
          .map((output) => output.viteMetadata?.importedAssets)
          .filter((assets) => assets?.has(script));
        if (owners.length === 0)
          throw new Error("No chunk names Tesseract's core");
        for (const assets of owners) assets.add(core.wasm);
      },
    },
  };
}

/** The build's output file names, chunks and assets together. */
export const outputFileNames = {
  chunkFileNames: chunkFileName,
  assetFileNames: assetFileName,
};

/**
 * Which modules the capability partition may move.
 *
 * Only a capability's own module directory, `src/modules/<capability-id>/`.
 * Those files are reached exclusively through the generated module table's
 * dynamic imports, so a chunk built from them is a leaf: the loader fetches
 * it when the plan and the lease say so, and nothing static points into it.
 *
 * Every other optional file stays on Rollup's own chunking, and that is not
 * a concession — it is the condition for the build working at all. Optional
 * source outside the module directories imports across capability lines
 * (a section reaches a shared list, which reaches another section), so
 * partitioning it by capability cut those cycles across chunk boundaries:
 * 53 chunks with 55 cyclic static imports, in which `cap-agents.webmcp`
 * evaluated React Router's `createContext` before the chunk holding React
 * had run. The production page threw on load and rendered nothing —
 * `verify:static` could not find the wordmark. Rollup's default chunking is
 * acyclic by construction, and a module only one capability reaches still
 * lands in a chunk only that capability loads.
 *
 * This is chunk layout, not exclusion: what a hardened build actually drops
 * is decided by the profile before bundling, and proved by the reachability
 * gate over the emitted graph. Neither reads this function.
 */
export function partitionable(id) {
  if (id.startsWith("\0")) return false;
  if (/\.(css|scss|sass|less|styl)(\?|$)/.test(id)) return false;
  return toPosix(id).includes("/src/modules/");
}

/**
 * First-party code the first-load group may move. Packages keep the chunks
 * their own rules give them, and the ports module keeps the file name the
 * 1Password runtime is checked against (`onepassword-wasm-assets.mjs`).
 */
export function mergeable(id) {
  const path = toPosix(id);
  return (
    !id.startsWith("\0") &&
    !partitionable(id) &&
    !/\/node_modules\/|\?|\.(?:css|json)$|\/app-core\/src\/ports\.ts$/.test(
      path,
    )
  );
}
