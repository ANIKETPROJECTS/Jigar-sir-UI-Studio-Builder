# PRISM Pre-Booking

Marketing workspace for managing clients, projects, and pre-booking enquiries for a film and post-production studio.

## Run & Operate

- The Replit preview runs the `artifacts/prism-pre-booking: web` service defined in `artifacts/prism-pre-booking/.replit-artifact/artifact.toml`.
- Install the web app and its workspace dependencies with `pnpm install --filter @workspace/prism-pre-booking...`.
- Check the web app with `pnpm --filter @workspace/prism-pre-booking run typecheck`.
- The SQL relay runs in the separate `artifacts/api-server: API Server` workflow.
- Install the API server and its workspace dependencies with `pnpm install --filter @workspace/api-server...`.
- Check the API server with `pnpm run typecheck:libs && pnpm --filter @workspace/api-server run typecheck`.
- The API server requires Node.js 24, `PRISM_RELAY_PRIVATE_KEY_B64` and `PRISM_SQL_PASSWORD` secrets, plus `PRISM_RELAY_HOST` and `PRISM_RELAY_HOST_KEY` environment variables.
- `PRISM_SQL_DATABASE` and `PRISM_SQL_USER` are optional; they default to `Prism` and `Aniket`.
- The API server verifies the SQL connection on startup with `SELECT DB_NAME()`. It does not yet expose client/project CRUD routes.
- The SQL permission setup grants `prism_app_crud` table creation and CRUD rights in the `replit_agent` schema. The test table `replit_agent.ReplitCrudSmokeTest_20261211` remains empty after a successful CRUD check.

## Stack

- pnpm workspaces, Node.js 24, React, Vite, and TypeScript
- The PRISM web artifact still reads and writes its sample records in browser storage.
- The API server uses SQL Server through an SSH relay; `lib/db/` is a separate PostgreSQL scaffold.

## Where things live

- `artifacts/prism-pre-booking/src/` — PRISM web UI and local mock data.
- `artifacts/prism-pre-booking/.replit-artifact/artifact.toml` — preview path, service command, and port.
- `artifacts/api-server/src/lib/prism-sql.ts` — SSH relay and SQL Server connection.
- `artifacts/api-server/src/routes/` — API routes; currently only health is exposed.
- `lib/db/` — PostgreSQL scaffold, not used by the PRISM SQL Server connector.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
