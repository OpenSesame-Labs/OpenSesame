/**
 * The forbidden-reachability rules of ownership.md §4.6, split out of
 * `capability-graph.mjs` so each rule family stays one readable function and
 * the module stays inside the 400-line budget (ADR 0093).
 *
 * Pure over the plain graph shape documented in `capability-graph.mjs`: the
 * plugin runs these over Rollup's bundle and the verifier runs the same rules
 * again over what is actually on disk.
 */
import {
  MODULES_DIR,
  entryClosure,
  moduleDirectoryOwner,
  pathTo,
} from "./capability-graph.mjs";
import { capabilityClosureViolations } from "./capability-source-closures.mjs";

const optionalIn = (chunk) =>
  chunk.modules.filter((m) => m.classification === "optional" && m.capability);

function entryOwner(graph, label) {
  if (label.startsWith("worker:")) {
    const worker = (graph.workers ?? []).find(
      (w) => `worker:${w.variant}` === label,
    );
    return worker?.capability ?? null;
  }
  return graph.entries.find((e) => e.html === label)?.capability ?? null;
}

/** One chunk may not mix two optional capabilities (BUILD-05). */
function mixedChunkViolation(chunk, add) {
  const capabilities = new Set(optionalIn(chunk).map((m) => m.capability));
  if (capabilities.size <= 1) return;
  const list = [...capabilities].sort().join(", ");
  add("error", "MIXED_CAPABILITY_CHUNK", {
    chunk: chunk.file,
    capability: list,
    message: `chunk mixes optional capabilities ${list}`,
  });
}

/** A file under `src/modules/<cap>/` is owned by that directory (BUILD-06). */
function misclassifiedModuleViolation(chunk, module, core, add) {
  const owner = moduleDirectoryOwner(module.id);
  if (owner === null) return;
  const expected = core.has(owner) ? "core" : "optional";
  if (module.capability === owner && module.classification === expected) return;
  add("error", "MISCLASSIFIED_MODULE_PATH", {
    module: module.id,
    capability: module.capability,
    chunk: chunk.file,
    message: `module under ${MODULES_DIR}${owner}/ classified ${module.classification}/${module.capability ?? "-"} (${module.rationale}); expected ${expected}/${owner}`,
  });
}

/** Per-chunk and per-module rules that need no closure. */
function chunkViolations(graph, distributed, mode, core, add) {
  for (const chunk of graph.chunks) {
    mixedChunkViolation(chunk, add);
    for (const module of chunk.modules) {
      misclassifiedModuleViolation(chunk, module, core, add);
      if (
        mode === "hardened" &&
        module.classification === "optional" &&
        module.capability &&
        !distributed.has(module.capability)
      ) {
        add("error", "EXCLUDED_MODULE_EMITTED", {
          module: module.id,
          capability: module.capability,
          chunk: chunk.file,
          message: `excluded capability "${module.capability}" was emitted in ${chunk.file}`,
        });
      }
    }
  }
}

// These leaves are awaited by activate(), so their emitted wrapper must not
// lead back to the capability runtime whose initializer is awaiting them.
const ACTIVATION_AWAITED_LEAVES = [
  {
    capability: "vault.security-checks",
    leaf: "/src/modules/vault.security-checks/SecurityChecksPanel",
  },
];

function reachesChunk(chunkByFile, from, target) {
  const pending = [from];
  const seen = new Set();
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === target) return true;
    if (seen.has(file)) continue;
    seen.add(file);
    const chunk = chunkByFile.get(file);
    if (!chunk) continue;
    pending.push(...chunk.imports, ...chunk.dynamicImports);
  }
  return false;
}

// Access and local IAM register these React.lazy components from their
// capability runtimes. If chunk classification folds a component back into
// the capability chunk, the generated module initializer can regain a static
// edge to the UI graph it was meant to defer. This is distinct from the
// activate()-awaited Security Checks rule above.
const REQUIRED_INITIALIZER_LAZY_BOUNDARIES = [
  ["cap-access.authority", "access-authority-rail"],
  ["cap-identity.local-iam", "identity-local-iam-rail"],
  ["cap-identity.local-iam", "identity-local-iam-authorize-route"],
];

function reachesStaticChunk(chunkByFile, from, target) {
  const pending = [from];
  const seen = new Set();
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === target) return true;
    if (seen.has(file)) continue;
    seen.add(file);
    const chunk = chunkByFile.get(file);
    if (chunk) pending.push(...chunk.imports);
  }
  return false;
}

function initializerLazyBoundaryViolations(graph, chunkByFile, add) {
  for (const [ownerName, leafName] of REQUIRED_INITIALIZER_LAZY_BOUNDARIES) {
    const owner = graph.chunks.find((chunk) => chunk.name === ownerName);
    if (!owner) continue;
    const leaf = graph.chunks.find((chunk) => chunk.name === leafName);
    if (leaf && !reachesStaticChunk(chunkByFile, owner.file, leaf.file))
      continue;
    add("error", "INITIALIZER_LAZY_BOUNDARY", {
      capability: ownerName.slice(4),
      chunk: owner.file,
      message: leaf
        ? `${leafName} is statically reachable from ${ownerName}`
        : `${leafName} was folded out of its required lazy boundary`,
    });
  }
}

/** An activate()-awaited leaf and its owner may not share an emitted SCC. */
function activationLazyCycleViolations(graph, chunkByFile, add) {
  for (const awaited of ACTIVATION_AWAITED_LEAVES) {
    const runtime = graph.chunks.find((chunk) =>
      chunk.modules.some(
        (module) =>
          module.capability === awaited.capability &&
          module.id.endsWith(`/src/modules/${awaited.capability}/runtime.ts`),
      ),
    );
    const leaf = graph.chunks.find((chunk) =>
      chunk.modules.some((module) => module.id.includes(awaited.leaf)),
    );
    if (
      !runtime ||
      !leaf ||
      runtime.file === leaf.file ||
      !reachesChunk(chunkByFile, runtime.file, leaf.file) ||
      !reachesChunk(chunkByFile, leaf.file, runtime.file)
    )
      continue;
    add("error", "ACTIVATION_LAZY_CYCLE", {
      module: awaited.leaf,
      capability: awaited.capability,
      chunk: leaf.file,
      message: `${awaited.capability} activate() awaits a lazy leaf in the same emitted cycle`,
    });
  }
}

/**
 * Walk one closure and report every optional module it reaches for which
 * `report` returns a violation code.
 */
function reachViolations(graph, chunkByFile, closure, report, add) {
  for (const [label, { chunks, via }] of closure) {
    const owner = entryOwner(graph, label);
    for (const file of chunks) {
      const chunk = chunkByFile.get(file);
      if (!chunk) continue;
      for (const module of optionalIn(chunk)) {
        const found = report(module, owner);
        if (!found) continue;
        add("error", found.code, {
          module: module.id,
          capability: module.capability,
          chunk: file,
          entry: label,
          path: pathTo(via, file),
          message: found.message(label, module),
        });
      }
    }
  }
}

/** Hardened builds also refuse excluded HTML entries, public files, workers. */
function hardenedArtifactViolations(graph, distributed, core, add) {
  const excluded = (capability) =>
    Boolean(capability) &&
    !distributed.has(capability) &&
    !core.has(capability);
  for (const entry of graph.entries) {
    if (!excluded(entry.capability)) continue;
    add("error", "EXCLUDED_HTML_ENTRY", {
      chunk: entry.html,
      capability: entry.capability,
      message: `HTML entry ${entry.html} belongs to excluded "${entry.capability}"`,
    });
  }
  for (const file of graph.publicFiles ?? []) {
    if (file.present === false || !excluded(file.capability)) continue;
    add("error", "EXCLUDED_PUBLIC_FILE", {
      chunk: file.file,
      capability: file.capability,
      message: `public file ${file.file} belongs to excluded "${file.capability}"`,
    });
  }
  for (const worker of graph.workers ?? []) {
    if (worker.present === false) continue;
    if (!worker.capability || distributed.has(worker.capability)) continue;
    add("error", "EXCLUDED_WORKER", {
      chunk: worker.file,
      capability: worker.capability,
      message: `worker variant ${worker.variant} belongs to excluded "${worker.capability}"`,
    });
  }
}

/**
 * Imports from core source into optional source, as written. They are
 * diagnostics: what a build fails on is what it emitted, and the chunk rules
 * above judge that. A static one into a capability's own module directory is
 * named because the bundler may drop an import it finds no use for, and the
 * module then ships at boot the day it gains a side effect.
 */
function moduleEdgeViolations(graph, add) {
  for (const edge of graph.moduleEdges ?? []) {
    if (edge.viaTable) continue;
    const fields = {
      module: edge.from,
      capability: edge.toCapability ?? null,
      chunk: edge.to,
    };
    if (edge.kind === "dynamic")
      add("warning", "CORE_DYNAMIC_OPTIONAL", {
        ...fields,
        message: `${edge.from} imports optional ${edge.to} dynamically outside MODULE_TABLE`,
      });
    else if (moduleDirectoryOwner(edge.to) !== null)
      add("warning", "CORE_STATIC_MODULE", {
        ...fields,
        message: `${edge.from} statically imports ${edge.to}, which only MODULE_TABLE may load`,
      });
  }
}

/**
 * The forbidden-reachability rules. Returns `{ severity, code, module,
 * capability, chunk, entry, path, message }` records; `severity: "error"`
 * fails a build, `"warning"` is diagnostic (an edge from core code to an
 * optional module that bypasses the MODULE_TABLE).
 *
 * @param graph the graph shape documented in `capability-graph.mjs`
 * @param distributed Set<CapabilityId> present in this build
 * @param mode "selective" | "hardened"
 * @param options.coreCapabilities Set<CapabilityId> with tier core (so a
 *   module directory owned by a core capability may be classified core)
 */
export function violations(graph, distributed, mode, options = {}) {
  const core = options.coreCapabilities ?? new Set();
  const out = [];
  const add = (severity, code, fields) =>
    out.push({ severity, code, ...fields });
  const chunkByFile = new Map(graph.chunks.map((c) => [c.file, c]));

  chunkViolations(graph, distributed, mode, core, add);
  initializerLazyBoundaryViolations(graph, chunkByFile, add);
  activationLazyCycleViolations(graph, chunkByFile, add);
  capabilityClosureViolations(graph, add);

  reachViolations(
    graph,
    chunkByFile,
    entryClosure(graph, { staticOnly: true }),
    (module, owner) =>
      module.capability === owner
        ? null
        : {
            code: "ENTRY_STATIC_OPTIONAL",
            message: (label) =>
              `${label} reaches optional "${module.capability}" through static imports`,
          },
    add,
  );

  if (mode === "hardened") {
    reachViolations(
      graph,
      chunkByFile,
      entryClosure(graph),
      (module) =>
        distributed.has(module.capability)
          ? null
          : {
              code: "EXCLUDED_REACHABLE",
              message: (label) =>
                `${label} can reach excluded "${module.capability}"`,
            },
      add,
    );
    hardenedArtifactViolations(graph, distributed, core, add);
  }

  moduleEdgeViolations(graph, add);

  return out.sort((a, b) => {
    const key = (v) =>
      `${v.severity}|${v.code}|${v.entry ?? ""}|${v.chunk ?? ""}|${v.module ?? ""}`;
    return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
  });
}

/** A fixed-width table: module → capability → chunk → reachable-from entry. */
export function formatViolations(list) {
  if (list.length === 0) return "capability graph: CLEAN";
  const rows = list.map((v) => [
    v.severity,
    v.code,
    v.module ?? "-",
    v.capability ?? "-",
    v.chunk ?? "-",
    v.entry ?? "-",
  ]);
  const header = [
    "severity",
    "code",
    "module",
    "capability",
    "chunk",
    "reachable from",
  ];
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i]).length)),
  );
  const line = (cells) =>
    cells.map((c, i) => String(c).padEnd(widths[i])).join("  ");
  const errors = list.filter((v) => v.severity === "error").length;
  return [
    line(header),
    line(widths.map((w) => "-".repeat(w))),
    ...rows.map(line),
    "",
    `${errors} error(s), ${list.length - errors} warning(s)`,
  ].join("\n");
}
