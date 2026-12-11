---
name: PRISM product scope
description: User-defined product boundaries and compatibility requirements for PRISM Pre-Booking.
---

PRISM Pre-Booking is the marketing CRM that runs before the existing P.R.I.S.M. desktop booking application. Keep the existing database schema unchanged and put web-module-owned data in a separate `mkt` schema with distinct table names. Reuse existing customer, contact, project, and other operational records only as described in the approved project plan.

**Why:** The user provided a development plan requiring desktop compatibility, no structural edits to existing Prism tables, and new module data isolated in `mkt`. The plan permits data-only writes to a limited set of existing tables while leaving their schema and booking logic unchanged.

**How to apply:** Use versioned additive scripts for `mkt`; never alter, drop, rename, or add columns/indexes/constraints/triggers to existing tables or views. Route any permitted legacy-row writes through one reviewed data-access layer and preserve desktop ID/audit conventions. If “untouched” is clarified to mean no data writes to existing rows, confirm that before implementing writes. Preserve exact existing column names and Y/N flags. Keep interaction history append-only; corrections are new linked entries, never deletion.
