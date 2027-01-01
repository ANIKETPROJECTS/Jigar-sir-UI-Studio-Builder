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

PRISM uses one module scope per customer database. Do not use `ClientCode` as an additional scope or keep `mkt.PRB_Config`; company ownership is handled separately.

**Why:** The user chose to remove the unused configuration table and the `ClientCode` scope because each PRISM installation uses its own database.

**How to apply:** Keep active runtime queries and final schema free of `ClientCode` and `PRB_Config`. Preserve older migration files needed to upgrade existing installations, and remove the legacy scope through a later guarded migration.

Deleted records should go to a separate Archive section, where they can be restored or permanently deleted.

**Why:** The user asked for an Archive section with restore and permanent-delete options.
**How to apply:** Make archive operations subject to user permissions and creator-only visibility; protect related records and require confirmation for permanent deletion.

Permanent deletion should cascade through linked PRISM records and legacy masters, preserve desktop bookings and challans, and stop without changes when either exists. Shared contacts must remain if another client still uses them; company-owned records must not cross company boundaries.

**Why:** The user explicitly approved deleting linked legacy records, then chose to preserve bookings and block deletion when booking data exists.
**How to apply:** Check both current and historical desktop booking tables and client challans before deleting legacy masters. Do not rely on SQL foreign keys, because the legacy booking tables store project/client IDs without defining foreign-key constraints. Keep cascades transactional, preserve shared contacts and cross-company records, and require confirmation in the Archive UI.

Project approval and completion lock project details for everyone, including administrators. Credits and links remain editable.

**Why:** The user specified hardcoded locking rules without new database tables, and confirmed that nobody may change locked details.
**How to apply:** Enforce locks in the API as well as the UI. Keep credits and links editable subject to ordinary project permissions; coordinate separate desktop booking enforcement independently.

PRISM accounts and employee profiles are separate. `dbo.mUser` holds every person with a login, whether or not they are an employee; `mkt.Employee` holds actual employees and links to `dbo.mUser` only when that employee has an account. Supported combinations are account+employee, account-only, and employee-only; neither is invalid. Employee-only records can appear in reference dropdowns but cannot be assignment recipients. Employee profile fields include name, short name, contact number, and optional email. Account-only records use name and short name; skip contact number and email for them for now.

**Why:** The user replaced the earlier all-users-are-employees decision with a three-case matrix: an account and employee may coexist, either may exist alone, but a person with neither is not a supported record.
**How to apply:** Treat account creation and employee-profile creation as separate choices. Keep employee-only profile data out of `dbo.mUser`; keep account holders in `dbo.mUser`, PRISM credentials in `mkt.PRB_WebLogin`, and section/action access in `mkt.PRB_UserRights`. Require an active account for assignments while allowing accountless employee profiles in reference-only lists. Do not collect contact numbers or email for account-only users for now. Only existing Admin accounts can grant or clear AdminFlg; AdminFlg Y grants password-change authority only, never section or action access.

For a person who is both an employee and account holder, create the `mkt.Employee` profile and `dbo.mUser` account together. For an account-only person, create no employee profile; for an employee without credentials, create no account or web-login row. The user explicitly chose to use the entered password for both desktop PRISM and PRISM web sign-in, with the desktop password stored as entered in `dbo.mUser.UserPwd`.

**Why:** The user requires non-employee account holders to be represented in the legacy account table, accountless employees to remain available as people, and the existing desktop password behavior to remain compatible.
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

Studio In Charge and Project In-charge assignments require active PRISM accounts; reference-only project-role names may refer to active employee profiles even when those employees have no account. AdminFlg grants password-change authority only. Section/action permissions control application access independently of employee status. Project access follows creator/assignee rules and project locks. Workspace enquiries and related records are visible to their creator, owner, or the active account assigned to their project.

**Why:** The user clarified that account and employee-profile existence are independent, assignments need login accounts, and AdminFlg must not grant section/action access.
**How to apply:** Enforce company boundaries and permissions in the API. Use only active PRISM accounts as assignment recipients; do not require an employee profile or same-manager ownership. Keep employee-only profiles in reference lists. Allow project-wide users with project edit permission to assign active accounts, and preserve self-claim status and lock rules. Enforce creator, enquiry-owner, and assigned-project access in the API and UI.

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
