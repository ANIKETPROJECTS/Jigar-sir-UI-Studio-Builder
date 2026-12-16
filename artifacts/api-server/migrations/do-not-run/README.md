# Excluded from standard installation

These files are preserved for historical or administrator review. Do not run them as part of a normal customer installation or update:

- `008_prb_preproject_schema.sql` — draft; explicitly stops with an error.
- `008b_prb_move_discussion_projects_DRAFT.sql` — draft; explicitly stops with an error.
- `008_admin_prism_project18.sql` — disabled customer-specific script; its original could delete legacy project 18 and is preserved only in `../v1/`.
- `015_prb_preproject_candidate.sql` — guarded candidate for additive storage only; not validated on SQL Server and explicitly stops.

These files have an editable `@ExpectedDatabase` guard and do not require SQLCMD Mode. Do not run them or move them into the clean-install order. The historical `v1/` copies are for reference only and must never be executed.
