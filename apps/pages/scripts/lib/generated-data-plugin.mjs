import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const normalizedId = (id) => id.replaceAll("\\", "/");

// Core records are needed on every gate. Keep them in their owning chunks
// so evaluating the entry never waits for a series of top-level fetches.
const gateData = new Set([
  "generated-data/spec-log-scrub-log-scrub.json",
  "generated-data/capability-catalog.json",
  "generated-data/spec-conformance-password-policy.json",
  "generated-data/vault-item-pack-index.json",
  "generated-data/vault-item-core-definitions.json",
  "generated-data/spec-conformance-retired-retention-v2.json",
  "generated-data/keymap-commands.json",
  "generated-data/tutorial-feature-targets.json",
  "generated-data/tutorial-integration-targets.json",
  "generated-data/tutorial-shell-targets.json",
  "generated-data/tutorial-vault-targets.json",
]);

// These records are read together when the tutorial registry loads.
// The navigation goals and interactive guides have separate entry points.
function tutorialRecords(generatedModules) {
  return generatedModules.filter(
    (item) =>
      (item.kind === "literal-module" &&
        item.assetName.startsWith("generated-data/tutorial-") &&
        item.assetName !== "generated-data/tutorial-section-nav-goals.json") ||
      item.assetName === "generated-data/capability-tutorials.json",
  );
}
const registry = "\0opensesame:tutorial-records";

function loadTutorials(plugin, records, readPackedGeneratedData) {
  const values = Object.create(null);
  for (const record of records) {
    plugin.addWatchFile(record.path);
    const data = readPackedGeneratedData(
      readFileSync(record.path, "utf8"),
      record,
    );
    const entries =
      record.kind === "literal-module"
        ? data.values
        : { [record.exportName]: data.value };
    for (const [name, value] of Object.entries(entries)) {
      if (Object.hasOwn(values, name)) {
        throw new Error(`Duplicate tutorial export: ${name}`);
      }
      values[name] = value;
    }
  }
  const ref = plugin.emitFile({
    type: "asset",
    name: "generated-data/tutorial-records.json",
    source: JSON.stringify(values),
  });
  return `const response = await fetch(import.meta.ROLLUP_FILE_URL_${ref});
if (!response.ok) throw new Error("Unable to load tutorial records (" + response.status + ")");
export default await response.json();`;
}

export function createGeneratedDataAssets(
  generatedModules,
  readPackedGeneratedData,
  renderGeneratedDataModule,
) {
  const records = tutorialRecords(generatedModules);
  let transformed = new Set();
  function render(plugin, source, descriptor) {
    const data = readPackedGeneratedData(source, descriptor);
    const referenceId = gateData.has(descriptor.assetName)
      ? null
      : plugin.emitFile({
          type: "asset",
          name: descriptor.assetName,
          source: JSON.stringify(data),
        });
    transformed.add(descriptor.path);
    return renderGeneratedDataModule(source, descriptor, referenceId);
  }
  const jsonDescriptors = generatedModules.filter(
    (descriptor) => descriptor.kind === "json-default",
  );
  const jsonIds = new Map(
    jsonDescriptors.map((descriptor, index) => [
      `\0opensesame:generated-json:${index}`,
      descriptor,
    ]),
  );
  return {
    name: "opensesame-generated-data-assets",
    apply: "build",
    enforce: "pre",
    buildStart() {
      transformed = new Set();
    },
    resolveId(source, importer) {
      if (source === registry) return registry;
      for (const [id, descriptor] of jsonIds) {
        if (
          source === descriptor.specifier ||
          normalizedId(source) === descriptor.path
        ) {
          return id;
        }
        if (
          importer &&
          source.startsWith(".") &&
          normalizedId(resolve(dirname(importer.split("?", 1)[0]), source)) ===
            descriptor.path
        ) {
          return id;
        }
      }
      return null;
    },
    load(id) {
      if (id === registry)
        return loadTutorials(this, records, readPackedGeneratedData);
      const descriptor = jsonIds.get(id);
      if (!descriptor) return null;
      const source = readFileSync(descriptor.path, "utf8");
      return render(this, source, descriptor);
    },
    transform(source, id) {
      const descriptor = generatedModules.find(
        (candidate) => normalizedId(id) === candidate.path,
      );
      if (!descriptor) return null;
      if (descriptor.kind === "json-default") return null;
      if (transformed.has(descriptor.path)) {
        throw new Error(`${descriptor.exportName} transformed more than once`);
      }
      if (records.includes(descriptor)) {
        transformed.add(descriptor.path);
        const names = descriptor.exportNames ?? [descriptor.exportName];
        return {
          code: `import records from ${JSON.stringify(registry)};
export const { ${names.join(", ")} } = records;`,
          map: null,
        };
      }
      return render(this, source, descriptor);
    },
  };
}
