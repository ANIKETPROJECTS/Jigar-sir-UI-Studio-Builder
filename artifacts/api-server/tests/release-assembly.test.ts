import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const assembler = fileURLToPath(new URL("../../../scripts/windows/assemble-release.mjs", import.meta.url));
const launcher = fileURLToPath(new URL("../../../scripts/windows/package-prism.ps1", import.meta.url));
const websiteConfig = fileURLToPath(new URL("../../../artifacts/prism-pre-booking/public/web.config", import.meta.url));
const websiteIndex = fileURLToPath(new URL("../../../artifacts/prism-pre-booking/index.html", import.meta.url));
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

test("IIS returns 404 for missing assets and the bootstrap logs module failures", () => {
  const config = readFileSync(websiteConfig, "utf8");
  const missingAssetsRule = config.indexOf('name="PRISM missing static asset or release manifest"');
  const historyFallback = config.indexOf('name="PRISM frontend history fallback"');
  assert.ok(missingAssetsRule >= 0 && missingAssetsRule < historyFallback);
  assert.match(config, /statusCode="404"/);

  const html = readFileSync(websiteIndex, "utf8");
  assert.match(html, /addEventListener\('error'/);
  assert.match(html, /\[PRISM asset load diagnostic\]/);
  assert.match(html, /method: 'HEAD'/);
  assert.match(html, /prism-release-manifest\.json/);
});

test("release assembly excludes project source, maps and configuration and refuses overwrite", () => {
  const tmp = mkdtempSync(join(tmpdir(), "prism-release-test-"));
  try {
    const repo = join(tmp, "source");
    const script = join(repo, "scripts/windows/assemble-release.mjs");
    mkdirSync(dirname(script), { recursive: true });
    copyFileSync(assembler, script);
    put(join(repo, "artifacts/api-server/dist/index.mjs"), "console.log('bundled api');");
    put(join(repo, "artifacts/api-server/dist/backfill-audit-display.mjs"), "console.log('audit display backfill');");
    put(join(repo, "artifacts/api-server/dist/index.mjs.map"), "private source map");
    put(join(repo, "artifacts/prism-pre-booking/dist/public/index.html"), [
      '<html><head><script type="module" src="/assets/index-test.js"></script>',
      '<link rel="stylesheet" href="/assets/index-test.css"></head></html>',
    ].join(""));
    put(join(repo, "artifacts/prism-pre-booking/dist/public/assets/index-test.js"), "console.log('release fixture');");
    put(join(repo, "artifacts/prism-pre-booking/dist/public/assets/index-test.css"), "body { color: black; }");
    put(join(repo, "artifacts/prism-pre-booking/dist/public/web.config"), "<configuration/>");
    for (const name of migrationNames) put(join(repo, "artifacts/api-server/migrations", name), "-- fixture");
    put(join(repo, "artifacts/api-server/migrations/016_prb_retire_web_client_tables.sql"), "-- consolidation fixture");
    put(join(repo, "artifacts/api-server/migrations/017_prb_use_legacy_user_accounts.sql"), "-- account fixture");
    put(join(repo, "artifacts/api-server/migrations/018_prb_drop_webuser.sql"), "-- retirement fixture");
    put(join(repo, "artifacts/api-server/migrations/019_prb_use_legacy_project_master.sql"), "-- project retirement fixture");
    put(join(repo, "artifacts/api-server/migrations/020_prb_employee_permanent_delete.sql"), "-- employee purge permission fixture");
    put(join(repo, "artifacts/api-server/migrations/021_prb_employee_account_creation.sql"), "-- employee account fixture");
    put(join(repo, "artifacts/api-server/migrations/022_prb_retire_company_membership.sql"), "-- company membership retirement fixture");
    put(join(repo, "artifacts/api-server/migrations/023_prb_consolidate_action_rights.sql"), "-- action rights consolidation fixture");
    put(join(repo, "artifacts/api-server/migrations/024_prb_retire_message_tables.sql"), "-- message table retirement fixture");
    put(join(repo, "artifacts/api-server/migrations/025_prb_use_legacy_combo_data.sql"), "-- legacy lookup retirement fixture");
    put(join(repo, "artifacts/api-server/migrations/026_prb_use_legacy_idserial.sql"), "-- legacy id serial fixture");
    put(join(repo, "artifacts/api-server/migrations/027_prb_audit_company_in_audit_log.sql"), "-- audit company fixture");
    put(join(repo, "artifacts/api-server/migrations/028_prb_audit_readable_values.sql"), "-- audit display fixture");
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
    assert.ok(existsSync(join(out, "api/dist/backfill-audit-display.mjs")));
    assert.ok(existsSync(join(out, "api/node_modules/mssql/package.json")));
    assert.ok(existsSync(join(out, "website/assets/index-test.js")));
    assert.ok(existsSync(join(out, "website/assets/index-test.css")));
    assert.ok(existsSync(join(out, "database/pending-review/016_prb_retire_web_client_tables.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/017_prb_use_legacy_user_accounts.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/018_prb_drop_webuser.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/019_prb_use_legacy_project_master.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/020_prb_employee_permanent_delete.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/021_prb_employee_account_creation.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/022_prb_retire_company_membership.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/023_prb_consolidate_action_rights.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/024_prb_retire_message_tables.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/025_prb_use_legacy_combo_data.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/026_prb_use_legacy_idserial.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/027_prb_audit_company_in_audit_log.sql")));
    assert.ok(existsSync(join(out, "database/pending-review/028_prb_audit_readable_values.sql")));
    assert.ok(!existsSync(join(out, "database/pending-review/015_prb_preproject_storage.sql")));
    assert.ok(existsSync(join(out, "database/README.md")));
    const databaseReadme = readFileSync(join(out, "database/README.md"), "utf8");
    assert.match(databaseReadme, /016_prb_retire_web_client_tables\.sql/);
    assert.match(databaseReadme, /019_prb_use_legacy_project_master\.sql/);
    assert.match(databaseReadme, /020_prb_employee_permanent_delete\.sql/);
    assert.match(databaseReadme, /021_prb_employee_account_creation\.sql/);
    assert.match(databaseReadme, /020 grants the PRISM application role DELETE permission/i);
    assert.match(databaseReadme, /022 validates company links, then drops only mkt\.PRB_CompanyMembership/i);
    assert.match(databaseReadme, /023 copies create\/edit\/delete permissions into ActionCode rows in/i);
    assert.match(databaseReadme, /024 drops only empty mkt\.PRB_MessageOut and mkt\.PRB_MsgTemplate/i);
    assert.match(databaseReadme, /025 copies company-scoped lookup values into dbo\.VCComboData without changing its columns/i);
    assert.match(databaseReadme, /028 adds OldValueText and NewValueText while keeping the original audit JSON unchanged/i);
    assert.match(databaseReadme, /Back up and rehearse it on a restored database/i);
    const websiteManifest = JSON.parse(readFileSync(join(out, "website/prism-release-manifest.json"), "utf8"));
    assert.ok(websiteManifest.releaseId);
    assert.deepEqual(websiteManifest.referencedFiles, ["assets/index-test.css", "assets/index-test.js"]);
    assert.ok(websiteManifest.files.some((file: { path: string }) => file.path === "assets/index-test.js"));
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

    put(
      join(repo, "artifacts/prism-pre-booking/dist/public/index.html"),
      '<html><script type="module" src="/assets/index-missing.js"></script></html>',
    );
    const incompleteOut = join(tmp, "incomplete-release");
    const incomplete = spawnSync(process.execPath, [script, deploy, incompleteOut], { encoding: "utf8" });
    assert.notEqual(incomplete.status, 0);
    assert.match(incomplete.stderr, /index-missing\.js/);
    assert.ok(!existsSync(incompleteOut));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
