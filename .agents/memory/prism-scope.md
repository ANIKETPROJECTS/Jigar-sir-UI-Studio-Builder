---
name: PRISM product scope
description: User-defined product boundaries and compatibility requirements for PRISM Pre-Booking.
---

PRISM Pre-Booking sits in front of the existing P.R.I.S.M. desktop booking application for a film/post-production studio's marketing team. The requested scope is only Client Master, Project Master, and the conversation-based Client Workspace.

**Why:** The user explicitly requested a UI-only first build, with no backend, login, dashboards, reports, bookings, challans, leave, or user-management screens.

**How to apply:** Keep additions within these boundaries unless the user expands scope. Prepare for a future MSSQL REST API rather than replacing the existing system. Preserve exact database column names and Y/N string flags. Interaction history must remain append-only; corrections are new linked entries, never deletion.
