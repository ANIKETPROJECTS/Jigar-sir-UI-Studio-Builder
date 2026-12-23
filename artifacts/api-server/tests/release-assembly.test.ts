import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const assembler = fileURLToPath(new URL("../../../scripts/windows/assemble-release.mjs", import.meta.url));
const launcher = fileURLToPath(new URL("../../../scripts/windows/package-prism.ps1", import.meta.url));
const migrationNames = [
  "001_prb_schema.sql", "002_prb_permissions.sql", "003_prb_web_users.sql",
  "004_prb_web_clients.sql", "005_prb_permissions_archive.sql", "006_prb_employee.sql",
  "007_prb_project_employee.sql", "012_prb_company_isolation.sql",
  "013_prb_employee_company.sql", "014_prb_quote_internal_remarks.sql",
];

function put(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

test("Windows launcher stages dependencies by relative path on the repository drive", () => {
  const source = readFileSync(launcher, "utf8");
  assert.match(source, /Join-Path \$RepositoryRoot \$TemporaryName/);
  assert.match(source, /deploy --legacy "\.\\\$TemporaryName"/);
  assert.match(source, /Remove-Item -LiteralPath \$TemporaryRoot/);
});

test("release assembly excludes project source, maps and configuration and refuses overwrite", () => {
  const tmp = mkdtempSync(join(tmpdir(), "prism-release-test-"));
  try {
    const repo = join(tmp, "source");
    const script = join(repo, "scripts/windows/assemble-release.mjs");
    mkdirSync(dirname(script), { recursive: true });
    copyFileSync(assembler, script);
    put(join(repo, "artifacts/api-server/dist/index.mjs"), "console.log('bundled api');");
    put(join(repo, "artifacts/api-server/dist/index.mjs.map"), "private source map");
    put(join(repo, "artifacts/prism-pre-booking/dist/public/index.html"), "<html></html>");
    put(join(repo, "artifacts/prism-pre-booking/dist/public/web.config"), "<configuration/>");
    for (const name of migrationNames) put(join(repo, "artifacts/api-server/migrations", name), "-- fixture");
    put(join(repo, "artifacts/api-server/migrations/015_prb_preproject_storage.sql"), "-- candidate fixture");
    for (const name of [
      "009_prb_quote_line_discounts.sql", "010_prb_quote_carryforward_credit.sql",
      "011_prb_quote_gst_snapshot.sql",
    ]) put(join(repo, "artifacts/api-server/migrations/existing-schema-upgrades", name), "-- upgrade fixture");
    const deploy = join(tmp, "deployed");
    put(join(deploy, "node_modules/mssql/package.json"), '{"name":"mssql"}');
    put(join(deploy, "node_modules/@workspace/db/src/private.ts"), "project source");
    put(join(deploy, "node_modules/mssql/.env.production"), "SECRET=not-real");
    put(join(deploy, "node_modules/mssql/file.map"), "source map");
    const out = join(tmp, "release");
    const first = spawnSync(process.execPath, [script, deploy, out], { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    assert.ok(existsSync(join(out, "api/dist/index.mjs")));
    assert.ok(existsSync(join(out, "api/node_modules/mssql/package.json")));
    assert.ok(existsSync(join(out, "database/pending-review/015_prb_preproject_storage.sql")));
    assert.ok(existsSync(join(out, "database/README.md")));
    assert.ok(!existsSync(join(out, "database/existing-schema-upgrades")));
    assert.ok(!existsSync(join(out, "database/009_prb_quote_line_discounts.sql")));
    for (const name of migrationNames) assert.ok(existsSync(join(out, "database", name)));
    assert.ok(!existsSync(join(out, "api/dist/index.mjs.map")));
    assert.ok(!existsSync(join(out, "api/node_modules/@workspace")));
    assert.ok(!existsSync(join(out, "api/node_modules/mssql/.env.production")));
    assert.ok(!existsSync(join(out, "api/node_modules/mssql/file.map")));
    const second = spawnSync(process.execPath, [script, deploy, out], { encoding: "utf8" });
    assert.notEqual(second.status, 0);
    assert.ok(existsSync(join(out, "api/dist/index.mjs")));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
