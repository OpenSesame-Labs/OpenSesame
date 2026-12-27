import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tutorialPins } from "../../../scripts/lib/tutorial-pins.mjs";
import { createGeneratedDataAssets } from "./lib/generated-data-plugin.mjs";
import { readPackedGeneratedData } from "./lib/generated-data-read.mjs";
import { renderGeneratedDataModule } from "./lib/generated-data-render.mjs";

export { readPackedGeneratedData, renderGeneratedDataModule };

const root = fileURLToPath(new URL("../../..", import.meta.url)).replace(
  /\/$/,
  "",
);
const capabilityCatalogSources = Object.freeze(
  [
    [
      "catalog.ts",
      "5e06772959641616118a5e78eb426997f722b6a945bd95ada6cff0e877dee7ac",
    ],
    [
      "descriptor.ts",
      "10b341d43f39b1ad8361840f1456b72cace056cb4c2fc740f2d174d475bb4ab1",
    ],
    [
      "catalog-core.ts",
      "32d70fa62a431e8803162e16cd6091dd15afe5fc28440eb358b1e0551f559e9c",
    ],
    [
      "catalog-always-on.ts",
      "a453a99f0258b5d7b50d0a430509f306c9741386a48bc2b220fb339940143c86",
    ],
    [
      "catalog-always-on-local.ts",
      "a607e14063df7b610de6d4b46f853a2979eabccf991ae731cd8ce2c2107c39d7",
    ],
    [
      "catalog-optional-vault.ts",
      "e32fb731d990c6c4cafbc199c580b9ebe4fea6405b68a90a10628b46c4f44aeb",
    ],
    [
      "catalog-optional-identity.ts",
      "ffc64484d56453b4042d45683b199aef9d51f7a7a5fc455b4ec0ee3de2cd9c3f",
    ],
    [
      "catalog-optional-services.ts",
      "110cfb254f59fc849d578c5c7f7cf0ec1e5e753f100984167f0fb0fca4608ff1",
    ],
    [
      "catalog-optional-plugins.ts",
      "ba3317f06ea778ae3be1f00a40a927715b84e243f3ba2f4525bd7f301b9b045f",
    ],
  ].map(([file, hash]) => ({
    path: `${root}/packages/app-core/src/lib/capabilities/${file}`,
    hash,
  })),
);
const capabilityCatalogDescriptor = Object.freeze({
  kind: "capability-catalog",
  path: capabilityCatalogSources[0].path,
  hash: capabilityCatalogSources[0].hash,
  exportName: "CAPABILITY_CATALOG",
  assetName: "generated-data/capability-catalog.json",
  sources: capabilityCatalogSources,
  valueHash: "b33942508608d882effb7d494c543a76560aa1e1ed5edbfd362e7ffca4e0755c",
});
const capabilityTutorialDescriptor = Object.freeze({
  kind: "bundled-export",
  path: `${root}/packages/app-core/src/tutorial/registry/capability-tutorials.ts`,
  hash: tutorialPins["capability-tutorials"],
  exportName: "CAPABILITY_TUTORIALS",
  assetName: "generated-data/capability-tutorials.json",
  sources: [
    {
      path: `${root}/packages/app-core/src/tutorial/registry/capability-tutorials.ts`,
      hash: tutorialPins["capability-tutorials"],
    },
    {
      path: `${root}/packages/app-core/src/tutorial/registry/authority-help.ts`,
      hash: tutorialPins["authority-help"],
    },
  ],
  valueHash: "5e949fc2903db2f7881705fef07edcc27b548431a8b3028b1e53a09df9e57ac5",
});

function tutorialDataModule(file, exportNames) {
  return {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/tutorial/registry/${file}.ts`,
    hash: tutorialPins[file],
    exportName: exportNames[0],
    exportNames,
    assetName: `generated-data/tutorial-${file}.json`,
  };
}

const generatedModules = Object.freeze([
  capabilityCatalogDescriptor,
  capabilityTutorialDescriptor,
  {
    kind: "json-default",
    path: `${root}/apps/pages/src/sections/connections/connector-marks.generated.json`,
    hash: "f295248680222c831fb2a095874a991f7a1d8a2d86704074a8424fce872d6282",
    exportName: "default",
    assetName: "generated-data/connector-marks.json",
  },
  {
    kind: "json-default",
    path: `${root}/packages/capability-registry/pwa-summaries.json`,
    hash: "cf8c3ddb5dabcf753b719373a65b0a164e2904735e16cdb0c19cfffa5a1114cc",
    exportName: "default",
    assetName: "generated-data/pwa-capability-summaries.json",
    specifier: "@opensesame/capability-registry/pwa-summaries.json",
  },
  {
    kind: "pack-index",
    path: `${root}/packages/vault-item-types/src/packs.generated.ts`,
    hash: "328141d7cea006bb4877f90165b0fe3d54ac23408268fd27c7d32e1a90629ca8",
    exportName: "PACK_INDEX",
    assetName: "generated-data/vault-item-pack-index.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/vault-item-types/src/definitions.generated.ts`,
    hash: "1f18af08e2692ff2e45cbd8e8d90981f633a884cb063d1580c716d62272f546b",
    exportName: "BUILTIN_DEFINITION_JSON",
    exportNames: ["BUILTIN_DEFINITION_JSON"],
    assetName: "generated-data/vault-item-core-definitions.json",
  },
  ...[
    [
      "spec/log-scrub/log-scrub.json",
      "31e667e2ab65e714f197f3d69325b129aa2a830cddd4381e0077e41c162b9975",
    ],
    [
      "spec/conformance/password-policy.json",
      "15af4f0ede3f997dec01718b52bbfda87e4f4f2d2ba4735a7112301803dc0f08",
    ],
    [
      "spec/conformance/retired-retention-v2.json",
      "56e4052b4cff23fe7d71266a482386870d1cf1fe5593016d808318c2dcb06e97",
    ],
    [
      "spec/conformance/2password-policy.json",
      "d417db1c621304546ac96ef68b4baa8ab63930374b25837ba0142e9c8b1514d2",
    ],
    [
      "spec/connectors/fnox-parity.json",
      "5c6fed69321f33b5d4d42ac48e27515252c1cdc3c5a86cc429ce47669c4dcad7",
    ],
  ].map(([file, hash]) => ({
    kind: "json-default",
    path: `${root}/${file}`,
    hash,
    exportName: "default",
    assetName: `generated-data/${file.replaceAll("/", "-")}`,
  })),
  {
    kind: "rows",
    path: `${root}/packages/app-core/src/lib/connect-presets.generated.ts`,
    hash: "13d573f20f93d533546075d5f673ed1970b62cb08574b9d772203181b0d922fa",
    exportName: "CONNECT_PLAN_JSON",
    assetName: "generated-data/connect-presets.json",
  },
  {
    kind: "rows",
    path: `${root}/packages/app-core/src/lib/connector-catalog.generated.ts`,
    hash: "790cd94e26b34724dad2ad127baa67ddb278b93939da3da45f74cf16c0f3bfb5",
    exportName: "CATALOG_ROW_JSON",
    assetName: "generated-data/connector-catalog.json",
  },
  {
    kind: "packed-string",
    path: `${root}/packages/app-core/src/lib/native-browser-policy.generated.ts`,
    hash: "91904d5e4f6a2dc9bd127a5f0ca59990d594c9d073a9933dec80c4e3e649f59a",
    exportName: "NATIVE_BROWSER_POLICY_JSON",
    assetName: "generated-data/native-browser-policy.json",
  },
  {
    kind: "packed-string",
    path: `${root}/packages/app-core/src/lib/native-browser-policy.runtime.generated.ts`,
    hash: "ca673d18b2d210d4021d97d9c484de13af1c8b83af1e56562d7bfdc662085c3a",
    exportName: "NATIVE_BROWSER_POLICY_RUNTIME_JSON",
    assetName: "generated-data/native-browser-policy-runtime.json",
  },
  {
    kind: "literal-array",
    path: `${root}/packages/app-core/src/lib/identity-presets.generated.ts`,
    hash: "d2a08ad6acc1a7de898c338f5c4b5b764cd5a9fe49376028849468a1a2fb3ada",
    exportName: "IDENTITY_CONNECTION_PRESETS",
    assetName: "generated-data/identity-presets.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/lib/secret-backends/presets.generated.ts`,
    hash: "3d7c42ac82c818f42a3cea8b0f0e913f98268041fe92190b081c27799791d447",
    exportName: "SECRET_BACKEND_PRESETS",
    exportNames: ["SECRET_BACKEND_PRESETS"],
    assetName: "generated-data/secret-backend-presets.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/lib/ai-model-provider-ids.generated.ts`,
    hash: "cd6cd1bb05b1746300807dacdc0da00f97ff3f2bd32679592c72dbe99dacaa5d",
    exportName: "AI_MODEL_PROVIDER_IDS",
    exportNames: ["AI_MODEL_PROVIDER_IDS"],
    assetName: "generated-data/ai-model-provider-ids.json",
  },
  {
    kind: "packed-string",
    path: `${root}/packages/app-core/src/lib/browser-dispositions.generated.ts`,
    hash: "563ff8bc1dbad880c73a1459a7fa6392a38b3ee1f1a39839a7c6ba786392b8a5",
    exportName: "BROWSER_DISPOSITIONS_JSON",
    assetName: "generated-data/browser-dispositions.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/lib/quorum/item-types.generated.ts`,
    hash: "2267ea8c955e188464a09e91aee35522d00b2083fc6df8e238b9e75c95dac3ad",
    exportName: "QUORUM_TYPES",
    exportNames: ["QUORUM_TYPES"],
    assetName: "generated-data/quorum-item-types.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/lib/password-reset/mail-type.generated.ts`,
    hash: "942059db34a2e17f36250dad8304c5e79dee820ba52f39243a39d7105ec92436",
    exportName: "RESET_MAIL_TYPES",
    exportNames: ["RESET_MAIL_TYPES"],
    assetName: "generated-data/password-reset-mail-types.json",
  },
  {
    kind: "literal-module",
    path: `${root}/packages/app-core/src/lib/native-google-account-policy.generated.ts`,
    hash: "d05244174888357bf4e93b02271bcb595e3040d674b32fb0e19e03109fd03b7d",
    exportName: "GOOGLE_ACCOUNT_POLICY",
    exportNames: ["GOOGLE_ACCOUNT_POLICY"],
    assetName: "generated-data/native-google-account-policy.json",
  },
  {
    kind: "literal-array",
    path: `${root}/packages/app-core/src/tutorial/registry/feature-catalog.ts`,
    hash: tutorialPins["feature-catalog"],
    exportName: "FEATURE_TARGETS",
    assetName: "generated-data/tutorial-feature-targets.json",
  },
  {
    kind: "literal-array",
    path: `${root}/packages/app-core/src/tutorial/registry/vault-catalog.ts`,
    hash: tutorialPins["vault-catalog"],
    exportName: "VAULT_TARGETS",
    assetName: "generated-data/tutorial-vault-targets.json",
  },
  {
    kind: "literal-array",
    path: `${root}/packages/app-core/src/tutorial/registry/integration-catalog.ts`,
    hash: tutorialPins["integration-catalog"],
    exportName: "INTEGRATION_TARGETS",
    assetName: "generated-data/tutorial-integration-targets.json",
  },
  {
    kind: "literal-array",
    path: `${root}/packages/app-core/src/tutorial/registry/shell-catalog.ts`,
    hash: tutorialPins["shell-catalog"],
    exportName: "SHELL_TARGETS",
    assetName: "generated-data/tutorial-shell-targets.json",
  },
  {
    kind: "embedded-array",
    path: `${root}/packages/app-core/src/lib/keymap/commands.ts`,
    hash: "506e1981ef19d5a6302b9b065e8c7dae7a7c9a1781eae60e418cec3c5b559831",
    exportName: "COMMANDS",
    assetName: "generated-data/keymap-commands.json",
    declaration: "const COMMANDS: readonly KeymapCommand[] =",
    expressionEnd: ";\n\n/** The two jumps",
    bindingNames: ["REGISTER_PREFIX", "REGISTER_RECORD", "REGISTER_REPLAY"],
  },
  {
    kind: "embedded-array",
    path: `${root}/packages/app-core/src/tutorial/registry/areas.ts`,
    hash: tutorialPins.areas,
    exportName: "TUTORIAL_AREAS",
    assetName: "generated-data/tutorial-areas.json",
    declaration: "export const TUTORIAL_AREAS: readonly TutorialArea[] =",
    expressionEnd: ";\n\n/** The directives",
  },
  {
    kind: "embedded-array",
    path: `${root}/packages/app-core/src/lib/field-guidance.ts`,
    hash: "0b8bf2c9ed808925a6f2927d1e4534ae9ba24acc00a80b913364a898ea9d07b8",
    exportName: "FIELD_GUIDANCE",
    assetName: "generated-data/field-guidance.json",
    declaration: "const FIELD_GUIDANCE = new Map<string, FieldGuidance>(",
    expressionEnd: ");\n\nexport function fieldGuidance",
  },
  // These modules retain runtime state, touch detection, or live imports:
  // gate-goals, vault-item-goals, shell-tour-goals, and vault-create-goals.
  // Keep them as JavaScript so JSON extraction cannot freeze their behavior.
  tutorialDataModule("identity-goals", ["IDENTITY_GOALS", "IDENTITY_HELP"]),
  tutorialDataModule("feature-goals", ["FEATURE_GOALS", "FEATURE_TUTORIALS"]),
  tutorialDataModule("connections-goals", [
    "CONNECTIONS_GOALS",
    "CONNECTIONS_HELP",
  ]),
  tutorialDataModule("integration-goals", [
    "INTEGRATION_GOALS",
    "INTEGRATION_TUTORIALS",
  ]),
  tutorialDataModule("settings-goals", ["SETTINGS_GOALS"]),
  tutorialDataModule("access-goals", ["ACCESS_GOALS", "ACCESS_HELP"]),
  tutorialDataModule("keyboard-goals", ["KEYBOARD_GOALS"]),
  tutorialDataModule("duress-goals", ["DURESS_GOALS", "DURESS_HELP"]),
  tutorialDataModule("section-nav-goals", [
    "NAV_ACCESS_GOALS",
    "NAV_ACTIVITY_GOALS",
    "NAV_CONNECTIONS_GOALS",
    "NAV_IDENTITY_GOALS",
    "NAV_WALLET_GOALS",
  ]),
  tutorialDataModule("authority-help", [
    "AUTHORITY_HELP",
    "AUTHORITY_GOALS",
    "AUTHORITY_TUTORIALS",
  ]),
  tutorialDataModule("item-reference-help", ["ITEM_REFERENCE_HELP"]),
  tutorialDataModule("environments-goal", ["ENVIRONMENTS_GOAL"]),
  tutorialDataModule("health-goal", ["HEALTH_REVIEW_GOAL"]),
]);

export function generatedDataAssets() {
  return createGeneratedDataAssets(
    generatedModules,
    readPackedGeneratedData,
    renderGeneratedDataModule,
  );
}

export function generatedDataInputs() {
  return generatedModules.map((descriptor) => ({
    ...descriptor,
    source: readFileSync(descriptor.path, "utf8"),
  }));
}
