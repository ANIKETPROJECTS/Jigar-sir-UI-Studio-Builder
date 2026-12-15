# Excluded from standard installation

These files are preserved for historical or administrator review. Do not run them as part of a normal customer installation or update:

- `008_prb_preproject_schema.sql` — draft; explicitly stops with an error.
- `008b_prb_move_discussion_projects_DRAFT.sql` — draft; explicitly stops with an error.
- `008_admin_prism_project18.sql` — customer-specific one-off; can move and delete legacy project 18.
- `015_prb_preproject_candidate.sql` — guarded candidate for additive storage only; not validated on SQL Server and explicitly stops.

Do not move these files back into the clean-install run order without an approved, tested migration plan.
