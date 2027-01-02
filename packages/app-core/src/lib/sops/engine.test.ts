/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { SopsError, type SopsErrorCode } from "./errors.js";
import { parseJsonTree } from "./json-codec.js";
import { entry, scalarText } from "./model.js";
import type { SopsPolicy } from "./selectors.js";
import { NEVER, TestSession, newIdentity } from "./test-support.js";
import { parseYamlDocuments } from "./yaml-parse.js";

const NOW = new Date("2026-09-21T12:00:00Z");

async function expectCode<T>(task: Promise<T>, code: SopsErrorCode) {
  await expect(task).rejects.toMatchObject({ code });
}

async function opened(
  session: TestSession,
  text: string,
  format: "yaml" | "json",
  identities: string[],
) {
  return session.engine.open(text, format, {
    identities,
    permit: session.permit(),
    signal: NEVER,
  });
}

async function local(
  format: "yaml" | "json" = "yaml",
  policy?: Partial<SopsPolicy>,
) {
  const session = new TestSession();
  const { engine } = session;
  const id = await newIdentity();
  const extra = policy ? { policy } : undefined;
  const approval = await session.plan(format, [[id.recipient]], extra);
  const options = { ...approval, signal: NEVER };
  const encrypt = (text: string) =>
    engine.encryptNew(text, { ...options, now: NOW });
  const open = (text: string, identity = id.identity) =>
    opened(session, text, format, [identity]);
  return { session, engine, id, options, encrypt, open };
}

describe("browser SOPS engine (local age)", () => {
  // Carried over from #455, which fixed these on the engine this branch
  // replaced: `YAMLMap.set()` stored a plain string key and silently dropped
  // `commentBefore` on every re-emit. This engine emits its own bytes, so the
  // defect cannot recur the same way — these keep the behaviour pinned anyway.
  it("preserves comments, refuses aliases and tags, and keeps a two-document stream (#455)", async () => {
    const { encrypt, open } = await local();
    const commented = await encrypt(
      "# top note\nhello: world # trailing\ncount: 2\n",
    );
    const back = await open(commented);
    expect(back.plaintext).toContain("# top note");
    expect(back.plaintext).toContain("# trailing");
    expect(back.plaintext).toContain("hello: world");
    expect(back.plaintext).not.toContain("ENC[");

    for (const refused of ["a: &x 1\nb: *x\n", "a: !!binary aGk=\n"]) {
      await expect(encrypt(refused)).rejects.toBeInstanceOf(SopsError);
    }

    const stream = await encrypt("hello: world\n---\ncount: 2\n");
    expect(stream).toContain("---\n");
    const streamBack = await open(stream);
    expect(streamBack.plaintext).toContain("hello: world");
    expect(streamBack.plaintext).toContain("count: 2");
    expect(streamBack.plaintext).not.toContain("ENC[");
  });

  it("round-trips YAML with comments, typed scalars, and the default suffix (SB-007, SB-013)", async () => {
    const { encrypt, open } = await local("yaml");
    const plain =
      '# head\nhello: world # inline\ncount: 2\nratio: 1.5\nflag: true\nwhen: 2001-12-14T21:59:43.1Z\nempty: ""\nnothing: null\nnote_unencrypted: visible\nlist:\n  # before\n  - a\n  - 3\nnested:\n  k: v\n';
    const cipher = await encrypt(plain);
    expect(cipher).toMatch(/ENC\[AES256_GCM,/u);
    expect(cipher).toMatch(/note_unencrypted: visible/u);
    expect(cipher).toMatch(/type:int\]/u);
    expect(cipher).toMatch(/type:float\]/u);
    expect(cipher).toMatch(/type:bool\]/u);
    expect(cipher).toMatch(/type:time\]/u);
    expect(cipher).toMatch(/#ENC\[AES256_GCM,[^\]]*type:comment\]/u);
    expect(cipher).toMatch(/lastmodified: "2026-09-21T12:00:00Z"/u);
    expect(cipher).toMatch(/version: 3\.13\.3/u);
    expect(cipher).not.toMatch(/world|visible2/u);
    const result = await open(cipher);
    expect(parseYamlDocuments(result.plaintext)).toEqual(
      parseYamlDocuments(plain),
    );
    expect(result.inspection.encrypted).toBe(true);
    expect(result.report.openedGroups).toBe(1);
  });

  it("round-trips JSON with ordered numeric keys and exact integers (SB-008, SB-009)", async () => {
    const { encrypt, open } = await local("json");
    const plain =
      '{"10":"a","2":"b","01":"c","__proto__":"d","big":9223372036854775807,"neg":-0,"f":1.0,"arr":[1,{"x":null}],"e":{}}';
    const cipher = await encrypt(plain);
    expect(cipher.indexOf('"10"')).toBeLessThan(cipher.indexOf('"2"'));
    const result = await open(cipher);
    expect(parseJsonTree(result.plaintext)).toEqual(
      parseJsonTree(
        '{"10":"a","2":"b","01":"c","__proto__":"d","big":9223372036854775807,"neg":0,"f":1.0,"arr":[1,{"x":null}],"e":{}}',
      ),
    );
    expect(result.plaintext).toMatch(/9223372036854775807/u);
  });

  it("refuses a wrong identity, a tampered value, a swapped value, and a changed timestamp (SB-022, SB-023, SB-024)", async () => {
    const { encrypt, open } = await local();
    const other = await newIdentity();
    const cipher = await encrypt("a: one\nb: two\n");
    await expectCode(open(cipher, other.identity), "missing_identity");
    const values = [...cipher.matchAll(/^(a|b): (ENC\[[^\]]+\])$/gmu)].map(
      (match) => match[2] ?? "",
    );
    const swapped = cipher
      .replace(`a: ${values[0]}`, `a: ${values[1]}`)
      .replace(`b: ${values[1]}`, `b: ${values[0]}`);
    const tampered = cipher.replace(
      /(a: ENC\[AES256_GCM,data:)([^,]+)/u,
      (_, head: string, data: string) =>
        `${head}${data.slice(0, -1)}${data.endsWith("A") ? "B" : "A"}`,
    );
    const retimed = cipher.replace(
      'lastmodified: "2026-09-21T12:00:00Z"',
      'lastmodified: "2026-09-21T12:00:01Z"',
    );
    const noMac = cipher.replace(/mac: ENC\[[^\]]+\]/u, 'mac: ""');
    for (const changed of [swapped, tampered, retimed, noMac]) {
      await expectCode(open(changed), "authentication_failed");
    }
  });

  it("detects a moved clear value under the default MAC but not under mac_only_encrypted (SB-025, SB-026)", async () => {
    const { session, engine, id, open, encrypt } = await local();
    const plain = "secret: s\npublic_unencrypted: p\n";
    const changed = (cipher: string) =>
      cipher.replace("public_unencrypted: p", "public_unencrypted: q");
    await expectCode(
      open(changed(await encrypt(plain))),
      "authentication_failed",
    );
    const partial = await session.plan("yaml", [[id.recipient]], {
      policy: { macOnlyEncrypted: true },
    });
    const cipher2 = await engine.encryptNew(plain, {
      ...partial,
      signal: NEVER,
      now: NOW,
    });
    expect(cipher2).toMatch(/mac_only_encrypted: true/u);
    const result = await open(changed(cipher2));
    expect(result.plaintext).toMatch(/public_unencrypted: q/u);
    expect(result.inspection.integrityMode).toBe("encrypted-values-only");
  });

  it("binds an approval to the exact plan and refuses stale sessions (SB-049, SB-061)", async () => {
    const { session, engine, options, open } = await local();
    const other = await newIdentity();
    const swapped = {
      ...options.plan,
      groups: [[{ kind: "age" as const, recipient: other.recipient }]],
    };
    await expect(
      engine.encryptNew("a: 1\n", { ...options, plan: swapped }),
    ).rejects.toMatchObject({ code: "unauthorized_policy" });
    const cipher = await engine.encryptNew("a: 1\n", options);
    const result = await open(cipher);
    const stalePermit = session.permit();
    session.generation += 1;
    expect(() => engine.plaintext(result.handle, stalePermit)).toThrow(
      SopsError,
    );
    await expect(
      engine.saveEdited(result.handle, "a: 2\n", session.permit(), NEVER),
    ).rejects.toMatchObject({ code: "stale_session" });
    const wrongVault = session.permit("", "other-vault");
    await expect(
      open(cipher).then((r) => engine.plaintext(r.handle, wrongVault)),
    ).rejects.toMatchObject({ code: "stale_session" });
  });

  it("inspection is inert and reports groups without opening anything (SB-050)", async () => {
    const { engine, id, options } = await local("json");
    const cipher = await engine.encryptNew('{"k":"v"}', options);
    const inspection = engine.inspect(cipher, "json");
    expect(inspection).toMatchObject({
      encrypted: true,
      version: "3.13.3",
      requiredGroups: 1,
    });
    expect(inspection.keyGroups[0]?.entries[0]).toMatchObject({
      kind: "age",
      locator: id.recipient,
      browserOpenable: true,
    });
    expect(engine.inspect('{"k":"v"}', "json").encrypted).toBe(false);
    expect(() => engine.inspect("- a\n", "yaml")).toThrow(SopsError);
  });

  it("refuses reserved keys, duplicate metadata, and out-of-profile syntax before any key work (SB-016, SB-017, SB-018)", async () => {
    const { engine, open, options } = await local();
    for (const [text, code] of [
      ["sops: {x: 1}\na: 1\n", "invalid_document"],
      ["a: 1\na: 2\n", "duplicate_key"],
      ["a: &x 1\nb: *x\n", "unsupported_feature"],
      ["1: x\n", "unsupported_feature"],
    ] as const) {
      await expectCode(engine.encryptNew(text, options), code);
    }
    const cipher = await engine.encryptNew("a: 1\n---\nb: 2\n", options);
    expect(cipher.match(/^---$/gmu)?.length).toBe(1);
    const conflicting = cipher.replace(
      /version: 3\.13\.3\n$/u,
      "version: 3.13.2\n",
    );
    expect(conflicting).not.toBe(cipher);
    await expectCode(open(conflicting), "invalid_metadata");
    const result = await open(cipher);
    expect(result.plaintext).toBe("a: 1\n---\nb: 2\n");
    const bothSelectors = cipher.replace(
      "\n  unencrypted_suffix: _unencrypted\n",
      "\n  unencrypted_suffix: _unencrypted\n  encrypted_regex: ^a$\n",
    );
    expect(bothSelectors).not.toBe(cipher);
    await expectCode(open(bothSelectors), "invalid_metadata");
  });

  it("encrypted comment selectors and regex selectors follow the comments stack (SB-045, SB-046, SB-047)", async () => {
    const { session, id, open, encrypt } = await local("yaml", {
      unencryptedSuffix: "",
      encryptedCommentRegex: "sops:enc",
    });
    const plain =
      "# sops:enc\nsecret_a: one\n# plain\npublic_b: two\nnested:\n  # sops:enc\n  inner: three\n  other: four\nlist:\n  # sops:enc\n  - five\n  - six\n";
    const cipher = await encrypt(plain);
    expect(cipher).toMatch(/^# sops:enc\nsecret_a: ENC\[/u);
    expect(cipher).toMatch(/public_b: two/u);
    expect(cipher).toMatch(/other: four/u);
    expect(cipher).toMatch(/- six/u);
    expect(cipher).toMatch(/ {2}- ENC\[/u);
    const result = await open(cipher);
    expect(result.plaintext).toBe(plain);
    const regexPlan = (
      encryptedRegex: string,
      format: "yaml" | "json" = "yaml",
    ) =>
      session.plan(format, [[id.recipient]], {
        policy: { unencryptedSuffix: "", encryptedRegex },
      });
    // Nested quantifiers are supported. Unsupported syntax must be refused.
    await expect(regexPlan("(a+)+$")).resolves.toBeTruthy();
    for (const pattern of ["(?i)a", "(?=a)"]) {
      await expectCode(regexPlan(pattern), "unsupported_feature");
    }
    const regex = await regexPlan("^(pw|token)$", "json");
    const json = await session.engine.encryptNew(
      '{"pw":"x","name":"n","o":{"token":"t","x":1}}',
      { ...regex, signal: NEVER },
    );
    expect(json).toMatch(/"name": "n"/u);
    expect(json).toMatch(/"x": 1/u);
    expect(json).not.toMatch(/"pw": "x"/u);
    const root = parseJsonTree(
      (await opened(session, json, "json", [id.identity])).plaintext,
    );
    expect(scalarText(entry(entry(root, "o") ?? root, "token"))).toBe("t");
  });
});
