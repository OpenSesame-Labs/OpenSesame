import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, expect, it } from "vitest";

const migrationsFolder = fileURLToPath(new URL("../drizzle/", import.meta.url));
let client: PGlite;

beforeEach(async () => {
  client = new PGlite();
  await client.waitReady;
});
afterEach(() => client.close());

// Stop at a historical journal entry, or apply every remaining migration.
async function upgrade(through?: number) {
  const db = drizzle(client);
  if (through === undefined) return migrate(db, { migrationsFolder });
  const folder = fs.mkdtempSync(join(tmpdir(), "os-migrate-"));
  try {
    fs.cpSync(migrationsFolder, folder, {
      recursive: true,
      mode: fs.constants.COPYFILE_FICLONE,
      filter: (path) => !path.endsWith("_snapshot.json"),
    });
    const path = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(fs.readFileSync(path, "utf8"));
    journal.entries = journal.entries.filter(
      ({ idx }: { idx: number }) => idx <= through,
    );
    fs.writeFileSync(path, JSON.stringify(journal));
    await migrate(db, { migrationsFolder: folder });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

async function rows<T>(sql: string) {
  return (await client.query<T>(sql)).rows;
}

const organization = `
  INSERT INTO principals (id, state, assurance) VALUES ('p1', 'active', 'verified');
  INSERT INTO organizations (id, slug, display_name, state, created_by)
  VALUES ('org', 'org', 'Organization', 'active', 'p1');
`;

it("upgrades existing memberships and gives later inserts a new incarnation", async () => {
  const legacy = {
    incarnation: "00000000-0000-4000-8000-000000000001",
    authority_revision: "00000000-0000-4000-8000-000000000002",
  };
  await upgrade(33);
  await client.exec(`
    ${organization}
    INSERT INTO principals (id, state, assurance) VALUES ('p2', 'active', 'verified');
    INSERT INTO organization_memberships (organization_id, principal_id, role)
    VALUES ('org', 'p1', 'owner'), ('org', 'p2', 'member');
  `);
  await upgrade();
  const existing = await rows(
    "SELECT principal_id, incarnation, authority_revision FROM organization_memberships ORDER BY principal_id",
  );
  expect(existing).toEqual(
    ["p1", "p2"].map((principal_id) => ({ principal_id, ...legacy })),
  );

  // An old-version writer omits both columns when recreating the membership.
  const member = "organization_id = 'org' AND principal_id = 'p2'";
  const readMember = () =>
    rows<typeof legacy>(
      `SELECT incarnation, authority_revision FROM organization_memberships WHERE ${member}`,
    );
  await client.exec(`
    DELETE FROM organization_memberships WHERE ${member};
    INSERT INTO organization_memberships (organization_id, principal_id, role)
    VALUES ('org', 'p2', 'member');
  `);
  const [replacement] = await readMember();
  const token = replacement?.incarnation;
  expect(token).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(token).not.toBe(legacy.incarnation);
  expect(replacement?.authority_revision).not.toBe(legacy.authority_revision);
  const staleDelete = await client.query(
    `DELETE FROM organization_memberships WHERE ${member} AND incarnation = $1 RETURNING principal_id`,
    [legacy.incarnation],
  );
  expect(staleDelete.rows).toHaveLength(0);
  await upgrade();
  expect((await readMember())[0]?.incarnation).toBe(token);
}, 60_000);

it("repairs SCIM objects skipped by an upgrade from migration 0026", async () => {
  await upgrade(26);
  await client.exec(`
    ${organization}
    INSERT INTO scim_users (id, organization_id, user_name, active)
    VALUES ('user', 'org', 'user@example.com', true);
  `);

  const tables =
    "SELECT to_regclass('public.scim_groups')::text AS groups, to_regclass('public.scim_group_role_mappings')::text AS mappings";
  const columns =
    "SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'oauth_clients' AND column_name = 'token_endpoint_jwks'";

  await upgrade(34);
  expect((await rows(tables))[0]).toEqual({ groups: null, mappings: null });
  expect(await rows(columns)).toEqual([]);

  await upgrade();
  expect((await rows(tables))[0]).toEqual({
    groups: "scim_groups",
    mappings: "scim_group_role_mappings",
  });
  expect(await rows(columns)).toEqual([{ name: "token_endpoint_jwks" }]);
  const existing = await rows<{ revision: string }>(
    "SELECT revision FROM scim_users WHERE id = 'user'",
  );
  expect(existing[0]?.revision).toBe("00000000-0000-0000-0000-000000000000");
  await client.exec(
    "INSERT INTO scim_groups (id, organization_id, display_name) VALUES ('group', 'org', 'Group')",
  );
  await expect(
    client.exec(
      "INSERT INTO scim_groups (id, organization_id, display_name) VALUES ('bad', 'missing', 'Group')",
    ),
  ).rejects.toThrow();
  await upgrade();
}, 60_000);

/**
 * Migration 0038 indexes `audit_events.digest`, which the audit predecessor
 * lookup (`getByDigest`) filters on for every chained append.
 */
async function digestIndexes(): Promise<string[]> {
  const result = await rows<{ indexdef: string }>(
    `select indexdef from pg_indexes
     where tablename = 'audit_events' and indexname = 'audit_events_digest_idx'`,
  );
  return result.map((row) => row.indexdef);
}

it("indexes the digest the predecessor lookup filters on", async () => {
  await upgrade();
  expect(await digestIndexes()).toEqual([
    expect.stringMatching(/USING btree \(digest\)$/u),
  ]);
  await client.exec("set enable_seqscan = off");
  const plan = await rows<{ "QUERY PLAN": string }>(
    "explain select * from audit_events where digest = 'sha256:x' limit 1",
  );
  expect(plan.map((row) => row["QUERY PLAN"]).join("\n")).toMatch(
    /audit_events_digest_idx/u,
  );
});

it("keeps an index an operator already built concurrently", async () => {
  await upgrade(37);
  expect(await digestIndexes()).toEqual([]);
  await client.exec(
    `create index concurrently "audit_events_digest_idx" on "audit_events" using btree ("digest")`,
  );
  await upgrade();
  expect(await digestIndexes()).toHaveLength(1);
});
