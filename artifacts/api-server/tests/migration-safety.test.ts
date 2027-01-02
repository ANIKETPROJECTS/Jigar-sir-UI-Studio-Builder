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

function tsFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) return tsFiles(fullPath);
    return entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) ? [fullPath] : [];
  });
}

function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*--.*$/gm, "");
}

test("current migrations target a selected database without SQLCMD or USE", () => {
  const files = sqlFiles(migrationRoot);
  assert.ok(files.length >= 18);
  for (const path of files) {
    const sql = readFileSync(path, "utf8");
    assert.match(sql, /DECLARE\s+@ExpectedDatabase\s+sysname/i, `${path} needs an editable database name`);
    assert.match(sql, /DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i, `${path} needs a selected-database guard`);
    assert.doesNotMatch(sql, /^\s*:setvar\b/im, `${path} must not require SQLCMD Mode`);
    assert.doesNotMatch(sql, /\$\([A-Za-z_][A-Za-z0-9_]*\)/, `${path} must not use SQLCMD substitution`);
    assert.doesNotMatch(sql, /^\s*USE\s+\[/im, `${path} must not switch databases`);

    const executableSql = withoutComments(sql);
    if (
      !path.endsWith("016_prb_retire_web_client_tables.sql")
      && !path.endsWith("017_prb_use_legacy_user_accounts.sql")
      && !path.endsWith("018_prb_drop_webuser.sql")
      && !path.endsWith("019_prb_use_legacy_project_master.sql")
      && !path.endsWith("020_prb_employee_permanent_delete.sql")
      && !path.endsWith("021_prb_employee_account_creation.sql")
      && !path.endsWith("022_prb_retire_company_membership.sql")
      && !path.endsWith("023_prb_consolidate_action_rights.sql")
      && !path.endsWith("024_prb_retire_message_tables.sql")
      && !path.endsWith("025_prb_use_legacy_combo_data.sql")
      && !path.endsWith("026_prb_use_legacy_idserial.sql")
      && !path.endsWith("027_prb_audit_company_in_audit_log.sql")
      && !path.endsWith("030_prb_remove_client_code_scope.sql")
      && !path.endsWith("032_prb_remove_retired_serials.sql")
    ) {
      assert.doesNotMatch(executableSql, /^\s*DELETE\s+(?:[\w]+\s+FROM|FROM)\b/im, `${path} must not delete rows`);
      assert.doesNotMatch(executableSql, /^\s*TRUNCATE\b/im, `${path} must not truncate data`);
      assert.doesNotMatch(executableSql, /^\s*DROP\s+(?:TABLE|DATABASE|SCHEMA)\b/im, `${path} must not drop data objects`);
    }
    if (
      !path.endsWith("016_prb_retire_web_client_tables.sql")
      && !path.endsWith("026_prb_use_legacy_idserial.sql")
    ) {
      assert.doesNotMatch(executableSql, /^\s*UPDATE\s+(?:\[?dbo\]?\.|dbo\.)/im, `${path} must not update legacy dbo rows`);
    }
  }
});

test("runtime company scoping no longer depends on PRB_CompanyMembership", () => {
  const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
  for (const path of tsFiles(sourceRoot)) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /PRB_CompanyMembership/, `${path} must use dbo.mUser.fkCompId`);
    assert.doesNotMatch(readFileSync(path, "utf8"), /PRB_ActionRights/, `${path} must use PRB_UserRights for action access`);
    assert.doesNotMatch(readFileSync(path, "utf8"), /PRB_Lookup|PRB_CompanyLookup/, `${path} must use dbo.VCComboData for lookup values`);
    assert.doesNotMatch(
      readFileSync(path, "utf8"),
      /\b(?:FROM|UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+\[?mkt\]?\.\[?PRB_IdCounter/i,
      `${path} must allocate PRISM IDs through dbo.IdSerial`,
    );
    assert.doesNotMatch(
      readFileSync(path, "utf8"),
      /\b(?:FROM|UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+\[?mkt\]?\.\[?PRB_CompanyAudit/i,
      `${path} must store audit company ownership in PRB_AuditLog`,
    );
  }
  const companySource = readFileSync(join(sourceRoot, "lib/prism-company.ts"), "utf8");
  assert.match(companySource, /VersionNo=27/);
  assert.match(companySource, /COL_LENGTH\(N'mkt\.PRB_AuditLog', N'fkCompanyId'\)/);
  assert.match(companySource, /companyAuditRetired/);
  const databaseSource = readFileSync(join(sourceRoot, "lib/prism-database.ts"), "utf8");
  assert.match(databaseSource, /dbo\.VCComboData/);
  assert.match(databaseSource, /VersionNo=27/);
  assert.match(databaseSource, /dbo\.IdSerial/);
  assert.match(databaseSource, /fkCompanyId/);
  const rightsSource = readFileSync(join(sourceRoot, "lib/prism-user-rights.ts"), "utf8");
  assert.match(rightsSource, /VersionNo=23/);
  assert.match(rightsSource, /ActionCode/);
});

test("ID-serial migration preserves PRB counters before dropping the module table", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "026_prb_use_legacy_idserial.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=25/i);
  assert.match(sql, /'PRB!'\+CounterName/i);
  assert.match(sql, /serialIndex\.is_unique=1/i);
  assert.match(sql, /INSERT INTO dbo\.IdSerial/i);
  assert.match(sql, /UPDATE existing\s+SET LastId=source\.LastId/i);
  assert.match(sql, /MAX\(pkEnquiryId\)/i);
  assert.match(sql, /MAX\(pkInteractionId\)/i);
  assert.match(sql, /MAX\(pkQuoteId\)/i);
  assert.match(sql, /MAX\(LogId\)/i);
  assert.match(sql, /GRANT UPDATE ON OBJECT::dbo\.IdSerial/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_IdCounter/i);
  assert.match(sql, /VALUES \(26,\s*N'Use dbo\.IdSerial for PRISM ID counters'/i);
  assert.doesNotMatch(sql, /ALTER TABLE dbo\.IdSerial/i);
  assert.doesNotMatch(sql, /DROP TABLE\s+(?!mkt\.PRB_IdCounter)/i);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+(?:\[?dbo\]?\.|dbo\.)\s*(?!IdSerial)/im);
});

test("company-audit migration moves ownership into AuditLog before dropping the mapping table", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "027_prb_audit_company_in_audit_log.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=26/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_AuditLog ADD fkCompanyId bigint NULL/i);
  assert.match(sql, /UPDATE audit\s+SET fkCompanyId=ownership\.fkCompanyId/i);
  assert.match(sql, /ownership\.LogId=audit\.LogId/i);
  assert.match(sql, /ownership\.fkCompanyId/i);
  assert.match(sql, /company\.pkCompId IS NULL/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_AuditLog ALTER COLUMN fkCompanyId bigint NOT NULL/i);
  assert.match(sql, /IX_PRB_AuditLog_Company_LogId/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_CompanyAudit/i);
  assert.match(sql, /VALUES \(27,\s*N'Store audit company ownership in PRB_AuditLog'/i);
  assert.doesNotMatch(sql, /DROP TABLE\s+(?!mkt\.PRB_CompanyAudit)/i);
  assert.doesNotMatch(sql, /DROP TABLE mkt\.PRB_AuditLog/i);
});

test("audit display migration adds plain-text columns without replacing JSON values", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "028_prb_audit_readable_values.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=27/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_AuditLog ADD OldValueText nvarchar\(max\) NULL/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_AuditLog ADD NewValueText nvarchar\(max\) NULL/i);
  assert.match(sql, /GRANT UPDATE ON OBJECT::mkt\.PRB_AuditLog \(OldValueText, NewValueText\)\s+TO prism_app_crud/i);
  assert.match(sql, /VALUES \(28,\s*N'Add readable audit value columns'/i);
  assert.doesNotMatch(sql, /DROP TABLE|UPDATE\s+mkt\.PRB_AuditLog/i);

  const createSchema = readFileSync(join(migrationRoot, "001_prb_schema.sql"), "utf8");
  assert.match(createSchema, /\[OldValueText\] nvarchar\(max\) NULL/);
  assert.match(createSchema, /\[NewValueText\] nvarchar\(max\) NULL/);

  const databaseSource = readFileSync(
    join(fileURLToPath(new URL("../src", import.meta.url)), "lib/prism-database.ts"),
    "utf8",
  );
  assert.match(databaseSource, /\[OldValueText\], \[NewValueText\]/);
  assert.match(databaseSource, /formatAuditValueText\(values\.oldValue\)/);
  assert.match(databaseSource, /formatAuditValueText\(values\.newValue\)/);
});

test("company membership retirement validates mappings and drops only the module table", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "022_prb_retire_company_membership.sql"), "utf8"));
  assert.match(sql, /DECLARE\s+@ExpectedDatabase\s+sysname/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=21/i);
  assert.match(sql, /prismUser\.fkCompId<>membership\.fkCompanyId/i);
  assert.match(sql, /company\.pkCompId IS NULL/i);
  assert.match(sql, /ownerUser\.fkCompId<>employee\.fkCompId/i);
  assert.match(sql, /FOREIGN KEY \(fkCompId\) REFERENCES dbo\.mCompany \(pkCompId\)/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_CompanyMembership/i);
  assert.doesNotMatch(sql, /DROP TABLE\s+(?!mkt\.PRB_CompanyMembership)/i);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+(?:\[?dbo\]?\.|dbo\.)/im);
  assert.doesNotMatch(sql, /^\s*DELETE\s+(?:\w+\s+FROM|FROM)\s+dbo\./im);
  assert.match(sql, /VALUES \(22,\s*N'Retire company membership; use dbo\.mUser\.fkCompId'/i);
});

test("permissions migration copies action rows into UserRights before dropping ActionRights", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "023_prb_consolidate_action_rights.sql"), "utf8"));
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=22/i);
  assert.equal((sql.match(/EXEC sys\.sp_executesql N'/gi) ?? []).length, 2);
  assert.match(sql, /ADD ActionCode nvarchar\(16\) NOT NULL/i);
  assert.match(sql, /PRIMARY KEY \(fkRightsUserId, ClientCode, MenuCode, ActionCode\)/i);
  assert.match(sql, /INSERT INTO mkt\.PRB_UserRights[\s\S]*FROM mkt\.PRB_ActionRights AS actionRight/i);
  assert.match(sql, /mergedRight\.AllowFlg<>actionRight\.AllowFlg/i);
  assert.match(sql, /ownedConstraint\.parent_object_id=OBJECT_ID\(N'mkt\.PRB_ActionRights'\)/i);
  assert.match(sql, /FROM sys\.sql_modules/i);
  assert.match(sql, /FROM sys\.synonyms/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_ActionRights/i);
  assert.doesNotMatch(sql, /DROP TABLE\s+(?!mkt\.PRB_ActionRights)/i);
  assert.doesNotMatch(sql, /DROP TABLE mkt\.PRB_UserRights/i);
  assert.match(sql, /VALUES \(23,\s*N'Keep section and action permissions in PRB_UserRights'/i);
});

test("message-table retirement requires empty tables and drops only those two tables", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "024_prb_retire_message_tables.sql"), "utf8"));
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=23/i);
  assert.match(sql, /FROM sys\.foreign_keys/i);
  assert.match(sql, /FROM sys\.sql_expression_dependencies/i);
  assert.match(sql, /FROM sys\.sql_modules/i);
  assert.match(sql, /FROM sys\.synonyms/i);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM mkt\.PRB_MessageOut\)/i);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM mkt\.PRB_MsgTemplate\)/i);
  const droppedTables = [...sql.matchAll(/DROP TABLE\s+([^\s;]+)/gi)].map((match) => match[1]).sort();
  assert.deepEqual(droppedTables, ["mkt.PRB_MessageOut", "mkt.PRB_MsgTemplate"]);
  assert.match(sql, /VALUES \(24,\s*N'Retire unused outbound message tables'/i);
  assert.doesNotMatch(sql, /DROP TABLE dbo\./i);
  assert.doesNotMatch(sql, /^\s*DELETE\s+/im);
});

test("lookup migration copies company-scoped values into VCComboData before retiring PRB lookup tables", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "025_prb_use_legacy_combo_data.sql"), "utf8"));
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=24/i);
  assert.match(sql, /PRB_CompanyLookup AS owned/i);
  assert.match(sql, /dbo\.VCComboData/i);
  assert.match(sql, /HASHBYTES\('SHA1'/i);
  assert.match(sql, /VCData/);
  assert.match(sql, /GRANT SELECT ON OBJECT::dbo\.VCComboData/i);
  assert.match(sql, /GRANT INSERT ON OBJECT::dbo\.VCComboData/i);
  assert.match(sql, /sys\.foreign_keys/i);
  assert.match(sql, /sys\.sql_expression_dependencies/i);
  assert.match(sql, /sys\.sql_modules/i);
  assert.match(sql, /sys\.synonyms/i);
  const copyIndex = sql.indexOf("INSERT INTO dbo.VCComboData");
  const dropCompanyIndex = sql.indexOf("DROP TABLE mkt.PRB_CompanyLookup");
  const dropLookupIndex = sql.indexOf("DROP TABLE mkt.PRB_Lookup");
  assert.ok(copyIndex >= 0 && dropCompanyIndex > copyIndex && dropLookupIndex > dropCompanyIndex);
  const droppedTables = [...sql.matchAll(/DROP TABLE\s+([^\s;]+)/gi)].map((match) => match[1]).sort();
  assert.deepEqual(droppedTables, ["mkt.PRB_CompanyLookup", "mkt.PRB_Lookup"]);
  assert.match(sql, /VALUES \(25,\s*N'Use company-scoped dbo\.VCComboData for PRISM lookup values'/i);
  assert.doesNotMatch(sql, /ALTER TABLE\s+dbo\.VCComboData/i);
  assert.doesNotMatch(sql, /DROP TABLE dbo\./i);
  assert.doesNotMatch(sql, /^\s*(?:UPDATE|DELETE)\s+(?:\w+\s+FROM|FROM)?\s*dbo\./im);
});

test("API and maintenance reset no longer reference outbound message tables", () => {
  const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
  for (const path of tsFiles(sourceRoot)) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /mkt\.PRB_MessageOut|mkt\.PRB_MsgTemplate/i, `${path} must not require retired message tables`);
  }
  const resetScript = readFileSync(join(migrationRoot, "../maintenance/clear_prb_business_data.sql"), "utf8");
  assert.doesNotMatch(resetScript, /PRB_MessageOut|PRB_MsgTemplate/i);
});

test("account migration points runtime identities at dbo.mUser and never alters desktop users", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "017_prb_use_legacy_user_accounts.sql"), "utf8"));
  assert.match(sql, /UPDATE employee SET WebUserId=NULL/i);
  assert.match(sql, /ALTER TABLE mkt\.Employee ALTER COLUMN WebUserId bigint NULL/i);
  assert.match(sql, /FOREIGN KEY \(WebUserId\) REFERENCES dbo\.mUser \(pkUserId\)/i);
  assert.match(sql, /FOREIGN KEY \(OwnerAdminUserId\) REFERENCES dbo\.mUser \(pkUserId\)/i);
  assert.match(sql, /PRB_WebLogin_MUser/);
  assert.match(sql, /PRB_UserRights_MUser/);
  assert.match(sql, /VersionNo=17/);
  assert.match(sql, /DELETE login[\s\S]*PRB_WebLogin AS login[\s\S]*NOT EXISTS/i);
  assert.match(sql, /DELETE membership[\s\S]*PRB_CompanyMembership AS membership[\s\S]*NOT EXISTS/i);
  assert.match(sql, /DELETE employee[\s\S]*mkt\.Employee AS employee[\s\S]*OwnerAdminUserId/i);
  assert.doesNotMatch(sql, /UPDATE\s+dbo\.mUser/i);
  assert.doesNotMatch(sql, /DELETE\s+FROM\s+dbo\.mUser/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE\s+mkt\.PRB_WebUser/i);
});

test("explicit WebUser retirement drops only the duplicate account table after migration 017", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "018_prb_drop_webuser.sql"), "utf8"));
  assert.match(sql, /VersionNo\s*=\s*17/i);
  assert.match(sql, /sys\.foreign_keys/i);
  assert.match(sql, /sys\.sql_modules/i);
  assert.match(sql, /ModuleName/i);
  assert.match(sql, /ModuleType/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_WebUser/i);
  assert.doesNotMatch(sql, /DROP TABLE\s+(?!mkt\.PRB_WebUser)/i);
  assert.doesNotMatch(sql, /^\s*DELETE\s+/im);
  assert.doesNotMatch(sql, /DROP TABLE dbo\./i);
  assert.match(sql, /VALUES \(18,\s*N'Retire duplicate PRB_WebUser account table'/i);
});

test("project retirement copies legacy project and assignment data before dropping pre-project tables", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "019_prb_use_legacy_project_master.sql"), "utf8"));
  assert.match(sql, /VersionNo\s*=\s*18/i);
  assert.match(sql, /INSERT INTO dbo\.mProject/i);
  assert.match(sql, /FROM mkt\.PRB_PreProject AS source/i);
  assert.match(sql, /statusMap\.fkProjStatusId/i);
  assert.match(sql, /INSERT INTO mkt\.PRB_ProjectEmployee/i);
  assert.match(sql, /FROM mkt\.PRB_PreProjectEmployee/i);
  assert.match(sql, /sys\.foreign_keys/i);
  assert.match(sql, /sys\.sql_modules/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_PreProjectEmployee/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_PreProject/i);
  assert.match(sql, /VALUES \(19,\s*N'Use dbo\.mProject for all PRISM projects'/i);
  assert.doesNotMatch(sql, /DROP TABLE dbo\./i);
  assert.doesNotMatch(sql, /DELETE FROM dbo\./i);
  assert.doesNotMatch(sql, /UPDATE dbo\./i);
});

test("employee purge permission migration grants only the permissions required by the app", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "020_prb_employee_permanent_delete.sql"), "utf8"));
  assert.match(sql, /VersionNo\s*=\s*19/i);
  assert.match(sql, /GRANT DELETE ON OBJECT::mkt\.Employee TO prism_app_crud/i);
  assert.match(sql, /GRANT DELETE ON OBJECT::mkt\.PRB_ProjectEmployee TO prism_app_crud/i);
  assert.match(sql, /VALUES \(20,\s*N'Allow app to permanently delete archived employee profiles'/i);
  assert.doesNotMatch(sql, /^\s*DELETE\s+(?:\w+\s+FROM|FROM)\b/im);
  assert.doesNotMatch(sql, /^\s*(?:ALTER|DROP)\s+TABLE\b/im);
  assert.doesNotMatch(sql, /(?:UPDATE|DELETE)\s+dbo\./i);
});

test("employee account migration only grants account creation permission", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "021_prb_employee_account_creation.sql"), "utf8"));
  assert.match(sql, /VersionNo\s*=\s*20/i);
  assert.match(sql, /GRANT INSERT ON OBJECT::dbo\.mUser TO prism_app_crud/i);
  assert.match(sql, /MUSER!PKUSERID/i);
  assert.match(sql, /UserPwd/i);
  assert.match(sql, /VALUES \(21,\s*N'Allow PRISM to create employee accounts'/i);
  assert.doesNotMatch(sql, /^\s*(?:UPDATE|DELETE)\s+(?:\w+\s+FROM|FROM)?\s*dbo\./im);
  assert.doesNotMatch(sql, /^\s*(?:ALTER|DROP)\s+TABLE\b/im);
});

test("user profile migration adds only the approved employee fields and AdminFlg permission", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "029_prb_user_employee_profiles.sql"), "utf8"));
  assert.match(sql, /DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /VersionNo\s*=\s*28/i);
  assert.match(sql, /ALTER TABLE mkt\.Employee ADD ShortName nvarchar\(15\) NULL/i);
  assert.match(sql, /ALTER TABLE mkt\.Employee ADD Email nvarchar\(254\) NULL/i);
  assert.match(sql, /EXEC sys\.sp_executesql N'[\s\S]*UPDATE employee[\s\S]*employee\.ShortName/i);
  assert.match(sql, /GRANT UPDATE ON OBJECT::dbo\.mUser \(AdminFlg\) TO prism_app_crud/i);
  assert.match(sql, /VALUES \(29,\s*N'Separate account and employee profile fields'/i);
  assert.doesNotMatch(sql, /ALTER TABLE dbo\.mUser/i);
  assert.doesNotMatch(sql, /^\s*(?:DELETE|DROP)\b/im);
});

test("ClientCode retirement preserves scoped data and removes the unused config table", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "030_prb_remove_client_code_scope.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=29/i);
  assert.match(sql, /ClientCode<>N''DEFAULT''/i);
  assert.match(sql, /GROUP BY MktStatus\s+HAVING COUNT_BIG\(\*\)>1/i);
  assert.match(sql, /GROUP BY SeriesCode, FaYear\s+HAVING COUNT_BIG\(\*\)>1/i);
  assert.match(sql, /GROUP BY fkRightsUserId, MenuCode, ActionCode\s+HAVING COUNT_BIG\(\*\)>1/i);
  assert.match(sql, /PRIMARY KEY \(MktStatus\)/i);
  assert.match(sql, /PRIMARY KEY \(SeriesCode, FaYear\)/i);
  assert.match(sql, /PRIMARY KEY \(fkRightsUserId, MenuCode, ActionCode\)/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_StatusMap DROP COLUMN ClientCode/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_NumberSeries DROP COLUMN ClientCode/i);
  assert.match(sql, /ALTER TABLE mkt\.PRB_UserRights DROP COLUMN ClientCode/i);
  assert.match(sql, /DROP TABLE mkt\.PRB_Config/i);
  assert.match(sql, /VALUES \(30,\s*N'Remove ClientCode scope and unused PRB_Config'/i);
  assert.doesNotMatch(sql, /^\s*DELETE\s+(?:\w+\s+FROM|FROM)\b/im);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+(?:\[?dbo\]?\.|dbo\.)/im);

  const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
  for (const path of tsFiles(sourceRoot)) {
    const source = readFileSync(path, "utf8");
    if (path.endsWith("/prism-database.ts")) {
      assert.match(source, /VersionNo=30/);
      assert.match(source, /COL_LENGTH\(N'mkt\.PRB_UserRights', N'ClientCode'\) IS NULL/);
      continue;
    }
    assert.doesNotMatch(source, /ClientCode|PRB_Config/, `${path} must not use retired PRISM scope`);
  }
});

test("legacy IdSerial naming verifies PRB primary keys and preserves counters", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "031_prb_legacy_idserial_names.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=30/i);
  assert.match(sql, /sys\.key_constraints[\s\S]*primaryKey\.type=N'PK'/i);
  assert.match(sql, /MPRB_ENQUIRY!PKENQUIRYID/);
  assert.match(sql, /MPRB_ENQUIRYINTERACTION!PKINTERACTIONID/);
  assert.match(sql, /MPRB_QUOTEMAIN!PKQUOTEID/);
  assert.match(sql, /MPRB_AUDITLOG!PKLOGID/);
  assert.match(sql, /PRISM Pre-Booking Enquiry Table/);
  assert.match(sql, /PRISM Pre-Booking Audit Log Table/);
  assert.match(sql, /UPDATE serial\s+SET pkSerialId=mapping\.NewSerialId,\s*SerialDesc=mapping\.NewDescription/i);
  assert.doesNotMatch(sql, /SET pkSerialId=mapping\.NewSerialId,[\s\S]{0,120}LastId\s*=/i);
  assert.match(sql, /VALUES \(31,\s*N'Use legacy-format dbo\.IdSerial keys for PRB tables'/i);
  assert.doesNotMatch(sql, /^\s*(?:DELETE|DROP|ALTER)\s+(?:TABLE|FROM)\s+dbo\./im);

  const source = readFileSync(join(fileURLToPath(new URL("../src/lib/prism-database.ts", import.meta.url))), "utf8");
  assert.match(source, /VersionNo=31/);
  assert.match(source, /Enquiry: "MPRB_ENQUIRY!PKENQUIRYID"/);
  assert.match(source, /Interaction: "MPRB_ENQUIRYINTERACTION!PKINTERACTIONID"/);
  assert.match(source, /Quote: "MPRB_QUOTEMAIN!PKQUOTEID"/);
  assert.match(source, /AuditLog: "MPRB_AUDITLOG!PKLOGID"/);
  assert.match(source, /\.input\("SerialKey", sql\.VarChar\(100\), serialKey\)/);
});

test("retired PRB serial cleanup deletes only the two retired counter rows", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "032_prb_remove_retired_serials.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /mkt\.PRB_SchemaVersion WHERE VersionNo=31/i);
  assert.match(sql, /MPRB_MESSAGEOUT!PKMSGID/);
  assert.match(sql, /MPRB_WEBUSER!PKWEBUSERID/);
  assert.match(sql, /PRISM Pre-Booking Message Out Table \(retired\)/);
  assert.match(sql, /PRISM Pre-Booking Web User Table \(retired\)/);
  assert.match(sql, /MPRB_ENQUIRY!PKENQUIRYID/);
  assert.match(sql, /MPRB_ENQUIRYINTERACTION!PKINTERACTIONID/);
  assert.match(sql, /MPRB_QUOTEMAIN!PKQUOTEID/);
  assert.match(sql, /MPRB_AUDITLOG!PKLOGID/);
  assert.match(sql, /DELETE FROM dbo\.IdSerial\s+WHERE pkSerialId IN \('MPRB_MESSAGEOUT!PKMSGID', 'MPRB_WEBUSER!PKWEBUSERID'\)/i);
  assert.match(sql, /VALUES \(32,\s*N'Remove unused serial rows for retired PRB tables'/i);
  assert.doesNotMatch(sql, /DELETE FROM dbo\.IdSerial\s+WHERE pkSerialId NOT IN/i);

  const source = readFileSync(fileURLToPath(new URL("../src/lib/prism-database.ts", import.meta.url)), "utf8");
  assert.match(source, /VersionNo=32/);
  assert.match(source, /N'MPRB_MESSAGEOUT!PKMSGID', N'MPRB_WEBUSER!PKWEBUSERID'/);
});

test("API runtime has no PRB_WebUser table dependency", () => {
  const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
  for (const path of tsFiles(sourceRoot)) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /mkt\.PRB_WebUser/i, `${path} must use dbo.mUser instead`);
  }
});

test("API runtime no longer depends on the pre-project tables", () => {
  const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
  for (const path of tsFiles(sourceRoot)) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /PRB_PreProject(?:Employee)?/i, `${path} must use dbo.mProject and PRB_ProjectEmployee`);
  }
});

test("client-table retirement migrates web-only records before dropping their tables", () => {
  const sql = withoutComments(readFileSync(join(migrationRoot, "016_prb_retire_web_client_tables.sql"), "utf8"));
  assert.match(sql, /IF DB_NAME\(\)\s*<>\s*@ExpectedDatabase/i);
  assert.match(sql, /INSERT INTO dbo\.mCustomer/i);
  assert.match(sql, /INSERT INTO dbo\.mContact/i);
  assert.match(sql, /INSERT INTO dbo\.mCustomer_Contact/i);
  assert.match(sql, /DECLARE @FallbackAuditUserId bigint/i);
  assert.match(sql, /legacyUser\.UserLoginId=webUser\.LoginId/i);
  assert.match(sql, /@FallbackAuditUserId/i);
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

test("legacy AdminFlg no longer grants sections or delete actions in fresh installs", () => {
  const userMigration = withoutComments(readFileSync(join(migrationRoot, "003_prb_web_users.sql"), "utf8"));
  const actionMigration = withoutComments(readFileSync(join(migrationRoot, "005_prb_permissions_archive.sql"), "utf8"));
  assert.doesNotMatch(userMigration, /PRB_UserRights[\s\S]*AdminFlg/i);
  assert.doesNotMatch(actionMigration, /AdminFlg/i);
  assert.match(actionMigration, /a\.ActionCode\s*<>\s*N'delete'/i);
});
