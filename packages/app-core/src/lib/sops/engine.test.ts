/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import type { SopsFormat } from "./document.js";
import { SopsError, type SopsErrorCode } from "./errors.js";
import { parseJsonTree } from "./json-codec.js";
import { entry, scalarText } from "./model.js";
import type { SopsPolicy } from "./selectors.js";
import {
  NEVER,
  TestSession,
  newIdentities,
  newIdentity,
} from "./test-support.js";
import { parseYamlDocuments } from "./yaml-parse.js";

const fixed = { signal: NEVER, now: new Date("2026-09-21T12:00:00Z") };

async function expectCode<T>(task: Promise<T>, code: SopsErrorCode) {
  await expect(task).rejects.toMatchObject({ code });
}

function opened(
  session: TestSession,
  text: string,
  format: SopsFormat,
  identities: string[],
) {
  return session.engine.open(text, format, {
    identities,
    permit: session.permit(),
    signal: NEVER,
  });
}

async function local(
  format: SopsFormat = "yaml",
  policy?: Partial<SopsPolicy>,
) {
  const session = new TestSession();
  const { engine } = session;
  const id = await newIdentity();
  const extra = policy ? { policy } : undefined;
  const approval = await session.plan(format, [[id.recipient]], extra);
  const options = { ...approval, signal: NEVER };
  const encrypt = (text: string) =>
    engine.encryptNew(text, { ...approval, ...fixed });
  const open = (text: string, identity = id.identity) =>
    opened(session, text, format, [identity]);
  return { session, engine, id, options, encrypt, open };
}

describe("browser SOPS engine (local age)", () => {
  // #455 originally lost commentBefore when re-emitting a plain string key.
  it("preserves comments, refuses aliases and tags, and keeps a two-document stream (#455)", async () => {
    const { encrypt, open } = await local();
    async function check(text: string, ...fragments: string[]) {
      const { plaintext } = await open(text);
      for (const part of fragments) expect(plaintext).toContain(part);
      expect(plaintext).not.toContain("ENC[");
    }
    const commented = await encrypt(
      "# top note\nhello: world # trailing\ncount: 2\n",
    );
    await check(commented, "# top note", "# trailing", "hello: world");
    for (const refused of ["a: &x 1\nb: *x\n", "a: !!binary aGk=\n"]) {
      await expect(encrypt(refused)).rejects.toBeInstanceOf(SopsError);
    }

    const stream = await encrypt("hello: world\n---\ncount: 2\n");
    expect(stream).toContain("---\n");
    await check(stream, "hello: world", "count: 2");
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
    const { plaintext, inspection, report } = await open(cipher);
    expect(parseYamlDocuments(plaintext)).toEqual(parseYamlDocuments(plain));
    expect(inspection.encrypted).toBe(true);
    expect(report.openedGroups).toBe(1);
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
    const full = await encrypt(plain);
    await expectCode(open(changed(full)), "authentication_failed");
    const partial = await session.plan("yaml", [[id.recipient]], {
      policy: { macOnlyEncrypted: true },
    });
    const cipher2 = await engine.encryptNew(plain, { ...partial, ...fixed });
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
    const rejected = engine.encryptNew("a: 1\n", { ...options, plan: swapped });
    await expectCode(rejected, "unauthorized_policy");
    const cipher = await engine.encryptNew("a: 1\n", options);
    const { handle } = await open(cipher);
    const stalePermit = session.permit();
    session.generation += 1;
    expect(() => engine.plaintext(handle, stalePermit)).toThrow(SopsError);
    const save = engine.saveEdited(handle, "a: 2\n", session.permit(), NEVER);
    await expectCode(save, "stale_session");
    const wrongVault = session.permit("", "other-vault");
    const read = open(cipher).then((r) =>
      engine.plaintext(r.handle, wrongVault),
    );
    await expectCode(read, "stale_session");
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
    expect((await open(cipher)).plaintext).toBe("a: 1\n---\nb: 2\n");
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
    expect((await open(cipher)).plaintext).toBe(plain);
    const regexPlan = (encryptedRegex: string, format: SopsFormat = "yaml") =>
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

describe("browser SOPS key groups and selectors", () => {
  it("two-of-three age groups: any two open, one alone fails, repeats count once (SB-037, SB-038, SB-041)", async () => {
    const session = new TestSession();
    const at = await newIdentities(4);
    const groups = [
      [at(0).recipient, at(3).recipient],
      [at(1).recipient],
      [at(2).recipient],
    ];
    const plan = (shamirThreshold: number) =>
      session.plan("yaml", groups, { shamirThreshold });
    const options = { ...(await plan(2)), ...fixed };
    const cipher = await session.engine.encryptNew("hello: world\n", options);
    expect(cipher).toMatch(/shamir_threshold: 2/u);
    expect(cipher).toMatch(/key_groups:/u);
    const inspection = session.engine.inspect(cipher, "yaml");
    expect(inspection.keyGroups.length).toBe(3);
    expect(inspection.requiredGroups).toBe(2);
    const open = (...indices: number[]) => {
      const identities = indices.map((i) => at(i).identity);
      return opened(session, cipher, "yaml", identities);
    };
    for (const first of [0, 1]) {
      const result = await open(first, 2);
      expect(result.plaintext).toBe("hello: world\n");
    }
    // Two members of the same group are still one group.
    await expectCode(open(0), "insufficient_groups");
    await expectCode(open(0, 3), "insufficient_groups");
    for (const threshold of [4, 1])
      await expectCode(plan(threshold), "unauthorized_policy");
  });

  it("same-DEK save keeps every wrapper, including a foreign one it cannot open, and uses fresh nonces (SB-029, SB-042)", async () => {
    const { session, engine, encrypt, open } = await local();
    const cipher = await encrypt("a: one\nb: two\n");
    expect(cipher).toMatch(/\n {2}age:\n/u);
    const withKms = cipher.replace(
      "\n  age:\n",
      '\n  kms:\n    - arn: arn:aws:kms:us-east-1:111122223333:key/00000000-0000-4000-8000-000000000000\n      aws_profile: ""\n      created_at: "2026-09-21T12:00:00Z"\n      enc: AQICAHh\n  age:\n',
    );
    const { handle, inspection } = await open(withKms);
    const kinds = inspection.keyGroups[0]?.entries.map((e) => e.kind);
    expect(kinds).toEqual(["kms", "age"]);
    const saved = await engine.saveEdited(
      handle,
      "a: one\nb: three\n",
      session.permit(),
      NEVER,
      new Date("2026-09-21T13:00:00Z"),
    );
    expect(saved).toMatch(/arn:aws:kms:us-east-1:111122223333/u);
    expect(saved).toMatch(/enc: AQICAHh/u);
    const originalAge =
      /-----BEGIN AGE ENCRYPTED FILE-----[\s\S]*?-----END AGE ENCRYPTED FILE-----/u.exec(
        cipher,
      )?.[0];
    expect(
      originalAge && saved.includes(originalAge.split("\n")[1] ?? ""),
    ).toBe(true);
    const oldA = /a: (ENC\[[^\]]+\])/u.exec(cipher)?.[1];
    expect(oldA && saved.includes(oldA)).toBe(false);
    expect((await open(saved)).plaintext).toBe("a: one\nb: three\n");
  });

  it("rotation mints a new data key and rewraps every selected recipient (SB-030, SB-043)", async () => {
    const { session, engine, encrypt, open } = await local();
    const next = await newIdentity();
    const cipher = await encrypt("a: one\n");
    const { handle } = await open(cipher);
    const rotated = await session.plan("yaml", [[next.recipient]]);
    const output = await engine.rotate(handle, null, { ...rotated, ...fixed });
    await expectCode(open(output), "missing_identity");
    expect((await open(output, next.identity)).plaintext).toBe("a: one\n");
    // An invalid recipient anywhere in the plan fails before output (SB-031).
    expect(() => engine.inspect("a: 1\n", "yaml")).not.toThrow();
    const invalid = [[next.recipient, "age1notarealrecipient"]];
    await expectCode(session.plan("yaml", invalid), "invalid_recipient");
  });
});
