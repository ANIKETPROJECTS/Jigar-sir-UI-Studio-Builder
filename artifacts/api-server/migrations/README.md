# PRISM migration run order

## For an existing legacy PRISM database with no `mkt` schema

This is the clean-install sequence for the current web module. It assumes the customer already has the correct desktop database named `Prism`, with its existing `dbo` tables and exactly one company in `dbo.mCompany`. These scripts do not create a replacement desktop database.

Before running anything, the DBA must take and test a restorable backup, verify the database version, confirm there is no existing `mkt.PRB_*` schema to preserve, and review the scripts against a restored copy. Stop if the target differs from these assumptions. For first installation, run the sequence after the application release is built and checked, while the API service is stopped, and before its first start or user sign-in. For an update, stop the existing API service first and apply only the DBA-approved migrations for that release. The application never runs migrations automatically.

Run these files **one at a time, in this order**, from this folder:

1. `001_prb_schema.sql` — creates the web module's `mkt.PRB_*` tables and initial fields.
2. `002_prb_permissions.sql` — creates the least-privilege application role and grants its reviewed rights.
3. `003_prb_web_users.sql` — sets up web-user records; reads existing desktop identities as documented in the script.
4. `004_prb_web_clients.sql` — adds separate web client/contact storage.
5. `005_prb_permissions_archive.sql` — adds action permissions and Archive support.
6. `006_prb_employee.sql` — adds employee profiles.
7. `007_prb_project_employee.sql` — adds employee-to-project assignments.
8. `012_prb_company_isolation.sql` — adds company membership and assigns existing web records. It stops unless `dbo.mCompany` contains exactly one company.
9. `013_prb_employee_company.sql` — adds employee company membership; requires migrations `012` and `006`.
10. `014_prb_quote_internal_remarks.sql` — enables private quote remarks; requires migration `013`.

After each file, confirm it completed successfully before opening the next. **Stop at the first error** and have the DBA review the error and database state. Do not rerun a failed script without that review.

### Before running `002_prb_permissions.sql`

The DBA must ensure the SQL login used in `PRISM_SQL_USER` maps to the correct database user in `Prism`. In a reviewed copy of `002_prb_permissions.sql`, change the `PrismSqlUser` SQLCMD variable near the top to the mapped **database user** name. They are usually the same as the login name, but the DBA must verify. In SSMS, enable **Query > SQLCMD Mode** before running the file. This migration has no schema-version row numbered `2`; verify its role membership and grants separately.

### Preconditions and exclusions

- `dbo.mCompany` must contain exactly one row before migration `012`. If it has zero or multiple rows, stop; do not edit company data to make the migration pass.
- Do **not** run `009_prb_quote_line_discounts.sql`, `010_prb_quote_carryforward_credit.sql`, or `011_prb_quote_gst_snapshot.sql` for a clean legacy-only database. Their columns are included in migration `001`. They are retained under `existing-schema-upgrades/` for older databases that already have the web schema and are missing those fields.
- Files under `do-not-run/` are excluded from this installation sequence. Two are drafts; the customer-specific `008_admin_prism_project18.sql` can delete a legacy project row.
- The scripts contain `USE [Prism]`. For a rehearsal, use a fully isolated SQL Server instance with the test database named `Prism`, or have the DBA make reviewed test copies with the target database name changed. Running these files unchanged on an instance that also has production `Prism` can switch to that production database.
- `/api/readyz` only checks that SQL can run `SELECT 1`. It does not confirm these migrations or permissions are complete.

This order is based on the script dependencies in the repository. It has not yet been validated against a representative customer database. The DBA must verify the customer-specific schema and test the full sequence on a restored copy before using it in production.

## Pre-project storage candidate

`015_prb_preproject_storage.sql` is an additive, database-name-guarded migration
for the application's pre-project workflow. It has not been integration-tested
on SQL Server and is not part of the approved clean-install sequence. It must
be reviewed and tested on a representative isolated database before production
use. It does not migrate existing desktop projects. The older files in
`do-not-run/` remain excluded.
