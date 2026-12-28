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

export function createGeneratedDataAssets(
  generatedModules,
  readPackedGeneratedData,
  renderGeneratedDataModule,
) {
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
      return render(this, source, descriptor);
    },
  };
}
