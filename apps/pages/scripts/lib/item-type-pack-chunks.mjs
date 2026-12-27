/**
 * Which built-in item-type pack a module is (ADR 0165).
 *
 * Each pack is a chunk of its own because only the loader's `import()` reaches
 * it: fetched when a person switches the type on. The bundler cuts it there
 * without a name, and naming it as well would add a file that only forwards.
 */

const toPosix = (path) => path.replace(/\\/g, "/");

const PACK =
  /\/packages\/vault-item-types\/src\/packs\/([a-z0-9-]+)\.generated\.[jt]s$/;

export function itemTypePackChunk(id) {
  const match = PACK.exec(toPosix(id));
  return match ? `item-type-pack-${match[1]}` : undefined;
}
