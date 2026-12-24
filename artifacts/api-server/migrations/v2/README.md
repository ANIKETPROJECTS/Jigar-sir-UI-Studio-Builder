# PRISM migrations — V2 snapshot

This folder is a copy of the migration scripts as they currently exist in the
parent `migrations/` folder. The SQL files were copied without changing their
contents.

- Run-order and safety guidance: `../README.md`
- Existing web-schema upgrades: `existing-schema-upgrades/`
- Disabled or draft scripts: `do-not-run/` — do not execute these.
- Historical original scripts: `../v1/` — archive only; do not execute.
- Migration 016 migrates any web-only client/contact rows and links into the
  legacy Prism masters, remaps related PRISM module references, then removes
  the web-only tables. It leaves existing legacy business rows unchanged and
  must be rehearsed on a restored database first.

The V2 snapshot includes all current root SQL scripts, the existing-schema
upgrade scripts, and the disabled/draft scripts so the snapshot reflects the
full current migration tree. Inclusion here does not make a disabled or draft
script approved for use.
