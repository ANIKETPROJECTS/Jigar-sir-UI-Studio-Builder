# PRISM Pre-Booking

UI-only marketing workspace for managing clients, projects, and pre-booking enquiries for a film and post-production studio.

## Run & Operate

- The Replit preview runs the `artifacts/prism-pre-booking: web` service defined in `artifacts/prism-pre-booking/.replit-artifact/artifact.toml`.
- Install the web app and its workspace dependencies with `pnpm install --filter @workspace/prism-pre-booking...`.
- Check the web app with `pnpm --filter @workspace/prism-pre-booking run typecheck`.
- The current PRISM app uses local mock data. It does not require a database URL or external service credentials to run.

## Stack

- pnpm workspaces, React, Vite, and TypeScript
- Client-side state and sample data are implemented in the PRISM web artifact.

## Where things live

- `artifacts/prism-pre-booking/src/` — PRISM web UI and local mock data.
- `artifacts/prism-pre-booking/.replit-artifact/artifact.toml` — preview path, service command, and port.
- `artifacts/api-server/` and `lib/db/` — separate API and database scaffolding; they are not needed by the current UI-only preview.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
