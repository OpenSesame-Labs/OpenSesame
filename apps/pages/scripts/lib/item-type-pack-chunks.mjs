/**
 * Which module is a built-in item-type pack (ADR 0165).
 *
 * A pack is reached only through the loader's dynamic `import()`, so Rolldown
 * gives each a file of its own, fetched when a person switches the type on.
 * A chunk name of our own split each in two: the pack, and a file that only
 * forwards to it.
 */

const toPosix = (path) => path.replace(/\\/g, "/");

const PACK =
  /\/packages\/vault-item-types\/src\/packs\/([a-z0-9-]+)\.generated\.[jt]s$/;

export function itemTypePackChunk(id) {
  const match = PACK.exec(toPosix(id));
  return match ? `item-type-pack-${match[1]}` : undefined;
}
