import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Assembly is separate from the Windows launcher so its safety rules can be
// exercised on other platforms too. It only accepts a fresh output directory.
const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [deployedArg, outputArg] = process.argv.slice(2);
if (!deployedArg || !outputArg) throw new Error("Usage: node assemble-release.mjs <pnpm-deploy-directory> <new-output-directory>");
const deployed = resolve(deployedArg);
const output = resolve(outputArg);
if (existsSync(output)) throw new Error("The output directory already exists; choose a new name.");
if (output === repository || output.startsWith(repository + sep)) {
  throw new Error("Choose an output directory outside the source repository.");
}

const apiDist = join(repository, "artifacts/api-server/dist");
const webDist = join(repository, "artifacts/prism-pre-booking/dist/public");
const modules = join(deployed, "node_modules");
for (const path of [join(apiDist, "index.mjs"), join(webDist, "index.html"), join(webDist, "web.config"), join(modules, "mssql", "package.json")]) {
  if (!existsSync(path)) throw new Error(`Required build or runtime file is missing: ${path}`);
}
const bundle = readFileSync(join(apiDist, "index.mjs"), "utf8");
if (bundle.includes("prismrelay@") || bundle.includes("UserKnownHostsFile") || bundle.includes("SSH local forward")) {
  throw new Error("The API build contains development SSH relay code; build with NODE_ENV=production first.");
}
if (/from\s+["']@workspace\/|require\s*\(\s*["']@workspace\//.test(bundle)) {
  throw new Error("The API bundle still imports workspace source packages; refusing to package it.");
}

const excluded = new Set([".bin", ".pnpm", "@workspace", ".git"]);
function copyTree(source, destination, root) {
  const info = lstatSync(source);
  if (info.isSymbolicLink()) throw new Error(`Runtime package contains a symbolic link: ${relative(root, source)}`);
  if (info.isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const entry of readdirSync(source)) {
      if (excluded.has(entry)) continue;
      copyTree(join(source, entry), join(destination, entry), root);
    }
    return;
  }
  const name = basename(source).toLowerCase();
  if (name.endsWith(".map") || name === ".env" || name.startsWith(".env.") || name === "database.env" || name === "application.env") return;
  cpSync(source, destination);
}

function listFiles(root, current = root) {
  const files = [];
  for (const entry of readdirSync(current)) {
    const path = join(current, entry);
    if (lstatSync(path).isDirectory()) files.push(...listFiles(root, path));
    else if (lstatSync(path).isFile()) files.push(path);
  }
  return files;
}

function createWebsiteManifest(websiteRoot) {
  const html = readFileSync(join(websiteRoot, "index.html"), "utf8");
  const referencedFiles = new Set();
  for (const [, reference] of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    let assetUrl;
    try {
      assetUrl = new URL(reference, "https://prism-release.invalid/");
    } catch {
      continue;
    }
    if (assetUrl.origin !== "https://prism-release.invalid" || assetUrl.pathname === "/") continue;
    const relativePath = decodeURIComponent(assetUrl.pathname).replace(/^\/+/, "");
    if (relativePath.startsWith("api/")) continue;
    const path = resolve(websiteRoot, relativePath);
    if (!path.startsWith(websiteRoot + sep) || !existsSync(path) || !lstatSync(path).isFile()) {
      throw new Error(`Built website index references a missing local file: ${relativePath}`);
    }
    if (lstatSync(path).size === 0) {
      throw new Error(`Built website index references an empty local file: ${relativePath}`);
    }
    referencedFiles.add(relativePath);
  }

  const files = listFiles(websiteRoot)
    .map((path) => {
      const bytes = readFileSync(path);
      return {
        path: relative(websiteRoot, path).split(sep).join("/"),
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  const referenced = [...referencedFiles].sort();
  const releaseId = createHash("sha256")
    .update(JSON.stringify(files))
    .digest("hex")
    .slice(0, 16);
  const manifest = { app: "PRISM Pre-Booking", releaseId, referencedFiles: referenced, files };
  writeFileSync(join(websiteRoot, "prism-release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

try {
  mkdirSync(output, { recursive: true });
  copyTree(apiDist, join(output, "api", "dist"), apiDist);
  copyTree(modules, join(output, "api", "node_modules"), modules);
  const websiteRoot = join(output, "website");
  copyTree(webDist, websiteRoot, webDist);
  createWebsiteManifest(websiteRoot);
  mkdirSync(join(output, "database"), { recursive: true });
  const migrationNames = [
    "001_prb_schema.sql", "002_prb_permissions.sql", "003_prb_web_users.sql",
    "004_prb_web_clients.sql", "005_prb_permissions_archive.sql",
    "006_prb_employee.sql", "007_prb_project_employee.sql",
    "012_prb_company_isolation.sql", "013_prb_employee_company.sql",
    "014_prb_quote_internal_remarks.sql",
  ];
  const migrationRoot = join(repository, "artifacts/api-server/migrations");
  for (const name of migrationNames) cpSync(join(migrationRoot, name), join(output, "database", name));
  mkdirSync(join(output, "database", "pending-review"));
  cpSync(
    join(migrationRoot, "016_prb_retire_web_client_tables.sql"),
    join(output, "database", "pending-review", "016_prb_retire_web_client_tables.sql"),
  );
  for (const name of [
    "017_prb_use_legacy_user_accounts.sql",
    "018_prb_drop_webuser.sql",
    "019_prb_use_legacy_project_master.sql",
    "020_prb_employee_permanent_delete.sql",
    "021_prb_employee_account_creation.sql",
    "022_prb_retire_company_membership.sql",
    "023_prb_consolidate_action_rights.sql",
    "024_prb_retire_message_tables.sql",
    "025_prb_use_legacy_combo_data.sql",
    "026_prb_use_legacy_idserial.sql",
    "027_prb_audit_company_in_audit_log.sql",
    "028_prb_audit_readable_values.sql",
  ]) {
    cpSync(join(migrationRoot, name), join(output, "database", "pending-review", name));
  }
  writeFileSync(join(output, "database", "README.md"), [
    "PRISM database scripts included in this release",
    "",
    "The package contains these SQL files:",
    "001_prb_schema.sql, 002_prb_permissions.sql, 003_prb_web_users.sql,",
    "004_prb_web_clients.sql, 005_prb_permissions_archive.sql,",
    "006_prb_employee.sql, 007_prb_project_employee.sql,",
    "012_prb_company_isolation.sql, 013_prb_employee_company.sql,",
    "014_prb_quote_internal_remarks.sql,",
    "pending-review/016_prb_retire_web_client_tables.sql,",
    "pending-review/017_prb_use_legacy_user_accounts.sql,",
    "pending-review/018_prb_drop_webuser.sql, and",
    "pending-review/019_prb_use_legacy_project_master.sql, and",
    "pending-review/020_prb_employee_permanent_delete.sql, and",
    "pending-review/021_prb_employee_account_creation.sql, and",
    "pending-review/022_prb_retire_company_membership.sql, and",
    "pending-review/023_prb_consolidate_action_rights.sql, and",
    "pending-review/024_prb_retire_message_tables.sql, and",
    "pending-review/025_prb_use_legacy_combo_data.sql,",
    "pending-review/026_prb_use_legacy_idserial.sql,",
    "pending-review/027_prb_audit_company_in_audit_log.sql, and",
    "pending-review/028_prb_audit_readable_values.sql.",
    "",
    "For a new web-module schema, use 001, 002, 003, 004, 005, 006, 007,",
    "012, 013, then 014. Review prerequisites and the target database before",
    "each run. Set each script's ExpectedDatabase value to the approved database",
    "name and select that database in SSMS. Never run these scripts automatically.",
    "",
    "016 is a data-migration script for moving existing web-only clients/contacts",
    "and their links into the legacy Prism masters before dropping those web-only",
    "tables. It advances the legacy ID serials and remaps related PRISM records.",
    "Back up and rehearse it on a restored database; run only after DBA review.",
    "If 015 is installed, apply 016 after 015. The application never runs it.",
    "",
    "017 moves account identity to dbo.mUser and leaves web password hashes in",
    "PRB_WebLogin. It stops if account-related rows refer to IDs missing from",
    "dbo.mUser. Review or remove obsolete PRISM-only records before retrying.",
    "018 drops only mkt.PRB_WebUser after checking for database references.",
    "That table and its rows are permanently removed. Run 017 and 018 only after",
    "DBA review, backup, and a restored-database rehearsal.",
    "",
    "019 copies pre-projects and assignments into dbo.mProject and",
    "mkt.PRB_ProjectEmployee, then drops the two separate pre-project tables.",
    "Stop the application, back up and rehearse on a restored database, and run",
    "only after DBA review. The application never runs this migration.",
    "",
    "020 grants the PRISM application role DELETE permission on employee profiles",
    "and project assignments for archived-employee removal. It changes permissions",
    "only and deletes no data. Apply only after DBA review; the application never",
    "runs this migration.",
    "",
    "022 validates company links, then drops only mkt.PRB_CompanyMembership and",
    "its mapping rows. Apply only after DBA review, backup, restored-database",
    "rehearsal, with the API stopped; keep it stopped until 023 succeeds.",
    "",
    "023 copies create/edit/delete permissions into ActionCode rows in",
    "mkt.PRB_UserRights, verifies the copy, then drops only mkt.PRB_ActionRights.",
    "Apply after 022 with the API stopped, after backup and restored-database rehearsal.",
    "",
    "024 drops only empty mkt.PRB_MessageOut and mkt.PRB_MsgTemplate after checking dependencies.",
    "Update the app to remove its cleanup references first; stop the API and apply 024 only after DBA review and rehearsal.",
    "",
    "025 copies company-scoped lookup values into dbo.VCComboData without changing its columns, then drops only mkt.PRB_Lookup and mkt.PRB_CompanyLookup.",
    "Stop the API, back up and rehearse on a restored database, then apply 025 after DBA review before starting the updated app.",
    "",
    "026 moves PRISM ID counters into dbo.IdSerial; 027 moves company ownership into PRB_AuditLog.",
    "028 adds OldValueText and NewValueText while keeping the original audit JSON unchanged.",
    "Apply 026, 027, and 028 in order after DBA review and backup. Then run",
    "node api\\dist\\backfill-audit-display.mjs once with the API's PRISM_CONFIG_DIR",
    "to populate readable values for existing audit entries.",
    "",
    "Existing-schema upgrade scripts 009-011 are intentionally not included.",
    "",
  ].join("\r\n"));
  writeFileSync(join(output, "Start-PRISM.cmd"), [
    "@echo off",
    'set "PRISM_CONFIG_DIR=D:\\PRISM\\ServerConfig"',
    'set "NODE_ENV=production"',
    'set "PRISM_API_HOST=127.0.0.1"',
    'set "PORT=8080"',
    'cd /d "%~dp0api" || exit /b 1',
    'node "dist\\index.mjs"',
    "",
  ].join("\r\n"));
  writeFileSync(join(output, "README.txt"), [
    "PRISM customer release",
    "",
    "The application is built JavaScript, not an opaque binary; it can be inspected.",
    "Requires Node.js 24 x64, IIS with URL Rewrite and ARR, and SQL Server access.",
    "Keep customer settings, database files, uploads and logs outside this release.",
    "For upgrades, extract into a new versioned folder and point IIS to that folder; do not overlay one release on another.",
    "Existing positive-ID Prism clients and contacts use dbo.mCustomer, dbo.mContact, and dbo.mCustomer_Contact.",
    "Clients and contacts use the existing Prism masters; migration 016 moves any old web-only rows into those masters.",
    "Configure D:\\PRISM\\ServerConfig\\database.env and application.env privately.",
    "Point IIS to the website folder, not to the release root or configuration.",
    "Start-PRISM.cmd is an example; use a dedicated account for automatic startup.",
    "A DBA must review the scripts in database before applying any migration.",
    "Set each runnable migration's ExpectedDatabase value and select that database before execution.",
    "database\\pending-review\\015 is included for review and isolated testing only.",
    "It has not been integration-tested against a representative SQL Server; do not run it in production until approved.",
    "database\\pending-review\\016 migrates old web-only client/contact rows and then drops those web-only tables.",
    "Back up and rehearse 016 on a restored database; apply it only after DBA review and after 015 if 015 is installed.",
    "database\\pending-review\\017 switches account references to dbo.mUser without changing its columns or passwords.",
    "It stops if old PRISM-only account IDs have no dbo.mUser match; review or remove those obsolete records before retrying.",
    "database\\pending-review\\018 drops only mkt.PRB_WebUser and its rows after dependency checks. This cannot be undone without a backup.",
    "Apply 017 and 018 only after DBA review, backup, and a restored-database rehearsal.",
    "database\\pending-review\\020 grants employee-profile and project-assignment DELETE permissions to the app role; it deletes no data.",
    "Apply 020 only after DBA review; the application never runs it.",
    "database\\pending-review\\022 validates company links, then drops only mkt.PRB_CompanyMembership and its mapping rows.",
    "Stop the API before 022; apply after DBA review, backup, and rehearsal. Keep the API stopped until 023 succeeds.",
    "database\\pending-review\\023 merges action permissions into mkt.PRB_UserRights and drops only mkt.PRB_ActionRights.",
    "Stop the API before 023; apply after 022, backup, DBA review, and rehearsal, then start the updated app.",
    "database\\pending-review\\024 drops only empty mkt.PRB_MessageOut and mkt.PRB_MsgTemplate after checking dependencies.",
    "Update the app to remove its cleanup references first; stop the API and apply 024 only after DBA review and rehearsal.",
    "database\\pending-review\\025 copies lookup values to dbo.VCComboData without changing its columns, then drops only the two PRB lookup tables.",
    "Stop the API, back up and rehearse 025 on a restored database, and run only after DBA review; start the updated app after success.",
    "Do not run database scripts automatically or include customer credentials.",
    "Inspect built website assets before release for customer-specific content.",
    "The website includes prism-release-manifest.json with file hashes and a browser-console diagnostic for missing JavaScript/CSS assets.",
    "If an asset fails, open the browser console and look for [PRISM asset load diagnostic]. Keep index.html and assets from the same release together.",
    "This package has not yet been qualified on a clean Windows Server.",
    "",
  ].join("\r\n"));
} catch (error) {
  rmSync(output, { recursive: true, force: true });
  throw error;
}
