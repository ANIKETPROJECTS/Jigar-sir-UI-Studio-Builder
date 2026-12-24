import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const migrationRoot = fileURLToPath(new URL("../migrations", import.meta.url));

function sqlFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "v1" ? [] : sqlFiles(fullPath);
    return entry.isFile() && entry.name.toLowerCase().endsWith(".sql") ? [fullPath] : [];
  });
}

function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*--.*$/gm, "");
}

test("current migrations target a selected database without SQLCMD or USE", () => {
  const files = sqlFiles(migrationRoot);
  assert.ok(files.length >= 16);
  for (const path of files) {
    const sql = readFileSync(path, "utf8");
    assert.match(sql, /DECLARE\s+@ExpectedDatabase\s+sysname/i, `${path} needs an editable database name`);
    assert.match(sql, /DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i, `${path} needs a selected-database guard`);
    assert.doesNotMatch(sql, /^\s*:setvar\b/im, `${path} must not require SQLCMD Mode`);
    assert.doesNotMatch(sql, /\$\([A-Za-z_][A-Za-z0-9_]*\)/, `${path} must not use SQLCMD substitution`);
    assert.doesNotMatch(sql, /^\s*USE\s+\[/im, `${path} must not switch databases`);

    const executableSql = withoutComments(sql);
    if (!path.endsWith("016_prb_retire_web_client_tables.sql")) {
      assert.doesNotMatch(executableSql, /^\s*DELETE\s+(?:[\w]+\s+FROM|FROM)\b/im, `${path} must not delete rows`);
      assert.doesNotMatch(executableSql, /^\s*TRUNCATE\b/im, `${path} must not truncate data`);
      assert.doesNotMatch(executableSql, /^\s*DROP\s+(?:TABLE|DATABASE|SCHEMA)\b/im, `${path} must not drop data objects`);
    }
    if (!path.endsWith("016_prb_retire_web_client_tables.sql")) {
      assert.doesNotMatch(executableSql, /^\s*UPDATE\s+(?:\[?dbo\]?\.|dbo\.)/im, `${path} must not update legacy dbo rows`);
    }
  }
});

test("client-table retirement migrates web-only records before dropping their tables", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "016_prb_retire_web_client_tables.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /INSERT INTO dbo\.mCustomer/i);
  assert.match(sql, /INSERT INTO dbo\.mContact/i);
  assert.match(sql, /INSERT INTO dbo\.mCustomer_Contact/i);
  assert.match(sql, /MCUSTOMER!PKCUSTID/);
  assert.match(sql, /MCONTACT!PKCONTID/);
  assert.match(sql, /UPDATE e\s+SET fkCustId = clientMap\.NewId/i);
  assert.match(sql, /UPDATE p\s+SET fkContId = contactMap\.NewId/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_WebClientContact/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_WebContact/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_WebClient/i);
  assert.doesNotMatch(sql, /DROP TABLE dbo\./i);
  assert.doesNotMatch(sql, /DELETE FROM dbo\.(?:mCustomer|mContact|mCustomer_Contact|mProject)/i);
  assert.doesNotMatch(sql, /UPDATE dbo\.(?:mCustomer|mContact|mCustomer_Contact|mProject)/i);
  assert.match(sql, /UPDATE dbo\.IdSerial/i);
});

test("V1 archive preserves the old scripts and destructive one-off is disabled in active migrations", () => {
  const original = readFileSync(join(migrationRoot, "v1/do-not-run/008_admin_prism_project18.sql"), "utf8");
  assert.match(original, /DELETE FROM dbo\.mProject/i);
  assert.match(readFileSync(join(migrationRoot, "v1/002_prb_permissions.sql"), "utf8"), /^:setvar/m);
  const activeOneOff = readFileSync(join(migrationRoot, "do-not-run/008_admin_prism_project18.sql"), "utf8");
  assert.match(activeOneOff, /DISABLED/i);
  assert.doesNotMatch(withoutComments(activeOneOff), /^\s*DELETE\s+/im);
});

test("company migration inserts the demo company only into an empty table", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "012_prb_company_isolation.sql"), "utf8"));
  assert.match(sql, /IF NOT EXISTS\s*\(\s*SELECT 1 FROM dbo\.mCompany WITH \(UPDLOCK, HOLDLOCK\)\s*\)\s*BEGIN\s*INSERT INTO dbo\.mCompany/i);
  assert.match(sql, /Demo Studios Pvt\. Ltd/);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+dbo\.mCompany/im);
  assert.doesNotMatch(sql, /^\s*DELETE\s+(?:\w+\s+FROM|FROM)\s+dbo\.mCompany/im);
});

test("permissions migration accepts a complete existing web schema without a version marker", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "002_prb_permissions.sql"), "utf8"));
  assert.doesNotMatch(sql, /PRB_SchemaVersion|VersionNo/i);
  assert.match(sql, /DECLARE\s+@RequiredMktTables\s+TABLE/i);
  assert.match(sql, /OBJECT_ID\(N'mkt\.'\s*\+\s*QUOTENAME\(requiredTable\.\[TableName\]\),\s*N'U'\)/i);
  assert.match(sql, /PRB_AuditLog/);
});
