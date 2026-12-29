# PRISM Database Table Inventory

**Prepared:** 11 December 2026  
**Scope:** Tables used by the PRISM Pre-Booking application and tables defined by its database migrations.

## Important scope note

**This is a historical inventory, not the current deletion checklist.** Migrations 016–019 retire the separate web client/contact tables, `mkt.PRB_WebUser`, and the two pre-project tables. Migration 025 moves company-scoped lookup options into `dbo.VCComboData` and retires `mkt.PRB_Lookup` and `mkt.PRB_CompanyLookup`. Current PRISM projects—including Discussion-stage projects—belong in `dbo.mProject`, with assignments in `mkt.PRB_ProjectEmployee`. Confirm the actual database state and current migration scripts before dropping any object.

Migration 024 retires the unused `mkt.PRB_MessageOut` and `mkt.PRB_MsgTemplate` tables only when both are empty and database dependency checks pass. The active API records conversations in `mkt.PRB_EnquiryInteraction`; it does not send outbound messages or use templates.

This document lists the existing `dbo` tables that the application references and the `mkt.PRB_*` tables defined by the migration history. It is not a complete catalog of every table in the Prism database: I did not query the live database catalog, and the legacy database may contain many other desktop-application tables that this web module does not use.

The `dbo` tables below are existing desktop-system tables. The `mkt.PRB_*` tables belong to the Pre-Booking web module. The migrations create new objects in `mkt`; they do not change the structure of existing `dbo` tables. The web app can still read some legacy data and perform specific legacy CRUD operations when a signed-in user initiates them in the app.

Every example below is **fictional** and is included only to show how a row might look. Column names are actual columns used by the migrations or app queries. To keep the examples readable, each one shows representative columns, not necessarily every column in that table. These are examples, not data read from the live database.

## At a glance

| Group | Count | What it represents |
|---|---:|---|
| Existing `dbo` tables referenced by this app | 8 | Legacy clients, contacts, projects, project statuses, users, ID allocation, and combo values |
| Initial `mkt.PRB_*` tables defined by migrations 001–004 | 23 | Web enquiries, conversations, quotes, project marketing data, access control, web accounts, and related support data |
| PRB tables retired by later migrations | 12 | Web client/contact masters, web users, pre-project tables, membership, action rights, outbound-message tables, and lookup tables |

## Existing desktop tables used by the web app

These are existing tables in the `dbo` schema. Their descriptions below are based on how the current application uses them; they are not a full description of every desktop-system feature that may depend on them.

### `dbo.mCustomer` — existing client/customer master

This is the legacy PRISM client list. It holds the main organization or customer record, such as its name, short name, tax identifiers, address, email, and phone details. The web app reads and manages client records here. Migration 016 moved eligible web-only clients into this table before retiring `mkt.PRB_WebClient`.

| `pkCustID` | `CustName` | `CustAlias` | `Active` |
|---:|---|---|---|
| 501 | Example Films Ltd | EXFILM | Y |

### `dbo.mContact` — existing contact-person details

This table stores contact-person details, such as the contact’s name, type, address, phone numbers, email addresses, notes, and active status. The app uses it together with `dbo.mCustomer_Contact` to show and manage client contacts. Migration 016 moved eligible web-only contacts into this table before retiring `mkt.PRB_WebContact`.

| `pkContID` | `ContType` | `ContPerson` | `ContMail1` | `Active` |
|---:|---|---|---|---|
| 801 | Client | Riya Example | riya@example.invalid | Y |

### `dbo.mCustomer_Contact` — link between a legacy client and its contacts

This table connects a client from `dbo.mCustomer` to a person from `dbo.mContact`. In plain terms, `mContact` describes the person, while this table says which client that person is associated with and which contact should be treated as the default. The app uses the link when displaying, adding, editing, deactivating, or changing a client’s contacts. Migration 016 moved eligible web-client links here before retiring `mkt.PRB_WebClientContact`.

| `cpkCustId` | `cpkSrno` | `fkContId` | `DefaultFlg` |
|---:|---:|---:|---|
| 501 | 1 | 801 | Y |

### `dbo.mProject` — existing project master

This is the desktop PRISM project record. The web app reads existing project information and can create or edit a legacy project through user-initiated actions. Marketing-specific details that should remain separate from the desktop project record are stored in `mkt.PRB_ProjectMkt`, `mkt.PRB_ProjectEstimate`, `mkt.PRB_ProjectRole`, and `mkt.PRB_ProjectSocial`.

| `pkProjId` | `fkCustId` | `ProjName` | `DealHrs` | `DealMin` | `fkProjStatusId` |
|---:|---:|---|---:|---:|---:|
| 1201 | 501 | Example launch film | 40 | 0 | 2 |

### `dbo.mProjectStatus` — existing desktop project-status list

This table provides the legacy project statuses used by the desktop system. The web app reads these values and uses `mkt.PRB_StatusMap` to relate marketing workflow statuses to desktop statuses where a mapping is needed. The web app does not directly edit this status table.

| `pkProjStatusId` | `ProjStatusCode` |
|---:|---|
| 2 | Active |

### `dbo.VCComboData` — legacy combo values and PRISM lookup options

This existing desktop table also stores PRISM's editable lookup options after migration 025. PRISM scopes each category to a company using a purpose value such as `PRB_1_ProjType`; `VCCode` stores a short code and `VCData` stores the display label. The migration uses the existing columns and primary key.

### `dbo.mUser` — existing desktop user list

This table is the PRISM account identity master. The app reads user identity, active status, and `AdminFlg`; web password hashes and lockout details remain in `mkt.PRB_WebLogin`. Migration 018 retired `mkt.PRB_WebUser`.

| `pkUserId` | `UserName` | `UserLoginId` | `AdminFlg` | `Active` |
|---:|---|---|---|---|
| 15 | Example Admin | example.admin | Y | Y |

### `dbo.IdSerial` — legacy ID-number allocator

This table keeps the next-number counters used to assign IDs to certain legacy records. When the web app creates a legacy customer, contact, or project at a user’s request, it advances the appropriate serial counter so the new ID does not collide with IDs used by the desktop system. It is an existing support table, not a place where marketing workflow records are stored.

| `pkSerialId` | `LastId` |
|---|---:|
| MCUSTOMER!PKCUSTID | 501 |

## New web-module tables in `mkt`

The `mkt` schema keeps web-module-owned data separate from the existing desktop tables. The `PRB_` prefix makes these tables identifiable as PRISM Pre-Booking objects.

### `mkt.PRB_SchemaVersion` — installed migration history

This table records which PRISM Pre-Booking database migrations have been installed and when they were applied. The API checks this information before using the web-module tables, and each migration uses it to check that its prerequisites are present. It is a setup and compatibility record rather than a place for customer or enquiry data.

| `VersionNo` | `Description` |
|---:|---|
| 4 | Independent web client and contact records |

### `mkt.PRB_IdCounter` — IDs for web-only records

This table keeps separate number counters for web-owned records such as independent web clients and contacts. When the app creates one of these records, it advances the appropriate counter inside the transaction. This prevents two users from receiving the same web record ID and avoids using the desktop ID allocator for web-only data.

| `CounterName` | `LastId` |
|---|---:|
| WebClient | 100 |

### `mkt.PRB_Enquiry` — marketing enquiry record

This is the main record for a sales or marketing enquiry. It stores the enquiry number, client and contact links, requirement, source, expected value and start date, workflow stage, owner, follow-up information, and optional project link. It also records who created and last changed the enquiry. Non-admin users are limited to enquiries they created; administrators can access all enquiries.

| `pkEnquiryId` | `EnqNo` | `fkCustId` | `Stage` | `ExpectedValue` | `fkOwnerUserId` |
|---:|---|---:|---|---:|---:|
| 2001 | ENQ/26-27/0001 | 501 | Contacted | 125000 | -101 |

### `mkt.PRB_EnquiryInteraction` — enquiry activity and conversation history

This table stores the timeline entries attached to an enquiry, including notes, calls, messages, meetings, system events, negotiation details, and related attachments. Each entry is linked to its enquiry and records which user made it and when. It supports an ordered history; corrections can be represented as new linked entries rather than silently removing the original history.

| `pkInteractionId` | `fkEnquiryId` | `cpkSrno` | `Kind` | `Channel` | `Subject` |
|---:|---:|---:|---|---|---|
| 3001 | 2001 | 1 | note | — | Introductory call summary |

### `mkt.PRB_QuoteMain` — quote header and version

This table stores the main details for each quote version: the enquiry it belongs to, quote number and version, dates, status and approval status, scope, terms, quote-level discount, subtotal, and tax-inclusive total. New quote numbers restart for each enquiry and include that enquiry's number. A quote can have multiple versions for the same enquiry and quote number. The detailed service or work lines for each version are stored in `mkt.PRB_QuoteDet`.

| `pkQuoteId` | `fkEnquiryId` | `QuoteNo` | `VersionNo` | `QuoteStatus` | `TotalAmt` |
|---:|---:|---|---:|---|---:|
| 4001 | 2001 | QT/26-27/0006/0001 | 1 | Draft | 147500 |

### `mkt.PRB_QuoteDet` — quote line items

This table holds individual quote services, including estimated hours and minutes, rate, amount, and any fixed rupee discount for that service. The quote flow no longer uses Job Limit; older installations may retain that unused database column. Each row belongs to a quote in `mkt.PRB_QuoteMain`. Together, the quote header and its detail rows describe the work and how the total was calculated.

| `fkQuoteId` | `cpkSrno` | `AccServiceType` | `EstHrs` | `EstMin` | `Rate` | `Amount` | `LineDiscountAmt` |
|---:|---:|---|---:|---:|---:|---:|---:|
| 4001 | 1 | Video production | 40 | 0 | 3125 | 125000 | 0 |

### `mkt.PRB_ProjectMkt` — marketing details attached to a legacy project

This table stores the Pre-Booking module’s marketing information for a project, linked by the legacy project ID. It includes the marketing status, full project name, person in charge, package flag, discounts, credits, and audit fields. The legacy project itself remains in `dbo.mProject`; this table adds the marketing-specific information without adding those fields to the old table.

| `fkProjId` | `fkEnquiryId` | `MktStatus` | `FullProjName` | `fkInChargeUserId` |
|---:|---:|---|---|---:|
| 1201 | 2001 | In Progress | Example launch film campaign | -101 |

### `mkt.PRB_StatusMap` — marketing-to-desktop status mapping

This table defines the marketing workflow statuses and, where applicable, maps them to a status ID from `dbo.mProjectStatus`. It also stores ordering and flags that describe whether a status allows job entry or challan activity. In plain language, it helps the web module and desktop project workflow agree on what a project’s status means.

| `ClientCode` | `MktStatus` | `fkProjStatusId` | `AllowJobEntry` | `AllowChallan` |
|---|---|---:|---|---|
| DEFAULT | In Progress | 2 | Y | N |

### `mkt.PRB_ProjectEstimate` — estimated project services and hours

This table stores estimated work rows for a project, including service type, estimated hours, a limit value, package status, and an alert percentage. A project can have several estimate rows, each with its own sequence number. It supports planning and tracking the expected effort without adding these estimate rows to the legacy project table.

| `fkProjId` | `cpkSrno` | `AccServiceType` | `EstHrs` | `LimitValue` | `AlertPct` |
|---:|---:|---|---:|---:|---:|
| 1201 | 1 | Video production | 40.00 | 125000 | 80.00 |

### `mkt.PRB_ProjectRole` — people and roles on a project

This table records the people associated with a project and the role each person has, such as a client-side or project role. A row can optionally link to a contact ID and also keeps a display name. This gives the web module a project team/participant list while keeping it separate from the core legacy project record.

| `fkProjId` | `cpkSrno` | `RoleCode` | `PersonName` | `fkContId` |
|---:|---:|---|---|---:|
| 1201 | 1 | Client contact | Riya Example | 801 |

### `mkt.PRB_ProjectSocial` — project-related links

This table stores social, portfolio, or other web links associated with a project. Each row identifies the type of link, its URL, and any notes. It lets a project keep multiple links without adding web-specific columns to `dbo.mProject`.

| `fkProjId` | `cpkSrno` | `LinkType` | `Url` |
|---:|---:|---|---|
| 1201 | 1 | Instagram | https://example.invalid/campaign |

### `mkt.PRB_MessageOut` — outbound-message queue/history (prepared, retired by migration 024)

This table was designed to hold messages intended to be sent from the system, including the enquiry, channel, destination, optional template, subject and body, delivery status, provider reference, and timestamps. The current API does not send messages or use this queue/history table. It previously deleted related rows during permanent enquiry deletion; the current API no longer references it. Migration 024 drops it only if it is empty and has no external database dependencies.

| `pkMsgId` | `fkEnquiryId` | `Channel` | `ToAddress` | `Status` |
|---:|---:|---|---|---|
| 5001 | 2001 | email | riya@example.invalid | Queued |

### `mkt.PRB_MsgTemplate` — reusable message templates (prepared, retired by migration 024)

This table was designed to store reusable message text by client, template code, and channel, with a subject, body, active flag, and audit fields. The current API does not read or write it, and no template-selection or sending UI is implemented. Migration 024 drops it only if it is empty and has no external database dependencies.

| `ClientCode` | `TemplateCode` | `Channel` | `Subject` | `Active` |
|---|---|---|---|---|
| DEFAULT | ENQUIRY_FOLLOWUP | email | Following up on your enquiry | Y |

### `mkt.PRB_Lookup` and `mkt.PRB_CompanyLookup` — retired lookup tables

Migration 025 copies company-mapped options into `dbo.VCComboData`, then drops both tables after checking database dependencies. The current API reads and adds editable lookup options through `dbo.VCComboData`; these PRB tables remain only in the historical migration chain.

### `mkt.PRB_Config` — web-module configuration values (prepared)

This table is designed to keep named configuration settings for a client or deployment, with each setting stored as a key and value and accompanied by audit fields. The current API code does not directly read or write this table. It is a reserved configuration store, not a table currently driving a visible app setting.

| `ClientCode` | `ConfigKey` | `ConfigValue` |
|---|---|---|
| DEFAULT | DefaultCurrency | INR |

### `mkt.PRB_WebLogin` — separate web passwords and login protection

This table stores the web application’s password hash and login-security state for an account, including failed attempts, lock status, lock expiry, last login, and audit timestamps. It does not store the legacy PRISM desktop password, and the app does not need to read that legacy password. Both preserved legacy web logins and independent web accounts use the separate web-login credentials held here.

| `fkLoginUserId` | `PwdHash` | `LockedFlg` | `FailedLoginCount` |
|---:|---|---|---:|
| -101 | `[sample hash omitted]` | N | 0 |

### `mkt.PRB_UserRights` — which sections a user may open

This table stores access settings for each user and app section, including whether access is allowed and the configured scope. It supports the section checkboxes in User Management. Section access controls whether a user may enter a section; record ownership is checked separately, so a marketing user still sees only records they created while an administrator can see all records.

| `fkRightsUserId` | `ClientCode` | `MenuCode` | `AllowFlg` | `ScopeFlg` |
|---:|---|---|---|---|
| -101 | DEFAULT | workspace | Y | own |

### `mkt.PRB_NumberSeries` — readable business numbers

This table maintains formatted numbering sequences for records such as enquiries and quotes, separated by series and financial year. It stores the last number used and the format string. The app advances the sequence when it creates a record so users see readable numbers such as enquiry numbers rather than relying only on database IDs.

| `ClientCode` | `SeriesCode` | `FaYear` | `LastNo` | `FormatStr` |
|---|---|---|---:|---|
| DEFAULT | ENQ | 2026-27 | 1 | ENQ/{FY}/{0000} |

### `mkt.PRB_AuditLog` — change history for important records

This table records important create, update, or delete actions with the user, date, affected table and record, and optional old/new value summaries. It provides an administrative history of changes. It is different from `mkt.PRB_EnquiryInteraction`: the audit log describes system data changes, while the interaction table is the business conversation/activity timeline.

| `LogId` | `LogDate` | `fkUserId` | `TableName` | `RecordId` | `Action` |
|---:|---|---:|---|---|---|
| 9001 | 2026-12-11 10:00:00 | -101 | mkt.PRB_Enquiry | 2001 | UPDATE |

### `mkt.PRB_WebUser` — independent web accounts and roles

This table stores accounts created for the web module, including login ID, display name, administrator flag, marketing-person flag, active status, and timestamps. It keeps independent web users out of the legacy desktop user table. The corresponding password hash and login-protection fields are stored separately in `mkt.PRB_WebLogin`, and section permissions are stored in `mkt.PRB_UserRights`.

| `WebUserId` | `LoginId` | `DisplayName` | `AdminFlg` | `MarketingFlg` | `ActiveFlg` |
|---:|---|---|---|---|---|
| -101 | manager | Example Marketing User | N | Y | Y |

### `mkt.PRB_WebClient` — independent web-only client records

This table stores client records created for independent web accounts rather than reusing or changing the legacy client table. It holds the client’s name and short name, tax details, address, email, contact person, phone numbers, notes, active status, and the web user who created it. The app uses the owner field to show each marketing user their own records while allowing administrators to view all.

| `WebClientId` | `CustName` | `CustAlias` | `Active` | `fkUserIDO` |
|---:|---|---|---|---:|
| -201 | Example Studio Ltd | EXSTUDIO | Y | -101 |

### `mkt.PRB_WebContact` — independent web-only contact details

This table stores contact-person details belonging to the independent web-client area, including contact type, name, address, phone numbers, emails, notes, active status, and creator. It is separate from the legacy `dbo.mContact` table. The association between a web contact and a web client is kept in `mkt.PRB_WebClientContact`.

| `WebContactId` | `ContType` | `ContPerson` | `ContMail1` | `Active` | `fkUserIDO` |
|---:|---|---|---|---|---:|
| -301 | Client | Riya Example | riya@example.invalid | Y | -101 |

### `mkt.PRB_WebClientContact` — links between web clients and web contacts

This table connects a client from `mkt.PRB_WebClient` to a contact from `mkt.PRB_WebContact`. It stores the sequence for displaying the contact, whether it is the default contact, and audit/owner fields. Keeping this relationship separate allows a client to have multiple contacts and a contact to be linked according to the web module’s own data rules.

| `fkWebClientId` | `cpkSrno` | `fkWebContactId` | `DefaultFlg` |
|---:|---:|---:|---|
| -201 | 1 | -301 | Y |

## How the two areas work together

- **Legacy client workflow:** `dbo.mCustomer`, `dbo.mContact`, and `dbo.mCustomer_Contact` hold clients and contacts already known to desktop PRISM. A user-initiated web action can create or edit the specific legacy records supported by the app.
- **Independent web-client workflow:** `mkt.PRB_WebClient`, `mkt.PRB_WebContact`, and `mkt.PRB_WebClientContact` hold separate web-only client/contact data. They do not write those records into the legacy client/contact tables.
- **Enquiry and conversation workflow:** `mkt.PRB_Enquiry` is the enquiry itself; `mkt.PRB_EnquiryInteraction` is its activity history; quote records live in `mkt.PRB_QuoteMain` and `mkt.PRB_QuoteDet`.
- **Project workflow:** `dbo.mProject` remains the legacy project record, while `mkt.PRB_ProjectMkt` and its estimate, role, social-link, and status-map tables add web-module information.
- **Access and ownership:** `mkt.PRB_WebUser` identifies web accounts, `mkt.PRB_WebLogin` handles separate web credentials, and `mkt.PRB_UserRights` controls section access. The app separately enforces record ownership for non-admin users.

## Sources and limitations

This inventory was checked against migrations `001_prb_schema.sql` through `004_prb_web_clients.sql` and the SQL table references in the API source. No SQL was run against the database to create, update, delete, or inspect records. Because no live catalog export was used, this document intentionally does not claim to list unrelated legacy tables that the web app does not reference.
