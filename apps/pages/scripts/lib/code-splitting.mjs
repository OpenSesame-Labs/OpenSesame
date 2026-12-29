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

/** Fetch the gate’s static imports together once the plan has resolved.
 * Leave other lazy routes out of the entry's preload table. */
export function preloadGate(url, dependencies, { hostType }) {
  return hostType === "html" || /(?:^|\/)app-root-[^/]+\.js$/.test(url)
    ? dependencies
    : [];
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
 * whatever they run (`apart`) stays where Rolldown puts it.
 *
 * The threshold is the size under which a part is joined to the next: large
 * enough to leave two or three, because each part repeats the names it passes
 * to the others and compresses on its own.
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

/** Combine only dependencies already used by the same entry documents.
 * A callback must never inherit the rest of the main page. */
export function sharedEntryGroup(main, callbacks, eligible) {
  let entries;
  return {
    name: (id, api) => {
      if (!main || !eligible(id)) return;
      if (!entries) {
        const initial = staticClosure([main], api);
        // Worker entries and the SAML return are emitted separately from
        // the HTML inputs. Never move a dependency shared with them.
        const documents = new Set([main, ...callbacks]);
        const ancestors = new Set(initial);
        const separate = [];
        for (const id of ancestors) {
          const info = api.getModuleInfo(id);
          if (info?.isEntry && !documents.has(id)) separate.push(id);
          for (const parent of info?.importers ?? []) ancestors.add(parent);
        }
        for (const id of staticClosure(separate, api)) initial.delete(id);
        entries = new Map();
        callbacks.forEach((root, index) => {
          for (const dep of staticClosure([root], api)) {
            if (initial.has(dep))
              entries.set(dep, `${entries.get(dep) ?? "entry"}-${index}`);
          }
        });
      }
      return entries.get(id);
    },
    tags: ["$initial"],
    entriesAware: true,
    entriesAwareMergeThreshold: 300_000,
    minShareCount: 2,
    priority: -3,
  };
}

/** The gate arrives after boot. Merge only its shared static dependencies,
 * leaving the entry documents and their dependencies in their own groups. */
export function gateGroup(root, entries, eligible, name = "gate") {
  let shared;
  return {
    name: (id, api) => {
      if (!shared) {
        shared = staticClosure([root], api);
        shared.delete(root);
        for (const early of staticClosure(entries, api)) shared.delete(early);
      }
      return shared.has(id) && eligible(id) ? name : undefined;
    },
    entriesAware: true,
    entriesAwareMergeThreshold: 300_000,
    minShareCount: 2,
    priority: -2,
  };
}

/** Rolldown names each part of a merge group after every importer it has. */
export function chunkFileName({ name }) {
  const shown =
    [FIRST_LOAD, "gate"].find((prefix) => name.startsWith(`${prefix}~`)) ??
    (name.includes("~") ? "shared" : "[name]");
  return `assets/${shown}-[hash].js`;
}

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

/** How long a lazy file that did not arrive is left before it is asked for again. */
const LAZY_RETRY_MS = [250, 1000];
const LAZY_IMPORT = "return baseModule().catch(handlePreloadError)";

/**
 * Ask again for a lazy file before calling the page out of date.
 *
 * Vite reports the first failed `import()` as `vite:preloadError`, and the app
 * answers that by reloading once (`lib/stale-asset.ts`), which locks an open
 * vault. A browser drops requests for reasons that pass: a worker it stopped, a
 * network that changed. Only a file that is still missing after the retries is
 * reported. The browser forgets a failed module, so asking again fetches it.
 */
export function lazyRetry() {
  return {
    name: "opensesame-retry-lazy-files",
    apply: "build",
    enforce: "post",
    transform(code, id) {
      if (!id.endsWith("vite/preload-helper.js")) return null;
      if (code.split(LAZY_IMPORT).length !== 2)
        throw new Error("Vite's lazy import helper changed; review the retry");
      const retries = LAZY_RETRY_MS.map(
        (ms) =>
          `.catch(() => new Promise((done) => setTimeout(done, ${ms})).then(baseModule))`,
      ).join("");
      return {
        code: code.replace(
          LAZY_IMPORT,
          () => `return baseModule()${retries}.catch(handlePreloadError)`,
        ),
        map: null,
      };
    },
  };
}
