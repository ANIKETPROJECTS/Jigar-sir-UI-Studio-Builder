---
name: PRISM lookup consolidation
description: The user's constraint for replacing PRISM's paired lookup tables.
---

First evaluate whether PRISM can use the existing `dbo.VCComboData` table without adding or changing columns. If that cannot meet company isolation and lookup requirements safely, retain one of `mkt.PRB_Lookup` or `mkt.PRB_CompanyLookup` rather than requiring both.

**Why:** the user explicitly requested a path that avoids both PRB lookup tables and any new columns in the legacy combo table, with a one-table PRB fallback.

**How to apply:** do not modify the legacy table or drop PRB lookup tables without a reviewed app change and compatibility checks against desktop PRISM.
