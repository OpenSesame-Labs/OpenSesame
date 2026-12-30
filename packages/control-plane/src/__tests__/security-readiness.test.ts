import * as schema from "@opensesame/database/schema";
import { overlapCast } from "@opensesame/os-domain";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { verifySecurityDatabase } from "../repos/security-readiness.js";
import { type SuiteDatabase, useSuiteDatabase } from "./migrated-pglite.js";

let db: SuiteDatabase;
useSuiteDatabase((database) => {
  db = database;
});

it("checks every security store and leaves no readiness record", async () => {
  await verifySecurityDatabase(overlapCast(db));
  expect(await db.select().from(schema.oidcPayloads)).toEqual([]);
  // OIDC still works, but a missing credential store makes readiness fail.
  await db.execute(sql`DROP TABLE ${schema.authenticationCredentials}`);
  expect(await db.select().from(schema.oidcPayloads)).toEqual([]);
  await expect(verifySecurityDatabase(overlapCast(db))).rejects.toThrow();
  expect(await db.select().from(schema.oidcPayloads)).toEqual([]);
});
