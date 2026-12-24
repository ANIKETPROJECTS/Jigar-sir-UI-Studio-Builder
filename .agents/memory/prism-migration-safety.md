---
name: PRISM SQL migration safety
description: Project-specific rules for portable, data-preserving SQL Server migrations.
---

Every current customer migration should begin with an editable `@ExpectedDatabase` and fail unless the selected SSMS database matches. Do not use `USE` statements or SQLCMD-only directives. Never update or delete existing legacy business rows during migration; put module-owned data in `mkt`. Migration 016 is an explicit approved exception that inserts retired web clients/contacts into the existing Prism masters and advances only their `dbo.IdSerial` counters; it must not overwrite/delete existing customers, contacts, or projects. A user explicitly authorized one demo/test-only additive insert into `dbo.mCompany` when it is empty; never use that sample row for a live client. Keep any unchanged historical migration snapshot in a clearly marked, non-runnable archive.

**Why:** The user deploys the same PRISM web module to multiple client databases with different database names, clients may not allow SSMS SQLCMD Mode, and customer legacy data must not be overwritten or deleted by migrations.

**How to apply:** Check every new or revised SQL file for its target guard, standard-query compatibility, and DML/DDL effects on existing `dbo` objects. Keep any destructive legacy migration disabled in the active tree and clearly warn that the original archive is not for execution. Only seed `dbo.mCompany` in the isolated demo/test case where it is empty, without changing existing company records. For the approved client/contact consolidation, allocate new keys through the established Prism serial rows, insert-only into legacy masters, preserve and remap dependent PRISM records, and fail/rollback on any unresolved reference or collision.
