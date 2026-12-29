---
name: PRISM lookup consolidation
description: The user's constraint for replacing PRISM's paired lookup tables.
---

Use the existing `dbo.VCComboData` table without adding or changing columns. Scope PRISM lookup categories by encoding company ID and purpose into `VCPurpose`; keep codes within 10 characters and display labels within 50. If desktop compatibility or data limits make this unsafe, retain `mkt.PRB_Lookup` alone instead of requiring both PRB lookup tables.

**Why:** the user explicitly chose direct use of the legacy combo table, accepted its existing character limits, and wants to avoid both PRB lookup tables.

**How to apply:** keep the legacy table schema unchanged. Before retiring the PRB tables, copy and verify company-mapped lookup values, confirm desktop PRISM compatibility, and apply only a reviewed DBA migration.
