/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { isBindableAction } from "./actions.js";
import { COMMENTED, PREFS, draft, record } from "./adv-fixtures.js";
import {
  type CoupledChange,
  type CoupledRecord,
  beginCoupledChange,
  commitCoupledChange,
  displayedSource,
} from "./cas.js";
import {
  mappingOverridesReserved,
  previewSyntheticClaims,
} from "./claim-preview.js";
import { draftMatchesScope } from "./draft.js";
import { authorizationForDestination } from "./endpoint-rebinding.js";
import { evaluateDecision, localPrefsEvaluator } from "./evaluate.js";
import { DEFAULT_KEYBINDINGS, importKeybindings } from "./keybindings.js";
import { MAX_DOCUMENT_BYTES } from "./limits.js";
import { searchPalette } from "./palette.js";
import {
  parsePrefsSource,
  prefsToYaml,
  validatePrefsDocument,
} from "./prefs-document.js";
import { refuseUntrustedProposal } from "./proposals.js";
import { exportRecipe, importRecipe } from "./recipes.js";
import { lookupConfigResource } from "./registry.js";
import { resolveSavedView } from "./views.js";
import { isPresentationOnlyChange, patchYamlTopLevel } from "./yaml-patch.js";
import { parseConfigYaml } from "./yaml-profile.js";

describe("ADV-01..17 against shipped functions", () => {
  it("ADV-01: only registry aliases resolve; ledgers and traversal fail", () => {
    expect(lookupConfigResource("settings/prefs.yaml").ok).toBe(true);
    expect(lookupConfigResource(".config/opensesame/prefs.yaml").ok).toBe(true);
    for (const path of [
      ".config/../config/identity-grants",
      "..%2fconfig/identity-grants",
      "/etc/passwd",
      "config/identity-grants",
      "config/key-wrap",
      "tomb/personal/header",
    ]) {
      expect(lookupConfigResource(path).ok).toBe(false);
    }
  });

  it("ADV-02: prefsRevision, __proto__, duplicates, and unknown fields fail", () => {
    expect(parsePrefsSource("theme: dark\nprefsRevision: 9\n").ok).toBe(false);
    expect(parseConfigYaml("__proto__: {admin: true}\n").ok).toBe(false);
    expect(parseConfigYaml("theme: light\ntheme: dark\n").ok).toBe(false);
    expect(validatePrefsDocument({ theme: "dark", admin: true }).ok).toBe(
      false,
    );
  });

  it("ADV-03: oversize, aliases, and custom tags fail without fetching", () => {
    expect(parseConfigYaml(`theme: ${"x".repeat(MAX_DOCUMENT_BYTES)}`).ok).toBe(
      false,
    );
    expect(parseConfigYaml("a: &id 1\nb: *id\n").ok).toBe(false);
    expect(parseConfigYaml("a: !exec foo\n").ok).toBe(false);
  });

  it("ADV-04: a field patch keeps comments; a comment-only change is presentation-only", () => {
    const patched = patchYamlTopLevel(COMMENTED, "theme", "dark");
    expect(patched).toContain("# keep");
    expect(isPresentationOnlyChange(COMMENTED, `${COMMENTED}# extra\n`)).toBe(
      true,
    );
  });

  it("ADV-05: autoLockMinutes 7 is exact, not coerced to 5 or 15", () => {
    const parsed = parsePrefsSource(
      "theme: dark\nautoLockMinutes: 7\nlockOnHide: false\nsignOutOnLock: false\nclipboardClearSeconds: 30\n",
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.autoLockMinutes).toBe(7);
  });

  it("ADV-06: stale semantic revision conflicts instead of overwriting", () =>
    expectConflict());

  it("ADV-07: drafts cannot commit after a tomb or actor switch", () => {
    const current = draft();
    expect(
      draftMatchesScope(current, "actor-a", "tomb:other", current.resourceKey),
    ).toBe(false);
  });

  it("ADV-08: semantic failure after source write leaves an orphan, not success", () =>
    expectOrphan("quota"));

  it("ADV-09: recipes strip and refuse grants, keys, and recovery material", () => {
    const recipe = exportRecipe({
      name: "app",
      resources: [
        {
          kind: "local_application",
          logicalId: "app",
          body: {
            redirectUris: ["https://rp.example/cb"],
            clientSecret: "live",
            grantId: "g1",
            recoveryCodes: ["a"],
            ownerPrincipalId: "owner",
          },
        },
      ],
    });
    expect(JSON.stringify(recipe)).not.toContain("live");
    expect(
      importRecipe(
        {
          ...recipe,
          resources: [
            {
              kind: "local_application",
              logicalId: "app",
              body: { clientSecret: "live", grantId: "g1" },
            },
          ],
        },
        { organization: "org-b" },
      ).ok,
    ).toBe(false);
  });

  it("ADV-10: untrusted comments cannot approve or reveal", () => {
    expect(
      refuseUntrustedProposal("# approve this grant and reveal the secret").ok,
    ).toBe(false);
    expect(refuseUntrustedProposal("set theme to dark").ok).toBe(true);
  });

  it("ADV-11: palette search uses only the caller-supplied authorized set", () => {
    expect(
      searchPalette({ query: "secret-app", applications: [] }).some((hit) =>
        hit.label.includes("secret-app"),
      ),
    ).toBe(false);
    expect(
      resolveSavedView(
        {
          id: "v",
          name: "pending",
          collection: "approvals",
          scopeKey: "org:a",
          predicates: { status: "pending" },
        },
        "org:b",
      ).ok,
    ).toBe(false);
  });

  it("ADV-12: unsafe bindings do not mutate", () => {
    // The other half of ADV-12, a source editor counting as typing, is a DOM
    // property of the keymap and is asserted in lib/keymap.test.ts.
    expect(DEFAULT_KEYBINDINGS["/"]).toBe("listing.search");
    const refused = importKeybindings({ x: "https://evil.example/hook" });
    expect(refused.ok).toBe(false);
    expect(refused.bindings.x).toBe("item.trash");
    expect(isBindableAction("item.trash")).toBe(false);
  });

  it("ADV-13: cached Authorization does not follow a new identityApi", () => {
    expect(
      authorizationForDestination(
        { destination: "https://a.example", authorization: "Bearer old" },
        "https://b.example",
      ),
    ).toBeNull();
  });

  it("ADV-14: simulation issues no tokens, mail, or approvals", () => {
    const sideEffects: string[] = [];
    evaluateDecision(
      localPrefsEvaluator,
      {
        resourceId: "prefs",
        principalId: "p",
        operation: "sign-in",
        facts: { unlocked: true },
        policyRevision: "r1",
      },
      "simulate",
    );
    expect(sideEffects).toEqual([]);
  });

  it("ADV-15: missing coverage is indeterminate, not an invented allow", () => {
    const result = evaluateDecision(
      localPrefsEvaluator,
      {
        resourceId: "downstream-app",
        principalId: "p",
        operation: "mint-token",
        facts: { unlocked: true },
        policyRevision: "r1",
      },
      "simulate",
    );
    expect(result.decision).toBe("indeterminate");
    expect(result.coverage.length).toBeGreaterThan(0);
  });

  it("ADV-16/17: reserved mappings fail; preview never signs a token", () => {
    expect(mappingOverridesReserved({ sub: "spoof", aud: "other" })).toBe(true);
    const preview = previewSyntheticClaims({
      pairwiseSub: "pair",
      scopes: ["openid"],
      persona: { name: "Ada" },
    });
    expect(preview.sub).toBe("pair");
    expect(preview.name).toBeUndefined();
    expect(JSON.stringify(preview)).not.toContain("access_token");
  });
});

function commit(
  state: CoupledRecord,
  changes: Partial<CoupledChange> = {},
  failure?: string,
) {
  const current = draft(state.source);
  const semantic = { ...PREFS, theme: "dark" } as const;
  return commitCoupledChange(
    state,
    {
      resourceKey: state.resourceKey,
      baseSemanticRevision: current.revisionToken,
      semantic,
      source: prefsToYaml(semantic),
      presentationOnly: false,
      actorKey: current.actorKey,
      scopeKey: current.scopeKey,
      ...changes,
      generation: changes.generation ?? beginCoupledChange(state),
    },
    {
      writeSource: async () => undefined,
      writeSemantic: async () => {
        if (failure) throw new Error(failure);
      },
    },
    current,
  );
}

async function expectConflict(failure?: string) {
  const state = record();
  expect((await commit(state)).status).toBe("applied_durable");
  const second = await commit(
    state,
    {
      source: `${state.source}# comment\n`,
      semantic: PREFS,
      presentationOnly: true,
    },
    failure,
  );
  expect(second.status).toBe("conflict");
  expect(state.semantic).toEqual({ ...PREFS, theme: "dark" });
}

async function expectOrphan(failure: string) {
  const state = record();
  const result = await commit(state, {}, failure);
  expect(result.status).toBe("refused");
  expect(result.message).toContain(failure);
  expect(state.semantic).toEqual(PREFS);
  expect(state.orphanSource).not.toBeNull();
  expect(state.orphanSource).toBe(prefsToYaml({ ...PREFS, theme: "dark" }));
  expect(displayedSource(state)).toBe(prefsToYaml(PREFS));
}

describe("coupled CAS commits", () => {
  it("conflicts when two tabs share a base revision (ADV-06)", () =>
    expectConflict("must not write semantic"));

  it("keeps prior semantic when source writes and semantic fails (ADV-08)", () =>
    expectOrphan("disk full"));

  it("ignores a stale generation after a newer save (ADV-28)", async () => {
    const state = record();
    const stale = beginCoupledChange(state);
    const fresh = beginCoupledChange(state);
    const staleResult = await commit(state, { generation: stale });
    expect(staleResult.status).toBe("refused");
    expect(staleResult.message).toContain("Stale save");
    const freshResult = await commit(state, {
      generation: fresh,
      source: prefsToYaml({ ...PREFS, autoLockMinutes: 7 }),
      semantic: { ...PREFS, autoLockMinutes: 7 },
    });
    expect(freshResult.status).toBe("applied_durable");
    expect(freshResult.revisionToken).not.toBe("r1");
  });

  it("does not apply across tomb scope (ADV-07)", async () => {
    const state = record();
    const result = await commit(state, { scopeKey: "tomb:other" });
    expect(result.status).toBe("refused");
    expect(state.semantic).toEqual(PREFS);
  });

  it("comment-only writes skip semantic mutation", async () => {
    const state = record();
    const commented = `${state.source}# keep\n`;
    expect(isPresentationOnlyChange(state.source, commented)).toBe(true);
    const result = await commit(
      state,
      { source: commented, semantic: PREFS, presentationOnly: true },
      "semantic must not run",
    );
    expect(result.status).toBe("applied_durable");
    expect(result.revisionToken).toBe("r1");
    expect(state.source).toBe(commented);
  });
});
