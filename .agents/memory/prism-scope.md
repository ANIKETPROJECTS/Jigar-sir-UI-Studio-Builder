---
name: PRISM product scope
description: User-defined product boundaries and compatibility requirements for PRISM Pre-Booking.
---

PRISM Pre-Booking is the marketing CRM that runs before the existing P.R.I.S.M. desktop booking application. Keep the existing database schema unchanged and put web-module-owned data in a separate `mkt` schema with distinct table names. Reuse existing customer, contact, project, and other operational records only as described in the approved project plan.

Existing positive-ID clients, contacts, and projects are shared legacy records in `dbo`. `mkt.PRB_WebClient`, `mkt.PRB_WebContact`, and `mkt.PRB_WebClientContact` are only for independent web-only records, so an empty `PRB_WebClient` table is normal when none were created.

**Why:** The user provided a development plan requiring desktop compatibility, no structural edits to existing Prism tables, and new module data isolated in `mkt`. The user clarified that client and project data should use shared legacy records rather than duplicate web records.

**How to apply:** Use versioned additive scripts for `mkt`; never alter, drop, rename, or add columns/indexes/constraints/triggers to existing tables or views. Route existing positive-ID records to legacy tables based on record ID, not the signed-in user ID. Keep independent web records separate and negative-ID-addressed. Do not treat an empty `PRB_WebClient` as a database failure or migrate legacy records into it. The application may support user-initiated CRUD as approved, but the agent must not independently execute legacy-database DDL or DML; ask before any database mutation or write test. Preserve exact existing column names and Y/N flags. Keep interaction history append-only; corrections are new linked entries, never deletion.

Each customer must be able to operate an independent PRISM installation on Windows Server using direct SQL Server connectivity. Production must not depend on Replit, an SSH tunnel, or a VPS relay; configuration, files and backups remain customer-owned and outside versioned application releases.

**Why:** The user explicitly set independent customer Windows hosting, direct SQL, and no Replit/SSH/VPS production dependency as the target deployment.

**How to apply:** Keep relay compatibility development-only. Load customer-specific settings from external protected files, build Windows releases from a pinned lockfile, and keep customer database/files/configuration separate from each Git release. Do not claim Windows Server compatibility before the Windows build and server workflow pass.

The Prism database uses compatibility level 100 and a case-insensitive collation.

**Why:** The user confirmed these existing database settings and does not plan to change the compatibility level.

**How to apply:** Keep migration and application SQL compatible with level 100, and ensure column names remain distinct when compared case-insensitively. Validate scripts without executing database writes.

Deleted records should go to a separate Archive section, where they can be restored or permanently deleted.

**Why:** The user asked for an Archive section with restore and permanent-delete options.
**How to apply:** Make archive operations subject to user permissions and creator-only visibility; protect related records and require confirmation for permanent deletion.

Project approval and completion lock project details for everyone, including administrators. Credits and links remain editable.

**Why:** The user specified hardcoded locking rules without new database tables, and confirmed that nobody may change locked details.
**How to apply:** Enforce locks in the API as well as the UI. Keep credits and links editable subject to ordinary project permissions; coordinate separate desktop booking enforcement independently.

New employees are users with separate employee profiles, visible and manageable only by the administrator who created them. Employee and administrator roles are separate. Do not automatically assign existing non-admin users to administrators.

**Why:** The user specified separate employee storage and per-administrator ownership, and chose to apply it only to new employees.
**How to apply:** Preserve existing user logins and permissions; enforce employee ownership on every employee-management operation and user-facing employee list.

Only active administrators can be selected as Studio In Charge. Project In-charge is a separate assignment to an employee profile. Employees in one company share customer, contact, and project records and may edit them subject to section permissions and project locks. An employee may create a project and choose an active employee under the same Management administrator as Project In-charge; one employee can hold a project at a time. On existing projects, employees may claim only an unassigned project for themselves. Claims are allowed for Discussion, Project Approved, and Work In Progress, but not Work Done or Closed. Workspace enquiries and related records are visible only to their owner.

**Why:** The user clarified employee sharing and editing, approved self-claims, then allowed employee project creation with an employee assignee from the same Management administrator's team.
**How to apply:** Enforce shared record access only within the employee's company. Keep Studio In Charge admin-only, allow new-project assignment only to active teammates with the same owning administrator, allow self-claim only for unassigned existing projects, preserve project locks and action permissions, and enforce Workspace owner checks in the API and UI.

Web pre-projects must remain separate from `dbo.mProject` until a won project is submitted for conversion. The conversion form should contain only the fields shown in the desktop Project Master.

**Why:** The user clarified that the web application manages pre-project conversations and the legacy project table is for confirmed projects.
**How to apply:** Preserve related data and employee access during conversion. For existing records, the user chose to move web Discussion projects without desktop activity; leave projects with desktop activity for review.

Company accounts and business records must be isolated. Administrators and other users may sign in only to a company they are assigned to; each company's user management and business records must be separate.
Web login IDs must remain globally unique across companies.
All existing employees belong to the current company. Do not offer company administrator setup on the sign-in page when accounts already exist.

**Why:** The user requested company selection at sign-in and explicitly chose separate business records for each company.

**How to apply:** Enforce company membership and record isolation on the server, including direct API access, and preserve existing users and records during any migration. Do not treat a company dropdown alone as isolation.
