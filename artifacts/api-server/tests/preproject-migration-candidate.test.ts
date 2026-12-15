import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const candidate = readFileSync(
  new URL("../migrations/do-not-run/015_prb_preproject_candidate.sql", import.meta.url),
  "utf8",
);
const migration = readFileSync(
  new URL("../migrations/015_prb_preproject_storage.sql", import.meta.url),
  "utf8",
);

test("candidate requires an explicit target and stops before database changes", () => {
  const guard = candidate.indexOf("Candidate migration: SQL Server integration testing and approval are required.");
  const firstCreate = candidate.indexOf("CREATE TABLE");
  assert.ok(guard > 0 && guard < firstCreate);
  assert.match(candidate, /DECLARE @ExpectedDatabase sysname\s*=\s*N'REPLACE_WITH_REVIEWED_DATABASE_NAME'/);
  assert.match(candidate, /DB_NAME\(\)\s*<>\s*@ExpectedDatabase/);
  assert.doesNotMatch(candidate, /^\s*USE\s+\[/im);
  assert.doesNotMatch(candidate, /^\s*GO\s*;?\s*$/im);
});

test("candidate adds only web-owned tables and preserves desktop project records", () => {
  assert.match(candidate, /CREATE TABLE mkt\.PRB_PreProject\s*\(/);
  assert.match(candidate, /CREATE TABLE mkt\.PRB_PreProjectEmployee\s*\(/);
  assert.match(candidate, /VersionNo IN \(8, 15\)/);
  assert.doesNotMatch(candidate, /\b(?:ALTER|DROP|DELETE\s+FROM|UPDATE|INSERT\s+INTO)\s+(?:\[?dbo\]?\.)/i);
});

test("storage migration requires an explicit matching database and changes no desktop objects", () => {
  assert.match(migration, /DECLARE @ExpectedDatabase sysname\s*=\s*N'REPLACE_WITH_APPROVED_DATABASE_NAME'/);
  assert.match(migration, /DB_NAME\(\)\s*<>\s*@ExpectedDatabase/);
  assert.doesNotMatch(migration, /^\s*USE\s+\[/im);
  assert.doesNotMatch(migration, /^\s*GO\s*;?\s*$/im);
  assert.doesNotMatch(migration, /\b(?:ALTER|DROP|DELETE\s+FROM|UPDATE|INSERT\s+INTO)\s+(?:\[?dbo\]?\.)/i);
  assert.match(migration, /ROLLBACK TRANSACTION/);
  assert.match(migration, /VersionNo IN \(8, 15\)/);
});
