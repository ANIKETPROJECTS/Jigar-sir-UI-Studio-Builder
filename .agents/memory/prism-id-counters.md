---
name: PRISM ID counters
description: The chosen storage and migration rules for PRISM-owned generated IDs.
---

Use dedicated `PRB!<counter>` rows in the existing `dbo.IdSerial` table for PRISM-generated IDs. Keep the table's columns unchanged and do not reuse existing desktop serial keys. Migrate every old PRB counter value, raise active counters to at least their current maximum stored ID, then retire `mkt.PRB_IdCounter` only after dependency checks.

**Why:** The user chose `dbo.IdSerial` so PRISM can retire its duplicate counter table without altering the legacy schema.

**How to apply:** Keep counter updates atomic inside the record transaction. Require a unique key on `pkSerialId`, retain namespaced PRB keys, preserve all old counter values during migration, and never execute the destructive migration from the application environment.
