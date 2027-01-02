---
name: PRISM ID counters
description: The chosen storage and migration rules for PRISM-owned generated IDs.
---

Use the existing `dbo.IdSerial` table for PRISM-generated IDs without changing its columns or reusing desktop serial keys. Name each PRB row `M<table-name>!PK<primary-key-column>` in uppercase, retain underscores in table names, and make `SerialDesc` identify its table. Preserve every `LastId` value when migrating names.

**Why:** The user chose the legacy serial naming convention so PRB counters are recognizable alongside existing desktop rows.

**How to apply:** Keep counter updates atomic inside the record transaction. Derive each key from the actual table and primary-key column, preserve all counter values, and never execute schema migrations from the application environment.
