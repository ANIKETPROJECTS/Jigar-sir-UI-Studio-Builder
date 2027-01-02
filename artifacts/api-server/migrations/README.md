# PRISM SQL Server migrations

## Important: target database and data safety

The runnable migration files in this folder are regular T-SQL scripts. They do
not require SSMS SQLCMD Mode. Each script starts with an editable
`@ExpectedDatabase` variable. Set it to the exact customer database name, then
select that same database in the SSMS toolbar before executing the entire file.
The guard and migration body are in the same SQL batch; the guard stops the
script if the selected database name does not match. These scripts do not use
`USE [Prism]` and will not switch the query to a different database.

Before each run, inspect the target database name in SSMS and review the script.
Take and test a restorable backup. Run scripts one at a time, in the documented
order, and stop at the first error. Do not rerun a failed or partially completed
script without reviewing the actual database state.

The runnable migrations do not delete, replace, or update existing business
rows in legacy `dbo` tables. Migration 012 has one explicit demo/test-only
insert: it creates the sample Demo Studios row in `dbo.mCompany` only if that
table is empty. It never updates or deletes an existing company row. Do not use
that sample for a live client. Some migrations read existing desktop records
and copy values into new `mkt` tables; they leave their source rows unchanged.
Migration 010 leaves existing quote rows unchanged. Migration 016 is the
approved client/contact consolidation exception: it inserts old web-only
client, contact, and link rows into the legacy Prism masters and advances the
two corresponding `dbo.IdSerial` counters, remaps related PRISM module
references and metadata, then drops the three web-only tables. It does not
update or delete pre-existing legacy customer, contact, or project rows.
Review and rehearse it on a restored database before production; it stops and
rolls back if a negative reference cannot be mapped or a desktop project has
negative client/contact IDs.
Migration 026 copies PRISM ID counters into separately named rows in
`dbo.IdSerial`, raises active counters to at least the highest existing PRISM
IDs, then drops only `mkt.PRB_IdCounter`. It does not change the `dbo.IdSerial`
columns or legacy counter rows.

Migrations 017 and 018 are additional DBA-review scripts, not scripts the
application runs. Migration 017 links PRISM accounts to existing `dbo.mUser`
rows, permits accountless employee profiles, backfills profiles for existing
web logins, and adds account foreign keys. It does not change `dbo.mUser` or its
passwords. Within its transaction, it removes sign-ins, rights, memberships,
and assignments that point to missing legacy accounts, sets invalid employee
account links to NULL, and removes employee profiles whose owner account no
longer exists. Later migration errors roll these cleanup changes back. Review
this cleanup before running the script.
It does not reset rights belonging to valid accounts. For a fresh install,
migration 003 does not grant sections based on `AdminFlg`, and migration 005
does not grant delete actions based on `AdminFlg`; the bootstrap account gets
its initial access separately. Review existing `PRB_UserRights` and
`PRB_ActionRights` rows when upgrading an installation. Migration 017 stops if
old PRISM-only login, membership, rights, employee-owner, or assignment IDs have
no matching `dbo.mUser` row; review or remove those obsolete records before
retrying. Migration 018 drops only `mkt.PRB_WebUser`, after checking for
remaining foreign-key and database-module references. That table and its rows
are permanently removed. Back up and rehearse both scripts on a restored
database before DBA approval.

Migration 019 makes `dbo.mProject` the only project master. It copies any
remaining pre-project rows into `dbo.mProject`, copies their assignments into
`mkt.PRB_ProjectEmployee`, then drops only `mkt.PRB_PreProject` and
`mkt.PRB_PreProjectEmployee`. It stops on ID collisions, missing desktop status
mappings, or database dependencies. It does not update or delete existing
`dbo.mProject` rows. Stop the application, back up, and rehearse it on a
restored database before DBA approval.

The source repository keeps an untouched snapshot of the old migration tree in
`v1/`; it is excluded from client release packages. Do not execute those
archived files. The archive includes a customer-specific script that deletes a
legacy project and scripts that require SQLCMD Mode.

## New web schema installation order

This sequence assumes the customer already has the correct PRISM desktop
database, no existing `mkt.PRB_*` schema to preserve, and exactly one row in
`dbo.mCompany`. The migrations add the web module; they do not create or replace
the desktop database.

For a new web-module schema, run migration 001. If a database already has the
complete set of `mkt.PRB_*` tables required by migration 002, that permissions
script can run without migration 001 or a version-1 marker; it checks the
required tables directly. Existing `dbo` desktop tables alone are not enough to
skip 001, because 001 creates the web-module tables. Other migrations retain
their own version and prerequisite checks; do not skip them based only on the
presence of desktop tables.

The DBA must rehearse the exact sequence against an isolated restored copy
before approving the customer installation:

1. `001_prb_schema.sql` — for a new web module, creates initial `mkt.PRB_*`
   schema and required system defaults. Skip only if the complete required web
   schema already exists.
2. `002_prb_permissions.sql` — creates the app role and grants reviewed access;
   it accepts a complete existing web schema even without a version-1 marker.
3. `003_prb_web_users.sql` — creates web-user storage and initializes its counter;
   it does not give AdminFlg users automatic section access.
4. `004_prb_web_clients.sql` — creates separate web client/contact storage.
5. `005_prb_permissions_archive.sql` — creates action permissions and Archive;
   it does not give AdminFlg users automatic delete actions.
6. `006_prb_employee.sql` — creates employee profiles.
7. `007_prb_project_employee.sql` — creates employee project assignments.
8. `012_prb_company_isolation.sql` — creates company ownership tables and copies
   current web records to the sole company; inserts the Demo Studios sample
   only if `dbo.mCompany` is empty (demo/test only), then requires exactly one
   row.
9. `013_prb_employee_company.sql` — adds and populates a new company-ID column in
   web employee records; requires migrations 012 and 006.
10. `014_prb_quote_internal_remarks.sql` — adds staff-only quote remarks.
11. `016_prb_retire_web_client_tables.sql` — migrates any web-only customers,
    contacts, and customer-contact links into the legacy Prism master tables,
    remaps PRISM enquiries, pre-projects, project roles, company ownership,
    archive rows, and audit IDs, then drops the web-only tables and counters.
     It maps imported audit users by login to `dbo.mUser`; if no match exists,
     it uses an active legacy account, preferring an AdminFlg account. It
     advances the legacy customer/contact ID serials but leaves all pre-existing
     customer/contact/project rows unchanged. Back up and rehearse on an
    isolated restore; unresolved references or an invalid ID serial abort and
    roll back the entire migration. If migration 015 was previously installed,
    run 016 after it.
12. `017_prb_use_legacy_user_accounts.sql` — switches PRISM account references
    to `dbo.mUser`, makes the employee account link optional, and keeps web
    password hashes in `mkt.PRB_WebLogin`. It also creates employee profiles
    for existing web logins that lack one. It changes no desktop user columns
    and does not delete rows.
13. `018_prb_drop_webuser.sql` — optional final retirement step after app code
    uses migration 017. It drops only `mkt.PRB_WebUser`; it does not drop any
    other table. Run only after reviewing its dependency checks and rehearsing
    on a restored database.
14. `019_prb_use_legacy_project_master.sql` — copies remaining projects and
    assignments into the legacy project master and single assignment table,
    then retires both pre-project tables. Stop the app first; review dependency
    and status checks, back up, and rehearse on a restored database.
15. `020_prb_employee_permanent_delete.sql` — grants the PRISM application role
    DELETE permission on employee profiles and project assignments for the
    archived-employee purge feature. It changes permissions only and deletes no
    data; a DBA must review and run it before the feature can delete employee
    profiles.
16. `021_prb_employee_account_creation.sql` — grants INSERT permission on
    `dbo.mUser` so PRISM can create a desktop account and its employee profile
    together. It changes permissions only and creates no accounts. The desktop
    password is stored as entered in `dbo.mUser.UserPwd`; review this exposure
    and the schema guard before a DBA runs it.
17. `022_prb_retire_company_membership.sql` — verifies that company assignments
    match `dbo.mUser.fkCompId`, removes employee foreign keys to
    `mkt.PRB_CompanyMembership`, adds an employee foreign key to `dbo.mCompany`,
    and drops only `mkt.PRB_CompanyMembership`. The application no longer reads
    or writes that table; `mkt.PRB_CompanyRecord` remains in use. This removes
    the membership mapping rows permanently. Back up and rehearse the script on
    a restored database, stop the API, then run it only after DBA review and
    after checking that its consistency checks pass. Keep the API stopped and
    apply migration 023 before starting the updated application. The
    application never runs this script.
18. `023_prb_consolidate_action_rights.sql` — adds an `ActionCode` dimension to
    `mkt.PRB_UserRights`, copies every create/edit/delete permission from
    `mkt.PRB_ActionRights`, verifies the copied permissions, then drops only
    `mkt.PRB_ActionRights`. Empty `ActionCode` rows continue to hold section
    access and scope. This permanently removes the old action table after its
    permission rows are copied. Back up and rehearse on a restored database;
    stop the API before applying it, and start the updated application only
    after both migrations 022 and 023 succeed. The application never runs this
    script.
19. `024_prb_retire_message_tables.sql` — retires only
    `mkt.PRB_MessageOut` and `mkt.PRB_MsgTemplate` after migration 023. It
    refuses to continue if either table contains rows or has an external
    foreign-key, module, or synonym dependency. Update the application first so
    it no longer references these tables, stop the API, back up and rehearse on
    a restored database, then apply migration 024. Start the updated application
    only after it succeeds. The script never runs from the application.
20. `025_prb_use_legacy_combo_data.sql` — copies company-scoped lookup options
    into the existing `dbo.VCComboData` table without changing its columns or
    primary key. It encodes company and purpose in `VCPurpose`, stores a short
    code in `VCCode`, and keeps the display label in `VCData`. Sort orders at or
    above 100 map to 99.999 to fit the legacy decimal field. The migration checks
    character limits, company mappings, short-code collisions, and database
    dependencies before dropping only `mkt.PRB_Lookup` and
    `mkt.PRB_CompanyLookup`. Stop the API, back up and rehearse on a restored
    database, then run it only after DBA review. Start the updated app only after
    it succeeds; the application never runs this script.
21. `026_prb_use_legacy_idserial.sql` — moves every PRB counter value into a
    dedicated `PRB!`-prefixed row in `dbo.IdSerial`, preserves higher existing
    values, and checks active PRISM tables for IDs above their counters. It
    verifies the copy and database dependencies, grants the app role permission
    to update `dbo.IdSerial`, then drops only `mkt.PRB_IdCounter`. It adds no
    columns to the legacy table. Stop the API, back up and rehearse on a restored
    database, then run it only after DBA review. Start the updated app only after
    it succeeds; the application never runs this script.
22. `027_prb_audit_company_in_audit_log.sql` — copies each audit row's existing
    company ownership into a new `fkCompanyId` column on `mkt.PRB_AuditLog`,
    verifies every company and audit mapping, then drops only
    `mkt.PRB_CompanyAudit`. It adds an index for company-filtered audit history.
    Stop the API, back up and rehearse on a restored database, then run it only
    after DBA review. Start the updated app only after it succeeds; the
    application never runs this script.
23. `028_prb_audit_readable_values.sql` — adds `OldValueText` and `NewValueText`
    beside the original JSON columns without changing or deleting stored JSON.
    Run after migration 027. The updated app remains compatible before this
    migration, but the new columns are populated only after 028 succeeds. To
    fill these display columns for existing audit rows, run
    `pnpm --filter @workspace/api-server run build`, then
    `pnpm --filter @workspace/api-server run backfill:audit-display` with the
    same protected SQL configuration used by the API. The backfill updates only
    the new display columns and can be safely repeated; migration 028 grants
    the application role UPDATE only on those two columns. The application
    never runs migration 028 automatically.

24. `029_prb_user_employee_profiles.sql` — adds required `ShortName` and
    nullable `Email` fields to `mkt.Employee`. It backfills existing short names
    from a linked `dbo.mUser.UserAlias` or the employee name, without changing
    account rows. It grants the app role UPDATE only on `dbo.mUser.AdminFlg`, so
    existing Admin users can grant or remove password-change authority. It adds
    no columns to `dbo.mUser` and deletes no data. Stop the API, back up and
    rehearse on a restored database, then apply after DBA review; start the
    updated app only after migration 029 succeeds. The application never runs
    this migration automatically.
25. `030_prb_remove_client_code_scope.sql` — verifies that the current rows use
    only `DEFAULT`, then preserves `PRB_StatusMap`, `PRB_NumberSeries`, and
    `PRB_UserRights` records while removing their `ClientCode` columns and
    rebuilding their primary keys. It drops `mkt.PRB_Config` and permanently
    removes its configuration rows. It stops if the simplified keys would
    collide or a database dependency uses the retired scope. Stop the API,
    back up and rehearse on a restored database, then run after migration 029
    succeeds and only after DBA review. Start the updated app only after
    migration 030 succeeds; the application never runs this migration.

26. `031_prb_legacy_idserial_names.sql` — verifies that every current PRB table
    and `mkt.Employee` has a primary key, then renames PRISM-owned
    `dbo.IdSerial.pkSerialId` values to the legacy `M<table>!PK<column>` format
    and updates `SerialDesc` to identify the table. It preserves every `LastId`
    value and also renames the existing retired Message and WebUser counters if
    present. The current Prism database already has primary keys on all these
    tables, so this migration does not add or alter primary-key constraints.
    Stop the API, back up and rehearse on a restored database, then run after
    migration 030 succeeds and only after DBA review. Start the updated app
    only after migration 031 succeeds; the application never runs this
    migration.
27. `032_prb_remove_retired_serials.sql` — removes only the
    `dbo.IdSerial` rows for retired `PRB_MessageOut` and `PRB_WebUser`. It
    verifies their retired-table descriptions, confirms all four active PRB
    serial rows remain, and stops if database dependencies reference the
    retiring rows. It does not change active counters or other legacy serials.
    The two retired rows are permanently deleted. Stop the API, back up and
    rehearse on a restored database, then run after migration 031 succeeds and
    only after DBA review. Start the updated app only after migration 032
    succeeds; the application never runs this migration.

After each file, confirm success before opening the next. Existing-schema
upgrades 009–011 are not part of the clean-install order. Use them only after
the DBA inspects the customer's existing web-schema versions and columns.
Migration 010 adds columns but intentionally leaves all existing quote rows
unchanged.

### Configure migration 002 without SQLCMD Mode

At the top of `002_prb_permissions.sql`, set:

```sql
DECLARE @ExpectedDatabase sysname = N'Prism';
DECLARE @PrismSqlUser sysname = N'prism_app';
```

Change `@ExpectedDatabase` to the exact target database name. Change
`@PrismSqlUser` to the SQL database USER mapped to the configured SQL login; the
login and database-user names can differ. Select that database in SSMS and run
the whole file in normal Query mode. No SQLCMD variables or SQLCMD Mode are
used.

### Preconditions

- Confirm there is no existing web schema to preserve before starting the
  clean-install sequence.
- Migration 012 leaves existing `dbo.mCompany` rows unchanged. If it is empty,
  the script inserts a Demo Studios sample row for demo/test only. Do not use
  that sample for a live client; the DBA must insert the customer's real
  company through the approved desktop setup process first. If the table has
  multiple rows, stop and request a customer-specific approved plan.
- Confirm the configured database user exists in the selected database before
  running `002`. Run `001` first for a new web schema; skip it only if every
  required `mkt.PRB_*` table already exists.
- Do not edit customer data to force a migration to pass.
- The scripts do not prove that every customer schema matches the expected
  desktop schema. The DBA must review the exact database version and objects.

## Retired pre-project storage

New installs do not need migration 015. It is retained only as older
installation history. Current application code uses `dbo.mProject` for every
project stage and `mkt.PRB_ProjectEmployee` for all project assignments.
Migration 019 moves any remaining data from the older separate pre-project
tables before retiring them.

The files in `do-not-run/` are not part of the installation sequence or client
release package. The project-specific deletion migration and project-move
draft are replaced by blocked stubs in the active tree. Their original
contents are only in the archived `v1/` folder in the source repository.
