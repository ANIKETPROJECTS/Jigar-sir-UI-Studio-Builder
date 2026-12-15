# PRISM Pre-Booking

Marketing workspace for managing PRISM clients, contacts, projects, enquiries, conversations, and quote versions.

## Database boundary

- The application connects to the existing SQL Server database `Prism` through the API server. Windows production uses direct SQL Server TCP; SSH relay is retained only for the managed development workflow.
- New web-module tables use the separate `mkt.PRB_*` namespace. The application never creates or migrates database objects at startup.
- For a legacy `dbo`-only database, an administrator must review and run the ordered clean-install sequence in `artifacts/api-server/migrations/README.md` before enabling web access.
- User management additionally requires administrator review and execution of `003_prb_web_users.sql`. Independent web-user client/contact storage requires `004_prb_web_clients.sql`. Granular create/edit/delete permissions and the recoverable Archive require administrator review and execution of `005_prb_permissions_archive.sql`. That migration creates `mkt` tables and grants the application role object-level `DELETE` on selected records solely for API-guarded permanent Archive purges. Migration 003 reads existing desktop identities only to preserve existing web logins.
- Administrator-owned employee profiles require administrator review and execution of `006_prb_employee.sql`. Existing users are not automatically assigned employee profiles.
- The schema migration creates only the new `mkt` schema and `PRB_` tables. It must not alter existing Prism tables or views.
- Employee project assignments require administrator review and execution of `artifacts/api-server/migrations/007_prb_project_employee.sql`. Employee access is restricted to assigned projects and their client records.
- Per-service quote discounts require administrator review and execution of `artifacts/api-server/migrations/existing-schema-upgrades/009_prb_quote_line_discounts.sql` only on existing web-schema installations missing the field. New installs include the column in migration 001.
- Deferred quote discounts and client-credit application require administrator review and execution of `artifacts/api-server/migrations/existing-schema-upgrades/010_prb_quote_carryforward_credit.sql` only on existing web-schema installations missing the fields. New installs include them in migration 001.
- Quotation GST snapshots require administrator review and execution of `artifacts/api-server/migrations/existing-schema-upgrades/011_prb_quote_gst_snapshot.sql` only on existing web-schema installations missing the fields. New installs include them in migration 001. The SQL app role also needs read access to `dbo.mCompany` as granted by migration 002 for new installations.
- Company isolation requires administrator review and execution of `artifacts/api-server/migrations/012_prb_company_isolation.sql` while there is exactly one company. The migration assigns existing users and records to that company without changing desktop tables. Login IDs remain globally unique. The sign-in page does not offer company administrator setup once web accounts exist.
- The employee company ID requires administrator review and execution of `artifacts/api-server/migrations/013_prb_employee_company.sql` after migration 012. It adds `fkCompId` only to the web employee table and checks it against the employee and owning administrator's company memberships.
- Private quotation remarks require administrator review and execution of `artifacts/api-server/migrations/014_prb_quote_internal_remarks.sql`. Keep them separate from client-facing Scope of Work and exclude them from PDFs and quote communications.
- Internal-note text stays plain Unicode text in `mkt.PRB_EnquiryInteraction.Body` (`nvarchar(max)`). Bullet formatting is stored as literal `• ` line prefixes; ordinary headings and lines remain unprefixed. Do not add a new column or serialize note formatting as JSON.
- The API may read legacy client, contact, project, status, and active-user data. Legacy writes are limited to actions initiated by a signed-in user in the web UI and to the specific legacy records required by those actions.
- Do not run SQL mutations or DDL against Prism directly as the agent. Never read `dbo.mUser.UserPwd`.
- The web application uses a separate password stored as a scrypt hash in `mkt.PRB_WebLogin`; it does not use or modify the legacy Prism password.

## Run & verify

- The web preview uses the managed `artifacts/prism-pre-booking: web` workflow.
- The SQL relay and JSON API use the managed `artifacts/api-server: API Server` workflow.
- Windows service installations set `PRISM_CONFIG_DIR` to an external folder containing `database.env` and `application.env`; the API fails startup if either file is missing. Direct SQL uses `PRISM_SQL_HOST`, `PRISM_SQL_PORT`, `PRISM_SQL_DATABASE`, `PRISM_SQL_USER`, and `PRISM_SQL_PASSWORD`. The development workflow may use its configured SSH relay. `SESSION_SECRET` must contain at least 32 bytes; `PRISM_WEB_BOOTSTRAP_TOKEN` is used for first-admin setup.
- The development SSH relay keeps its existing `Prism`/`Aniket` defaults for preview compatibility. Windows direct SQL requires an explicit host, database user, and password; it has no customer-login fallback.
- Regenerate API clients and schemas with `pnpm --filter @workspace/api-spec run codegen`.
- Check generated libraries with `pnpm run typecheck:libs`.
- Check the API with `pnpm --filter @workspace/api-server run typecheck`.
- Check the web app with `pnpm --filter @workspace/prism-pre-booking run typecheck`.

## Stack and locations

- pnpm workspaces, Node.js 24, React, Vite, TypeScript, Express, and SQL Server. Windows production uses direct SQL; the SSH relay exists only for development compatibility.
- `artifacts/prism-pre-booking/src/` contains the live-data web UI and auth gate.
- `artifacts/api-server/src/routes/` contains session, PRISM data, and health endpoints.
- `artifacts/api-server/migrations/README.md` lists the clean-install order; existing-schema upgrades and excluded one-off scripts are kept in separate subfolders.
- `lib/api-spec/openapi.yaml` is the source contract for generated API clients and validation schemas.
- `lib/db/` is a separate PostgreSQL scaffold and is not used by the PRISM SQL Server connector.
