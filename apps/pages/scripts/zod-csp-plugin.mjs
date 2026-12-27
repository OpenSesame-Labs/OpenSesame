import { fileURLToPath } from "node:url";
import { assertSamlWorkerFresh } from "./saml-worker-freshness.mjs";

/** Make schema configuration a dependency, even when Rollup moves schemas. */
export function zodCsp() {
  const configuration = fileURLToPath(
    new URL(
      "../../../packages/app-core/src/lib/zod-jitless.ts",
      import.meta.url,
    ),
  );
  return {
    name: "zod-csp-configuration",
    enforce: "pre",
    buildStart: assertSamlWorkerFresh,
    transform(source, id) {
      const path = id.split("?")[0].replaceAll("\\", "/");
      if (!path.endsWith("/node_modules/zod/v4/core/core.js")) return null;
      // This import precedes core's existing util import, which is cyclic.
      // A separate manual chunk alone cannot establish evaluation order.
      return {
        code: `import ${JSON.stringify(configuration)};\n${source}`,
        map: null,
      };
    },
  };
}

const JSON_SCHEMA =
  /\/node_modules\/zod\/v4\/core\/(?:json-schema-processors|to-json-schema)\.js$/;
const EXPORTED = /^export (?:(?:const|function) (\w+)|\{ \w+ as (\w+) \};)/gm;
const posix = (id) => id.split("?")[0].replaceAll("\\", "/");

/**
 * Leave zod's JSON Schema export out of a build that has no use for it.
 *
 * Every schema refers to it, so it ships whole. The AI SDK is what calls it,
 * and that comes only with an optional capability: `applies` says whether the
 * build has none. If something does call it after all, the build fails.
 *
 * @param {() => boolean} applies
 */
export function zodWithoutJsonSchema(applies) {
  return {
    name: "zod-without-json-schema",
    enforce: "pre",
    transform(source, id) {
      if (!JSON_SCHEMA.test(posix(id)) || !applies()) return null;
      const names = [...source.matchAll(EXPORTED)].map(
        ([, declared, renamed]) => declared ?? renamed,
      );
      return {
        // One binding per name: the bundler reports which of them are used.
        code: `const absent = () => { throw new Error("This build leaves out zod's JSON Schema export."); };
${names.map((name) => `export const ${name} = () => absent();`).join("\n")}`,
        map: null,
      };
    },
    generateBundle(_options, bundle) {
      if (!applies()) return;
      for (const chunk of Object.values(bundle))
        for (const [id, module] of Object.entries(chunk.modules ?? {}))
          if (
            JSON_SCHEMA.test(posix(id)) &&
            module.renderedExports.includes("toJSONSchema")
          )
            throw new Error(
              `${chunk.fileName} calls zod's JSON Schema export, which this build leaves out`,
            );
    },
  };
}
