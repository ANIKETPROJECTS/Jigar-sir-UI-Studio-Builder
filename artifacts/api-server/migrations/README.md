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

The runnable migrations do not delete, replace, or update existing rows in
legacy `dbo` tables. Migration 012 has one explicit exception to the
no-insert rule: in a demo/test database only, it inserts the sample Demo
Studios row into `dbo.mCompany` if and only if that table is empty. It never
updates or deletes an existing company row. Do not use that sample row for a
live client's company. Some migrations read existing desktop records and copy
values into new `mkt` tables; they leave their source rows in `dbo` unchanged.
Migration-owned backfills otherwise target the web module's `mkt` objects.
Migration 010 leaves existing quote rows unchanged. Migration 016 removes only
the retired PRISM web-only client/contact storage in `mkt`; it does not modify
legacy `dbo` tables and stops if active records still reference negative IDs.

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
3. `003_prb_web_users.sql` — creates web-user storage and initializes its counter.
4. `004_prb_web_clients.sql` — creates separate web client/contact storage.
5. `005_prb_permissions_archive.sql` — creates action permissions and Archive.
6. `006_prb_employee.sql` — creates employee profiles.
7. `007_prb_project_employee.sql` — creates employee project assignments.
8. `012_prb_company_isolation.sql` — creates company ownership tables and copies
   current web records to the sole company; inserts the Demo Studios sample
   only if `dbo.mCompany` is empty (demo/test only), then requires exactly one
   row.
9. `013_prb_employee_company.sql` — adds and populates a new company-ID column in
   web employee records; requires migrations 012 and 006.
10. `014_prb_quote_internal_remarks.sql` — adds staff-only quote remarks.
11. `016_prb_retire_web_client_tables.sql` — retires the separate web-only
    client/contact tables after the application has switched to the legacy
    Prism customer and contact tables. It deletes their related negative-ID
    company/archive metadata and ID counters, but refuses to run if enquiries,
    pre-projects, desktop projects, or project roles still reference negative
    client/contact IDs. Resolve those references first. Run this after 015 if
    pre-project storage is installed.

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

## Pre-project storage candidate

`015_prb_preproject_storage.sql` is a candidate schema addition for the
application's pre-project workflow. It has an editable `@ExpectedDatabase`
guard and does not move or delete desktop project rows, but has not been
integration-tested against SQL Server. It is not an approved standard
migration. The DBA must review it and test it on a representative isolated
restored database before any customer production use.

The files in `do-not-run/` are not part of the installation sequence or client
release package. The project-specific deletion migration and project-move
draft are replaced by blocked stubs in the active tree. Their original
contents are only in the archived `v1/` folder in the source repository.
