/**
 * Which workspace packages a TypeScript component's source really imports.
 *
 * A component's own files are not the whole answer: two example apps share a
 * test file that sits beside them and belongs to no package. What such a file
 * imports is resolved for, and used by, each component that imports the file.
 */
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const PACKAGE_IMPORT =
  /(?:from|import|require)\s*\(?\s*["'](?<specifier>@opensesame\/[^"'/]+)/g;
const RELATIVE_IMPORT =
  /(?:from|import|require)\s*\(?\s*["'](?<specifier>\.\.?\/[^"']+)["']/g;
const EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "mjs"];
const SKIPPED = new Set(["node_modules", "dist", ".wxt"]);

function specifiers(source, pattern) {
  return [...source.matchAll(pattern)].map((match) => match.groups.specifier);
}

/** Resolve a relative import to a repo-relative source file, if there is one. */
function resolveSource(root, from, specifier) {
  const path = posix.join(posix.dirname(from), specifier);
  const stem = path.replace(/\.(?:js|jsx|mjs|cjs)$/, "");
  return [path, ...EXTENSIONS.map((extension) => `${stem}.${extension}`)].find(
    (file) =>
      EXTENSIONS.includes(posix.extname(file).slice(1)) &&
      existsSync(join(root, file)),
  );
}

/**
 * @param {string} root
 * @param {{dir: string}} component
 * @param {{name: string, dir: string}[]} components every workspace component
 * @returns {Set<string>} names of the workspace packages it imports
 */
export function importedPackages(root, component, components) {
  const internal = new Set(components.map(({ name }) => name));
  const owned = (file) =>
    components.some(({ dir }) => file.startsWith(`${dir}/`));
  const queue = EXTENSIONS.flatMap((extension) =>
    globSync(`${component.dir}/**/*.${extension}`, {
      cwd: root,
      exclude: (entry) => SKIPPED.has(entry),
    }),
  );
  const seen = new Set(queue);
  const found = new Set();
  // The queue grows while it is read: a shared file can import another one.
  for (const file of queue) {
    const source = readFileSync(join(root, file), "utf8");
    for (const name of specifiers(source, PACKAGE_IMPORT)) {
      if (internal.has(name)) found.add(name);
    }
    for (const specifier of specifiers(source, RELATIVE_IMPORT)) {
      const target = resolveSource(root, file, specifier);
      if (!target || seen.has(target) || owned(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return found;
}
