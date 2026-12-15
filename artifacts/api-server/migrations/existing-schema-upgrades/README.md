# Existing web-schema upgrades only

These scripts are **not part of the clean install from a legacy `dbo`-only database**. Migration `001_prb_schema.sql` already includes these columns for a new web schema.

An authorized DBA may review these only when the database already has the PRISM web schema and is missing the corresponding fields:

1. `009_prb_quote_line_discounts.sql`
2. `010_prb_quote_carryforward_credit.sql`
3. `011_prb_quote_gst_snapshot.sql`

Check the existing columns and quote data first. Migration `010` updates eligible unsent draft quotes as described in the SQL. Back up and test on an isolated restore before applying changes.
