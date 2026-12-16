---
name: PRISM SQL migration safety
description: Project-specific rules for portable, data-preserving SQL Server migrations.
---

Every current customer migration should begin with an editable `@ExpectedDatabase` and fail unless the selected SSMS database matches. Do not use `USE` statements or SQLCMD-only directives. Never update or delete legacy `dbo` rows during migration; put new module-owned data in `mkt`. A user explicitly authorized one demo/test-only additive insert into `dbo.mCompany` when it is empty; never use that sample row for a live client. Keep any unchanged historical migration snapshot in a clearly marked, non-runnable archive.

**Why:** The user deploys the same PRISM web module to multiple client databases with different database names, clients may not allow SSMS SQLCMD Mode, and customer legacy data must not be overwritten or deleted by migrations.

**How to apply:** Check every new or revised SQL file for its target guard, standard-query compatibility, and DML/DDL effects on existing `dbo` objects. Keep any destructive legacy migration disabled in the active tree and clearly warn that the original archive is not for execution. Only seed `dbo.mCompany` in the isolated demo/test case where it is empty, without changing existing company records.
