---
name: PRISM product scope
description: User-defined product boundaries and compatibility requirements for PRISM Pre-Booking.
---

PRISM Pre-Booking is the marketing CRM that runs before the existing P.R.I.S.M. desktop booking application. Preserve the legacy schema except for the user-management change the user has explicitly requested: PRISM accounts should use `dbo.mUser`, and `mkt.PRB_WebUser` should become safely removable. Keep other web-module-owned data in the `mkt` schema. Reuse existing customer, contact, project, and other operational records only as described in the approved project plan.

Clients and contacts must use the existing legacy Prism tables directly; do not keep separate `mkt.PRB_WebClient`, `mkt.PRB_WebContact`, or `mkt.PRB_WebClientContact` masters. The approved migration copies existing web-only rows and their links into the legacy masters before retiring those three tables. All PRISM projects, including Discussion-stage projects, use `dbo.mProject`; `mkt.PRB_ProjectMkt` holds PRISM-specific project fields and `mkt.PRB_ProjectEmployee` is the only employee-assignment table. Retire `mkt.PRB_PreProject` and `mkt.PRB_PreProjectEmployee` through migration 019 after copying their existing rows.

**Why:** The user clarified that separate customer/contact masters duplicate existing desktop data and explicitly approved moving old web-only rows into the legacy masters. The user later chose the legacy project table as the only project master.

**How to apply:** Use versioned scripts for module-owned `mkt` changes. Do not alter legacy tables beyond specifically approved changes. Keep web password hashes and lockout state in `mkt.PRB_WebLogin`. Retire `mkt.PRB_WebUser` only through a separate guarded migration after DBA review; never execute database DDL/DML from the app-development environment. Route clients and contacts through `dbo.mCustomer`, `dbo.mContact`, and `dbo.mCustomer_Contact`. Migration 016 may add converted web rows and advance their established serial counters, but must never overwrite/delete existing legacy business rows; remap dependent PRISM references atomically and abort on conflicts. Migration 019 may add old PRISM Discussion projects to `dbo.mProject`, preserve project IDs and assignments, and drop only the two retired `mkt` pre-project tables after dependency checks. Preserve exact existing column names and Y/N flags. Keep interaction history append-only; corrections are new linked entries, never deletion.

Each customer must be able to operate an independent PRISM installation on Windows Server using direct SQL Server connectivity. Production must not depend on Replit, an SSH tunnel, or a VPS relay; configuration, files and backups remain customer-owned and outside versioned application releases.

**Why:** The user explicitly set independent customer Windows hosting, direct SQL, and no Replit/SSH/VPS production dependency as the target deployment.

**How to apply:** Keep relay compatibility development-only. Load customer-specific settings from external protected files, build Windows releases from a pinned lockfile, and keep customer database/files/configuration separate from each Git release. Do not claim Windows Server compatibility before the Windows build and server workflow pass.

The Prism database uses compatibility level 100 and a case-insensitive collation.

**Why:** The user confirmed these existing database settings and does not plan to change the compatibility level.

**How to apply:** Keep migration and application SQL compatible with level 100, and ensure column names remain distinct when compared case-insensitively. Validate scripts without executing database writes.

Deleted records should go to a separate Archive section, where they can be restored or permanently deleted.

**Why:** The user asked for an Archive section with restore and permanent-delete options.
**How to apply:** Make archive operations subject to user permissions and creator-only visibility; protect related records and require confirmation for permanent deletion.

Permanent deletion should cascade through linked PRISM records and legacy masters, preserve desktop bookings and challans, and stop without changes when either exists. Shared contacts must remain if another client still uses them; company-owned records must not cross company boundaries.

**Why:** The user explicitly approved deleting linked legacy records, then chose to preserve bookings and block deletion when booking data exists.
**How to apply:** Check both current and historical desktop booking tables and client challans before deleting legacy masters. Do not rely on SQL foreign keys, because the legacy booking tables store project/client IDs without defining foreign-key constraints. Keep cascades transactional, preserve shared contacts and cross-company records, and require confirmation in the Archive UI.

Project approval and completion lock project details for everyone, including administrators. Credits and links remain editable.

**Why:** The user specified hardcoded locking rules without new database tables, and confirmed that nobody may change locked details.
**How to apply:** Enforce locks in the API as well as the UI. Keep credits and links editable subject to ordinary project permissions; coordinate separate desktop booking enforcement independently.

All PRISM users, including admins, are employees. Employee creation has two credential choices: with credentials or without credentials. Credentialed employees can be marked as admins with an `Is admin` toggle; admin status does not make them a separate employee type. Store account identity in `dbo.mUser` and employee profiles in `mkt.Employee`. Keep employee profiles visible and manageable only to their owning manager, and do not assign existing users to managers automatically.

**Why:** The user clarified that every PRISM user, including admins, is an employee and that admin is a status on a credentialed employee, not a separate employee type.
**How to apply:** Show the two credential choices and an admin toggle only for credentialed employees. Label admin accounts as employees plus an admin marker. Enforce employee-profile ownership on every employee-management operation and user-facing employee list. Account-required assignments must use active web accounts; reference-only fields may use employee profiles.

For new credentialed employees, create the employee profile and `dbo.mUser` row together; set `AdminFlg='Y'` only when `Is admin` is checked. The user explicitly chose to use the entered password for both desktop PRISM and PRISM web sign-in, with the desktop password stored as entered in `dbo.mUser.UserPwd`.

**Why:** The user confirmed that all credentialed employees need `dbo.mUser` identities and approved the existing desktop system's readable password field for new account creation. Web sign-in needs a protected credential and lockout state, while desktop PRISM uses its own existing password field and compatibility rules.
**How to apply:** Keep the submitted password out of logs, responses, and audit records. Store only a password hash for PRISM web sign-in; write the original value only to the desktop field at account creation. Self-service changes update the web hash only. Keep `mkt.PRB_WebLogin` for web password hashes and lockout state; never read or return the desktop password.

Permanently deleting an archived employee removes their PRISM employee profile and project assignments, disables any linked PRISM sign-in, retains the `dbo.mUser` desktop account, and preserves audit history.

**Why:** The user chose to disable PRISM while keeping the desktop login, remove PRISM project assignments, and retain history when adding employee deletion.

**How to apply:** Restrict permanent employee deletion to archived profiles owned by the current manager. Keep `dbo.mUser`, bookings, and audit rows intact; record the employee profile and removed PRISM assignments in a new audit entry. Do not execute the required SQL permission migration from the app-development environment.

The user now wants `dbo.mUser` to replace `mkt.PRB_WebUser` as PRISM's account master. The user states that `AdminFlg='Y'` identifies an administrator whose extra authority is changing other users' passwords, including other administrators' passwords.

**Why:** The user explicitly chose the legacy user table and described the administrator rule from the business owner.
**How to apply:** Keep web password hashes and lockout state in `mkt.PRB_WebLogin`; do not use `AdminFlg` as a substitute for section/action rights. Do not change `dbo.mUser.UserPwd` nullability until desktop compatibility is confirmed.

Keep PRISM section, scope, and create/edit/delete permissions in `mkt.PRB_UserRights`; action permissions use rows with `ActionCode` values. The application must not depend on `mkt.PRB_ActionRights`.

**Why:** The user chose to keep one permissions table and retire the separate action-permissions table.
**How to apply:** Preserve section rows with an empty `ActionCode`; store action rights in additional rows. Migrate and verify existing action permissions before dropping the separate table.

Studio In Charge and Project In-charge assignments require active PRISM accounts; reference-only project-role names may refer to any active employee profile. AdminFlg grants existing-password change authority only, not general application access. Employees in one company share customer, contact, and project records and may edit them subject to section permissions and project locks. An employee may create a project and choose an active employee under the same owning manager as Project In-charge; one employee can hold a project at a time. On existing projects, employees may claim only an unassigned project for themselves. Claims are allowed for Discussion, Project Approved, and Work In Progress, but not Work Done or Closed. Workspace enquiries and related records are visible only to their owner.

**Why:** The user clarified employee sharing and editing, approved self-claims, then allowed employee project creation with an employee assignee from the same owning manager's team.
**How to apply:** Enforce shared record access only within the employee's company. Keep account assignments limited to active sign-in users, allow new-project assignment only to active teammates with the same owning manager, allow self-claim only for unassigned existing projects, preserve project locks and action permissions, and enforce Workspace owner checks in the API and UI.

All project lifecycle stages, including Discussion, must be stored in `dbo.mProject`. Use `mkt.PRB_ProjectEmployee` for assignments from project creation through conversion. A won enquiry may update its linked project to Project Approved, but it does not move the project between master tables. The conversion form should contain only the fields shown in the desktop Project Master.

**Why:** The user chose the legacy project master as the only project master and wants one assignment table for every project stage.
**How to apply:** Keep the project ID stable across enquiry conversion, preserve assignments and related marketing records, and require a valid `PRB_StatusMap` desktop status before inserting older pre-project rows into `dbo.mProject`.

Company accounts and business records must be isolated. Use `dbo.mUser.fkCompId` as the source of a credentialed user's company. Keep `mkt.PRB_CompanyRecord` for business-record ownership; the application must not depend on `mkt.PRB_CompanyMembership`.
Web login IDs must remain globally unique across companies.
All existing employees belong to the current company. Do not offer company administrator setup on the sign-in page when accounts already exist.
Store audit-row company ownership directly in `mkt.PRB_AuditLog.fkCompanyId`; do not use a separate `mkt.PRB_CompanyAudit` mapping table.

**Why:** The user requested company isolation, confirmed that `dbo.mUser.fkCompId` already assigns users to companies, and explicitly chose to keep `mkt.PRB_CompanyRecord` while retiring `mkt.PRB_CompanyMembership`.

**How to apply:** Resolve user company access from `dbo.mUser.fkCompId` and enforce record isolation on the server, including direct API access. Keep `mkt.PRB_CompanyRecord` unchanged. Remove the membership table only through a reviewed, data-checked SQL Server migration; do not run database changes from the app-development environment.
**Why:** The user chose `mkt.PRB_AuditLog` as the only audit-history table and approved retiring `mkt.PRB_CompanyAudit`.

**How to apply:** Keep company ID required on each audit row, backfill it from the existing audit-company mapping before dropping that table, and filter activity directly by the stored company ID. Do not infer historical company ownership from a user's current company.

For the planned PRISM employee/account redesign, the user says all data in the new `mkt` tables can be deleted, so the redesign does not need to backfill or preserve current PRISM module records.

**Why:** The user explicitly said they will delete the data in the new `mkt` tables.

**How to apply:** Treat this only as permission to design without preserving existing `mkt` rows; do not execute deletes or alter legacy `dbo` tables without a separate explicit request.
