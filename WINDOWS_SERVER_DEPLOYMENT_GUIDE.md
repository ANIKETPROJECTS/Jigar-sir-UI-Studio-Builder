# PRISM Windows Server deployment and operations guide — initial audit

> **Status update:** This file records the initial code review before implementation. It is retained as background and is not the current operator runbook. The implementation and step-by-step instructions are in [`PRISM_WINDOWS_SERVER_SETUP.md`](PRISM_WINDOWS_SERVER_SETUP.md). Where this audit says direct SQL, external configuration or Windows build support is missing, those statements describe the earlier reviewed snapshot and are now superseded. Windows Server execution and customer-database migrations remain unverified.

**Status: deployment design and readiness assessment — not a customer-ready installer.**  
**Source reviewed:** repository snapshot, 15 December 2026. No production system, Windows Server, SQL Server, installer, or migration was changed or tested to prepare this guide.

> **Stop before installing for production.** This release cannot meet the requested relay-free, independently installed Windows architecture as it stands. Its SQL connector starts an SSH relay and has no direct SQL Server mode. Windows dependency installation is also blocked by Linux-only package overrides. An empty database cannot be initialized from this repository alone. The external two-file configuration and Windows service packaging described below are **proposed contracts**, not working features. Do not present the prospective commands as an already tested installation procedure.

This guide identifies what is implemented, the changes required, safe administrator preparation that can be performed now, and the acceptance procedure for a future Windows release. The software owner must supply a validated, versioned release and installation/runbook before customers can complete a production installation without developer assistance.

## 1. Target architecture and boundaries

Each customer runs an independent installation with a separate Windows host or isolated environment, its own SQL Server database, service identity, secrets, backups and storage. An approved release is obtained from the central repository; the repository is not a runtime dependency.

```text
Customer browser -- HTTPS 443 --> IIS / reverse proxy
                                      |-- static frontend
                                      +-- /api --> Node API, loopback-only
                                                       |
                                                       +--> private SQL Server TCP
                                                       +--> D:\PRISM\Storage
```

SQL Server can be on the same machine or another server **on the customer's private network**. No SQL Server port should be open to the public Internet. A public web domain, certificate authority, GitHub and installer downloads may require Internet or an approved offline distribution process; they are not needed for the SQL connection itself. The current app loads Google Fonts from the Internet; bundle or self-host fonts for offline operation.

Suggested directories, all outside the checked-out release except `Application`:

```text
D:\PRISM\
  Application\releases\<approved-version>\   # immutable release/source
  ServerConfig\database.env                  # external; proposed loader
  ServerConfig\application.env               # external; proposed loader
  Storage\CommunicationFiles\               # actual configurable attachment root
  Storage\Documents\ Reports\ Exports\      # reserved, not implemented
  Backups\                                  # restricted; ideally also off-host
  Logs\
```

Only `PRISM_DOCUMENT_ROOT` is currently implemented for filesystem storage. The `Documents`, `Reports` and `Exports` directories above are reservations; setting environment variables for them will not cause the current application to use them. The application currently does **not** automatically read the two files shown above.

## 2. What the repository actually implements

| Area | Evidence and current behavior |
|---|---|
| Frontend | React 19, TypeScript, Vite 7, Tailwind, Wouter and TanStack Query. Source `artifacts/prism-pre-booking/src`. Vite builds to `artifacts/prism-pre-booking/dist/public`. |
| API | Node.js, Express 5 and TypeScript. `artifacts/api-server/src/app.ts` mounts its routes under `/api`; `build.mjs` builds `dist/index.mjs`. The API does not currently serve the frontend. |
| SQL Server | `mssql` connection pool in `artifacts/api-server/src/lib/prism-sql.ts`; queries and mutations in `prism-repository.ts`, `prism-mutations.ts` and related modules. It launches `ssh`, forwards local port 11433 to relay port 14330, and connects to `127.0.0.1:11433`. There is no direct-SQL switch. SQL encryption is enabled but `trustServerCertificate: true` bypasses certificate validation. |
| Legacy database | Reads and controlled application writes use existing `dbo` objects including `mCustomer`, `mContact`, `mCustomer_Contact`, `mProject`, `mUser` and `mCompany`, as well as `mkt` objects. The repository does not provide a complete desktop `dbo` schema or baseline database. See `PRISM_DATABASE_TABLE_INVENTORY.md` and source queries; treat that inventory as supplementary, not a substitute for validating the customer's database. |
| Web schema | Administrator-reviewed scripts in `artifacts/api-server/migrations/` add web-owned objects. They are not automatically executed at startup. Several use literal `USE [Prism]`; `002` specifically expects the `Aniket` database user. |
| Attachment files | `PRISM_DOCUMENT_ROOT` controls server-side communication attachments in `Customer-<id>/Project-<id>/Communication Documents/`. New uploads require a linked project and are limited to 10 files, 8 MiB each and 20 MiB total; Express has a 28 MB JSON body limit. Metadata is stored in SQL. Older records can contain inline `DataUrl` data in SQL. |
| Generated output | The quote PDF is generated by browser-side jsPDF and downloaded to the user's machine (`src/lib/quote-pdf.ts`), not saved under a server Reports or Exports folder. Browser local storage stores the theme preference. No general-purpose server report/export storage was found. |
| Authentication | Independent web login uses scrypt hashes; signed HMAC session cookie expires after eight hours, is HttpOnly and SameSite=Lax, and becomes Secure when `NODE_ENV=production`. Bootstrap requires `PRISM_WEB_BOOTSTRAP_TOKEN` and an eligible initial state. API authorization checks are part of the backend. |
| Background work | No scheduler or persistent job worker was found in application source. Startup launches the SSH subprocess; UI timers are not scheduled server jobs. Backups, log retention and certificate renewal need independent operational scheduling. |
| Logging | API uses Pino; production logs go to process output. A service wrapper must capture and rotate them. |
| Packages | pnpm workspace, `pnpm-lock.yaml` format 9, `package.json`; Node 24 is used in the current workspace. Package versions and Windows runtime support need release qualification. |

### API surface

All routes below are prefixed `/api`. Verify access controls and method details in the source and OpenAPI contract (`lib/api-spec/openapi.yaml`) before integration.

| Method | Route | Purpose |
|---|---|---|
| GET | `/healthz` | Process liveness only; does **not** verify SQL connectivity or migration readiness. |
| GET | `/auth/session` | Current session and login/bootstrap state. |
| POST | `/auth/bootstrap`, `/auth/login`, `/auth/logout` | Initial admin bootstrap, sign-in, sign-out. |
| GET | `/prism/bootstrap` | Authenticated application data snapshot. |
| GET | `/prism/attachments` | Authorized attachment retrieval via interaction/storage identifiers. |
| POST | `/prism/commands` | Authorized mutations, including interactions and attachments. |
| GET, POST | `/prism/users` | Authorized user list and management. |
| POST | `/prism/employees/archive` | Employee archive/restore operations as implemented. |
| GET | `/prism/activity` | Management activity history. |

## 3. Required Application Changes Before Windows Server Deployment

The following work is **not implemented by this document**. It must be released, reviewed and tested on a clean Windows Server, with a representative restored database, before the customer installation steps can be finalized.

### Must modify

1. **Direct SQL:** replace/refactor `startPrismSql` in `artifacts/api-server/src/lib/prism-sql.ts` to support a validated direct `server`, `port`, `database`, `user`, `password`, encryption and certificate-trust configuration; remove the SSH/VPS process from the Windows production mode. Do not silently default to a customer's current login or `trustServerCertificate=true`. Verify certificate hostname/CA handling and retry/shutdown behavior.
2. **External config:** modify `src/index.ts` or provide a reviewed, secure service launcher to read both `D:\PRISM\ServerConfig\database.env` and `application.env` from a configurable absolute directory, with explicit precedence, required-key validation and redacted errors. The current code looks for `.env` in the working directory and `../../.env`, stopping after the first file, and otherwise reads process environment; it does not read the proposed files. Environment variables used by the current process can override values loaded from `.env`.
3. **Windows build:** revise root `package.json` preinstall (`sh -c ...`) and `pnpm-workspace.yaml` overrides that explicitly exclude Windows binaries for esbuild, Rollup, Tailwind Oxide and lightningcss. Pin a tested Node and pnpm version and produce a Windows-compatible lockfile. Qualify native tooling and Windows builds in CI; do not disable package supply-chain age checks merely to make installation pass.
4. **Frontend/API serving:** package the static build behind a tested IIS site and reverse proxy for `/api`, including SPA fallback, same-origin cookies, request size/timeouts and no access to config/storage files. Express only serves `/api`; Vite preview is not a production server. Remove unnecessary Replit-specific build tooling, and self-host Poppins if an offline frontend is required.
5. **Database release:** provide a supported legacy PRISM `dbo` baseline or a validated restore path and a reviewed, versioned migration and permission manifest. Remove customer-specific hard-coded principals and review all grants. Preserve legacy desktop compatibility and do not alter its schema without an approved plan.
6. **Production readiness:** bind the API to loopback/configurable private interface (the current `app.listen(port)` does not specify a host); fail fast for missing config; add a readiness check for SQL and schema, separate from liveness. Qualify handling of SQL restarts, Windows shutdown, service recovery and log rotation.
7. **Security:** review login throttling/account lockout, CSRF and origin controls for cookie-authenticated state-changing endpoints, session revocation, upload content validation and antivirus scanning. None is established as complete by this review. Validate authorization for every endpoint; restrict logs and avoid sensitive values. HTTPS alone does not make public exposure safe.

### Must develop and validate

- A signed/versioned release package, non-administrator Windows service installer or supported wrapper, service account guidance, log rotation, upgrade/rollback scripts and checksums.
- Safe database and file-backup automation, restore drills, migration version matrix and support policy. No application scheduler is provided.
- A complete, tested customer configuration reference and external configuration loader. `FILE_STORAGE_PATH`, `SQL_HOST`, `SQL_PORT` and similar proposed names below are **not recognized by the current connector**.
- If the business requires every generated PDF, report or export on the server, build explicit server-side persistence and retention. Today's downloaded quote PDFs remain on the browser's computer.
- A complete fresh-database deployment path. The web migrations alone do not create the desktop database. Draft pre-project scripts and customer-specific one-off scripts must not be treated as generic migrations.

### Already present

SQL Server driver, web schema scripts, authorization, password hashing, configurable communication attachment root, web frontend and API build scripts exist. Their presence is **not proof** of Windows deployment readiness or a substitute for testing.

## 4. Current and proposed configuration

### Variables actually read today

| Variable | Current purpose |
|---|---|
| `PORT` | Required API listen port; Vite also requires it for dev/build configuration. |
| `BASE_PATH` | Required by Vite configuration, including builds; `/` is the expected root deployment value. |
| `NODE_ENV` | `production` enables Secure cookies and production logging behavior. |
| `SESSION_SECRET` | HMAC key, at least 32 bytes; use a unique random value for each installation. |
| `PRISM_WEB_BOOTSTRAP_TOKEN` | Required when bootstrapping the first web administrator; protect and rotate/remove according to the verified bootstrap procedure. |
| `PRISM_SQL_PASSWORD`, `PRISM_SQL_USER`, `PRISM_SQL_DATABASE` | Current SQL password and optional login/database. The current defaults of user `Aniket` and database `Prism` are installation-specific and must not be relied upon. |
| `PRISM_RELAY_PRIVATE_KEY_B64`, `PRISM_RELAY_HOST`, `PRISM_RELAY_HOST_KEY` | Required by the **current SSH connector**. They should disappear from the future direct-mode deployment. Never copy current relay credentials into a customer release. |
| `PRISM_DOCUMENT_ROOT` | Actual server communication attachment directory. |
| `LOG_LEVEL` | Pino log level, default `info`. |

The SQL server name, SQL port, certificate trust and tunnel ports are currently hard-coded in source, not configurable. A missing document root produces an error **when an upload/read is attempted**, not necessarily at startup. Missing/invalid SQL relay configuration can leave the HTTP server listening with SQL unavailable.

### Example of proposed external files — not operational today

Do not commit these files. The future loader must define and document its escaping, precedence, validation and handling of spaces in paths and passwords. Examples below are placeholders, not credentials:

```dotenv
# D:\PRISM\ServerConfig\database.env
# PROPOSED KEYS; direct SQL support must be implemented first
PRISM_SQL_HOST=localhost
PRISM_SQL_PORT=1433
PRISM_SQL_DATABASE=Prism
PRISM_SQL_USER=prism_app
PRISM_SQL_PASSWORD=REPLACE_WITH_SECURE_VALUE
PRISM_SQL_ENCRYPT=true
PRISM_SQL_TRUST_SERVER_CERTIFICATE=false
```

```dotenv
# D:\PRISM\ServerConfig\application.env
NODE_ENV=production
PORT=3001
SESSION_SECRET=REPLACE_WITH_UNIQUE_RANDOM_SECRET_AT_LEAST_32_BYTES
PRISM_WEB_BOOTSTRAP_TOKEN=REPLACE_WITH_UNIQUE_RANDOM_BOOTSTRAP_TOKEN
PRISM_DOCUMENT_ROOT=D:/PRISM/Storage/CommunicationFiles
LOG_LEVEL=info
```

Never put these values in frontend `VITE_*` variables, source files, GitHub, PowerShell history, screenshots or service command-line arguments. Supply real secrets using an approved secure procedure. Config filenames and proposed SQL keys above are a specification to implement, not a documented working CLI.

## 5. Windows Server preparation

**Sizing is provisional**, not a benchmark: start a small deployment with Windows Server 2022 or 2025 x64, 4 vCPU, 16 GB RAM when SQL Server shares the host, and 100 GB free storage plus independently sized database, attachments, transaction logs and backups. A dedicated API host can be sized smaller only after load testing; plan 8 vCPU/32 GB or more for larger shared-host workloads. SQL edition/licensing and OS support depend on the customer's chosen SQL Server version. Validate with realistic concurrent users, database size and backup retention.

1. Install a supported Windows Server version and current security updates using the customer's patch process. Restart as required; use an administrator only for installation and operating-system changes.
2. Verify the computer and free space (expected: correct hostname, Windows version and sufficient free space):

   ```powershell
   Get-ComputerInfo | Select-Object CsName, WindowsProductName, WindowsVersion
   Get-Volume | Select-Object DriveLetter, SizeRemaining, Size
   ```

3. Create the external folders on the chosen volume. The following creates directories, not configuration files or secrets:

   ```powershell
   $root = 'D:\PRISM'
   'Application\releases','ServerConfig','Storage\CommunicationFiles',
   'Storage\Documents','Storage\Reports','Storage\Exports','Backups','Logs' |
     ForEach-Object { New-Item -ItemType Directory -Force -Path (Join-Path $root $_) | Out-Null }
   Get-ChildItem $root
   ```

   If `D:` does not exist, choose an approved volume and adjust **all** paths. Do not create a public IIS virtual directory pointing to Storage or ServerConfig.

4. Provision a dedicated, least-privilege service identity (prefer a domain/gMSA or an approved dedicated local account managed by the administrator). Use NTFS ACLs to give the service read access to configuration, read/execute on its release and modify access only to communication storage and logs. Restrict secret files and backups to administrators and the appropriate service/backup identities. Disable inherited access only after confirming recovery and organizational policy; verify using `icacls D:\PRISM\ServerConfig` and `icacls D:\PRISM\Storage`. Configure through the Windows Security UI or a site-specific, tested ACL script: account names and inheritance rules differ by customer, so a universal `icacls` command would be unsafe.
5. Test create/read/delete in a **dedicated disposable test file** using the actual service identity, not an elevated administrator. Check the output and ACLs. Do not test by deleting existing customer documents.

## 6. Prerequisites and obtaining a release

Use approved vendor installers and verify publisher signatures and checksums. The app repository does not specify tested customer Windows installer versions, GitHub URL, released tag, IIS modules or pinned pnpm version; the publisher must provide these in the release notes. Node 24 is the observed development runtime, not a completed Windows support claim.

Install, using the vendor's current supported Windows instructions and your organization's software distribution:

- Node.js 24 x64, a **release-qualified** pnpm version compatible with lockfile v9, and Git for Windows. Node/npm are installed together. Corepack availability varies with the Node distribution; do not assume it is installed. The project uses pnpm, not npm install.
- SQL Server (Database Engine) and SSMS separately; install SQL Server command-line tools (`sqlcmd`) separately if using SQL commands below.
- IIS with URL Rewrite and Application Request Routing (ARR) **if** the approved package uses IIS for TLS, static files and reverse proxy. ARR proxy must be enabled; URL Rewrite alone is not a proxy. If using another approved reverse proxy, substitute its tested runbook.
- A qualified Windows service wrapper (NSSM or WinSW) only if it is included in or specified by the approved release.

For the Windows feature itself, from an elevated Windows PowerShell session:

```powershell
Install-WindowsFeature Web-Server, Web-Static-Content, Web-Default-Doc -IncludeManagementTools
Get-WindowsFeature Web-Server, Web-Static-Content, Web-Default-Doc
```

Expected: the selected features report `Installed`. URL Rewrite and ARR are separate downloads; this command does **not** install them. Installation may require a restart or a Windows feature source. Use Microsoft-approved installers after confirming compatibility.

Verify installed tools:

```powershell
node --version
pnpm --version
git --version
sqlcmd -?
```

Expected: each reports a version/help. `CommandNotFoundException` means it is not installed or not on the service account's PATH. Record exact installer names, versions, checksums and commands in release-specific documentation; commands that download an unpinned current installer are intentionally not asserted to be reproducible here.

For an approved private repository, grant each customer least-privilege read access, or distribute a signed release archive instead. Use Git Credential Manager or an organization-approved deploy key; do not place tokens in URLs or scripts. Example with values supplied by the software publisher:

```powershell
$repo = '<APPROVED-GIT-URL>'
$version = '<APPROVED-RELEASE-TAG>'
$release = Join-Path 'D:\PRISM\Application\releases' $version
git clone --branch $version --single-branch $repo $release
git -C $release rev-parse HEAD
git -C $release status --short
```

Expected: the commit matches the publisher's release manifest and the tree is clean. Verify a signed tag/checksum through your normal trusted channel. Do not insert credentials into `$repo`. Do not proceed with installation if the release has not resolved the blockers in section 3.

### Repository build commands for the future qualified release

These are the **actual script names**, not a claim that this snapshot builds on Windows:

```powershell
Set-Location $release
pnpm install --frozen-lockfile
pnpm run typecheck:libs
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/prism-pre-booking run typecheck
pnpm --filter @workspace/api-server run build
$env:PORT = '3001'
$env:BASE_PATH = '/'
pnpm --filter @workspace/prism-pre-booking run build
```

Expected: each command exits 0, API output exists under `artifacts\api-server\dist` and frontend output under `artifacts\prism-pre-booking\dist\public`. Check `$LASTEXITCODE` after each native command and stop on failure. Current repository preinstall calls `sh` and native Windows binaries are excluded; this is a known blocker, not something to work around by disabling checks. The root `pnpm run build` builds other workspace artifacts too and is not the recommended customer build.

The backend bundle externalizes `mssql`/`tedious`; do not copy only `index.mjs` without the matching runtime dependencies and Pino worker files. A future release must supply a verified self-contained package or tested dependency layout. `pnpm --filter @workspace/api-server run start` starts `node --enable-source-maps ./dist/index.mjs` from its package directory, but it is **not** a working direct-SQL production command until section 3 is complete.

## 7. SQL Server configuration

### Install and secure SQL Server

Install an edition supported by the customer and vendor, enable the Database Engine, choose a service account and select SQL Server and Windows Authentication mode if SQL logins are required. Install SSMS separately. In SQL Server Configuration Manager enable TCP/IP for the correct instance, set a fixed private port (commonly 1433, or a customer-selected port), and restart that SQL Server service. Confirm instance and listener in Configuration Manager and the SQL error log; SQL Server Browser is not needed when clients specify the correct fixed TCP port. Exact service names, firewall profiles and port choices vary by instance.

From the application host, after enabling the listener, verify:

```powershell
Test-NetConnection -ComputerName '<PRIVATE-SQL-HOST>' -Port 1433
Get-Service 'MSSQL*' | Select-Object Name, Status, StartType
```

Expected: `TcpTestSucceeded : True` from the authorized host. It does not prove credentials, TLS, database access or application connectivity. If SQL is on the same host, prefer loopback/private access. If remote, restrict inbound SQL firewall rules to the application server's private address. Never add a public inbound SQL rule.

### Existing customer database

Obtain the existing desktop PRISM database or a verified restore from the customer. Before changes, confirm the database name, compatibility, schema, user/company data, desktop version, owners and a **tested restore**. The current project expects `Prism` and existing `dbo` tables; names and dependencies are encoded in source and scripts. A DBA must review the inventory, permission scripts and actual SQL source against the customer's schema and data. This repository is not proof that any arbitrary database named Prism is compatible.

### New customer database

The included web migrations do **not** provide the legacy `dbo` desktop schema, sample master data or a full supported initialization. Do not create an empty database and claim it is ready. Obtain the vendor's approved base database/installer or a sanitized, licensed baseline backup and its initialization instructions. Confirm a company exists and all business requirements are met. Only then can a DBA assess web migrations.

### Dedicated application login and permissions

Create a separate SQL login and database user using SSMS as a DBA, with a generated strong password delivered through a secure channel. Avoid placing SQL passwords in shell command history or `sqlcmd -P`. Do not grant `sysadmin`, `db_owner`, schema-altering privileges or desktop password access to the app. Review `002_prb_permissions.sql` and later migrations for object-level access; the script hard-codes user `Aniket`. A DBA/developer must create and validate a **customer-neutral** reviewed permission script before production. Simply changing the login name or granting broad schema permissions is not a validated procedure. SQL must trust the server certificate under the future direct connection.

Useful read-only checks in SSMS, in the intended database:

```sql
SELECT DB_NAME() AS DatabaseName;
SELECT name, compatibility_level FROM sys.databases WHERE name = DB_NAME();
SELECT SCHEMA_NAME(schema_id) AS SchemaName, name
FROM sys.tables
WHERE (SCHEMA_NAME(schema_id) = N'dbo' AND name IN (N'mCustomer', N'mContact', N'mProject', N'mUser', N'mCompany'))
   OR (SCHEMA_NAME(schema_id) = N'mkt' AND name = N'PRB_SchemaVersion')
ORDER BY SchemaName, name;
```

These are preliminary checks, not a complete compatibility test. If the last query does not show `mkt.PRB_SchemaVersion`, the web schema may not be installed. If it exists, a DBA may inspect `SELECT * FROM mkt.PRB_SchemaVersion ORDER BY VersionNo;`. Run these as a suitably authorized DBA, not by granting metadata access broadly to the application.

### Migration restrictions

Back up and test a restore before any script. Read every script and release-specific prerequisites; schedule downtime and obtain DBA approval. Scripts begin with `USE [Prism]`; review/change a **copy** only as part of an approved deployment, and never blindly run against a different named database.

| Scripts | Review guidance |
|---|---|
| `001`–`007` | Web schema, permissions, web users/clients, archive, employees and project employee assignments. Each has prerequisites; `002` is tied to `Aniket`. |
| `008_prb_preproject_schema.sql` | Explicit **draft**, raises an error and returns. Do not run. |
| `008b_prb_move_discussion_projects_DRAFT.sql` | Explicit **draft**, do not run. |
| `008_admin_prism_project18.sql` | Customer-specific, destructive one-off that can remove a legacy `dbo.mProject` row. **Never run as a generic install/update.** |
| `009`–`011` | Per-line discounts, carry-forward credits and GST snapshots; check each actual prerequisite and existing schema. |
| `012`–`014` | Company isolation, employee company membership and internal quote remarks. `012` requires exactly one company and can assign existing records; `013` requires version 12. Back up, review and validate data before any execution. |

There is no safe generic `run all *.sql` command or confirmed complete migration path for all customer databases in this snapshot. The owner must publish a tested migration matrix, ordering and rollback plan. No migrations were run while preparing this guide.

## 8. Storage, backup and restore

The current attachment root is `PRISM_DOCUMENT_ROOT`. The service identity must be able to create directories and files there. Access is via the authenticated API, not a public web directory. Preserve the SQL metadata and the **whole root together**, including the customer/project hierarchy. Old inline SQL `DataUrl` attachments are covered by database backups, not filesystem-only backups.

After a future deployment is operational, verify using a non-sensitive test file created by an authorized user: link an enquiry to a project, upload a small attachment, retrieve it through PRISM, and verify that its stored path lies under the configured root. Do not disclose file URLs or sensitive content publicly. Ensure service ACLs prevent other local accounts from browsing the root.

Plan backups with a maintenance window or a coordinated snapshot so SQL attachment metadata and filesystem contents represent the same point in time. Encrypt backups, store copies off-host/offline with independent credentials, restrict access and test restores regularly. Protect transaction logs according to recovery model and agreed recovery point.

DBA example, after replacing the target with an existing, ACL-protected SQL Server **host-local** directory, run in SSMS against the intended server:

```sql
BACKUP DATABASE [Prism]
TO DISK = N'D:\PRISM\Backups\Prism-full.bak'
WITH COPY_ONLY, CHECKSUM, STATS = 10;
RESTORE VERIFYONLY
FROM DISK = N'D:\PRISM\Backups\Prism-full.bak'
WITH CHECKSUM;
```

Use a unique backup filename or a properly managed backup set; do not overwrite an existing backup. SQL Server's service account, not the API account, needs write permissions on the SQL host. `VERIFYONLY` is not a restore test. Follow SQL Server licensing/edition and encryption policies and perform an isolated restore plus application-level validation. A separate SQL Server host cannot generally write to the application server's `D:` drive.

For a file backup, a backup operator may copy the storage root to a **new, empty, restricted** backup folder after stopping writes or taking a coordinated snapshot:

```powershell
$source = 'D:\PRISM\Storage\CommunicationFiles'
$destination = 'D:\PRISM\Backups\Attachments-<unique-backup-id>'
robocopy $source $destination /E /COPY:DAT /DCOPY:DAT /R:2 /W:2 /XJ
if ($LASTEXITCODE -ge 8) { throw \"Attachment backup failed: robocopy exit $LASTEXITCODE\" }
```

Robocopy exit codes below 8 are not necessarily failures. This example copies content and basic attributes, **not** security ACLs; back up and restore ACLs separately using your tested backup product. Restore to an isolated test location first; validate metadata and files, then follow a documented outage and recovery plan. Do not use `/MIR` or overwrite live storage without an approved restoration plan.

## 9. Service, domain and HTTPS — target procedure after release qualification

### Service recommendation

Use a dedicated Windows service with a qualified wrapper such as **WinSW or NSSM**, running the packaged Node API as the low-privilege service identity. Unlike an interactive terminal it can start at boot and restart after failure. PM2's Windows service behavior depends on additional tooling and is not selected without explicit testing. IIS serves the frontend and proxies the API; IIS does not automatically keep a separate Node process alive.

The current repository does not supply an approved wrapper, a secure two-file loader, service installation XML/script, rotation policy, or tested Windows shutdown/recovery behavior. Therefore exact `nssm install`/WinSW commands would be speculative. The release owner must provide a signed installer that sets the executable and working directory, starts automatically, configures recovery and starts under the service identity without placing database credentials in command arguments or broadly readable registry entries. Confirm after installation:

```powershell
Get-Service -Name '<RELEASE-SERVICE-NAME>'
Get-CimInstance Win32_Service -Filter \"Name='<RELEASE-SERVICE-NAME>'\" |
  Select-Object Name, State, StartMode, StartName, PathName
```

Expected: running, automatic, correct service account and no secrets in `PathName`. Check the wrapper logs and Windows Event Viewer, then test a planned restart. `/api/healthz` only proves the process is responding; a release must add SQL/schema readiness and an end-to-end authenticated check.

### Domain and network

For `prism.customer-domain.com`, create an A record pointing to the approved public reverse-proxy IP, or use private DNS and VPN for private-only access. Configure the firewall/router NAT only as required by the deployment; dynamic IPs and NAT loopback need local planning. A DNS A record and certificate must match the actual host. Use a trusted certificate with private key, install it in the Windows Local Computer certificate store, and configure a matching IIS HTTPS binding with the certificate. The customer's PKI or approved ACME client handles issuance and renewal.

After the Windows release supplies a validated IIS config, configure an HTTPS site with frontend document root restricted to the release's static output, rewrite non-file SPA routes to `index.html`, proxy `/api/*` to the private Node port **without removing `/api`**, and redirect HTTP to HTTPS. Apply appropriate upload limits and timeouts for the documented 28 MB JSON limit; ensure headers, same-origin cookies and error handling work. Never point the site at the repository root, configuration or Storage.

If public access is deliberately approved, expose 443 to authorized users and 80 only if needed for redirect/certificate validation; restrict administration (RDP/IIS/SMSS) to a VPN or administrative network. Keep the API port and SQL port private; preferably bind the API to `127.0.0.1` once implemented. Firewall rules should be scoped to source networks, interface and profile. Do not enable public access until security review, TLS, backups and recovery are verified.

Diagnostics:

```powershell
Resolve-DnsName prism.customer-domain.com
Test-NetConnection prism.customer-domain.com -Port 443
Get-WebBinding | Select-Object protocol, bindingInformation
Get-ChildItem Cert:\LocalMachine\My | Select-Object Subject, NotAfter, Thumbprint
```

`Get-WebBinding` requires the WebAdministration module/IIS. Check certificate expiry, hostname and chain from a client browser; a successful TCP probe alone does not validate HTTPS.

## 10. Safe updates and rollback

The following is an operations **sequence**, not an executable upgrade script for this unqualified snapshot:

1. Read the signed release notes, compatibility and migration matrix. Choose a maintenance window and notify users; preserve the previous release.
2. Verify a restorable database backup and a coordinated storage backup; record schema version, release tag, service configuration and certificate/ACL settings. Secure the backups off-host.
3. Download the approved tag into a **new** versioned release directory, verify its signature/checksum and perform the release's tested install/build procedure. Do not overwrite `ServerConfig`, `Storage`, `Logs` or `Backups`.
4. Have the DBA review each applicable migration and its data impact. Apply only explicitly approved scripts after backup and stop on the first error. Never run draft `008`/`008b`, the one-off project 18 script or an entire directory indiscriminately.
5. Stop the service and switch the tested service/site release paths using the vendor-supplied deployment procedure. Start the service; check service state, logs, HTTPS, readiness, sign-in, representative read operations and an approved non-sensitive attachment test. Check permissions using non-destructive test accounts.
6. If the new release fails, stop it and return the service/site paths to the retained previous release using the approved rollback procedure. Code rollback alone is not necessarily safe after a schema migration. If the release is not backward compatible, use the DBA's tested coordinated database **and storage** restoration plan. This may discard work since the backup; obtain explicit business approval before restoring. Never run `git reset --hard` against live customer files.

Release engineering should use unique immutable version tags, an exact commit and checksums, and publish Node/pnpm compatibility, schema requirements, migration dependencies, downgrade compatibility and release verification steps. The current package versions are `0.0.0` and are not a usable customer release scheme.

## 11. Security and operational checklist

- A different customer receives an independently provisioned database, keys, service identity, files and backups. No shared relay credentials or shared production secrets.
- TLS terminates at an approved reverse proxy; `NODE_ENV=production` enables Secure session cookies. Do not test production cookies over plain HTTP.
- `SESSION_SECRET` must be at least 32 bytes and unique; rotation invalidates existing signed sessions. Bootstrap token is sensitive. Follow the actual bootstrap guard; do not assume it can be rerun when accounts exist.
- The current cookie is signed, not encrypted. Do not put secrets in session payloads. Review session invalidation, authorization refresh, brute-force defenses and CSRF before exposure.
- Review SQL rights for exactly the supported functions, including API-guarded archive purge. Legacy records and existing passwords must not be exposed; no broad database administrator role for the application.
- Protect attachments from malware and direct public access. Review file type validation and storage ACLs. Avoid logging uploaded content or credentials.
- Set up alerting, service recovery, bounded log retention, disk-capacity monitoring, patching, certificate renewal, encrypted backups and routine restore tests.
- Limit external font and other browser dependencies if the customer needs disconnected operation. Review all third-party package licenses and supply-chain provenance.

## 12. Troubleshooting

| Symptom | Checks and likely action |
|---|---|
| SQL connection refused | `Test-NetConnection <private-host> -Port <port>`; check SQL service, TCP/IP fixed port, listener, private firewall and network. In this snapshot the application connects via a mandatory relay, not directly to this host. |
| Authentication failed | Confirm mixed mode, dedicated SQL login enabled, mapping to the intended database and securely supplied password. Inspect SQL logs; never paste passwords into tickets. |
| Database not found | Check `SELECT DB_NAME()` and `sys.databases` in SSMS; verify exact database and reviewed literal `USE [Prism]` statements. A blank database lacks the required desktop schema. |
| TCP disabled or wrong port | Use SQL Server Configuration Manager for the right instance, restart SQL service and check its listener; don't expose SQL publicly. |
| Port in use | `Get-NetTCPConnection -LocalPort 3001 -State Listen` then `Get-Process -Id <OwningProcess>`; choose a different approved port or stop the conflicting service. |
| pnpm/native dependency failure | Check Node/pnpm versions and build logs. This snapshot excludes Windows native binaries and uses `sh` in preinstall; use a fixed, release-qualified Windows package, not random install flags. |
| Frontend build fails | Check `PORT` and `BASE_PATH` are present, lockfile and workspace dependencies installed, and Windows binary overrides fixed. See `vite.config.ts`; do not embed SQL secrets in frontend variables. |
| API starts but data fails | `/api/healthz` is liveness only. Review API logs, SQL connectivity and schema. Missing relay credentials in this snapshot can leave the server running without SQL. |
| Missing configuration | Check service identity can read the external files **after a loader has been implemented**. The current app reads a single `.env` based on working directory/process environment, not `ServerConfig`. Restart service after an approved configuration change. |
| Attachment unavailable | Check `PRISM_DOCUMENT_ROOT`, linked project, path ACLs, free space and matching database metadata. Errors can occur only on upload/read. Restore SQL and files as a coordinated set. |
| Domain unreachable | Check `Resolve-DnsName`, proxy IP/NAT, IIS bindings, service and network firewall. Test HTTPS from an authorized client. |
| Certificate warning | Check hostname, chain, expiry and HTTPS binding via IIS and `Cert:\LocalMachine\My`; renew/rebind through approved PKI. |
| Service stops on reboot | Inspect `Get-Service`, `Get-CimInstance Win32_Service`, Event Viewer and wrapper logs; check startup type, service identity, dependency timing and recovery settings. The service installer is not supplied yet. |
| Restore fails | Stop writes, validate SQL backup with an actual isolated restore and check file backup/ACLs. Obtain approval before replacing live data. |

Do not use logs as a place to copy secrets, database dumps, private documents or session cookies. Escalate failed migrations to the DBA; do not retry a partially completed migration blindly.

## 13. Final installation checklist

The items marked **blocked** cannot be completed by this snapshot alone.

- [ ] Windows Server version, sizing, updates, service identity and restricted ACLs verified.
- [ ] Approved Node, pnpm, Git, SQL Server, SSMS, reverse proxy and service wrapper installed and versions recorded.
- [ ] **Blocked:** Windows-compatible release and external configuration loader provided and tested.
- [ ] Existing supported Prism database verified, or approved baseline installed; no empty-database assumption.
- [ ] SQL authentication, private TCP listener, dedicated login, reviewed object-level grants and trusted TLS verified.
- [ ] **Blocked:** direct SQL connectivity implemented, configured and tested without relay.
- [ ] **Blocked:** reviewed migration matrix applied by DBA, with draft and one-off scripts excluded.
- [ ] External configuration protected and preserved independently of release files.
- [ ] Attachment directories created, service access tested and storage not web-accessible.
- [ ] Frontend and API built from the approved release; no credentials included in frontend assets.
- [ ] **Blocked:** service installed, configured to start/recover at boot, and verified under the intended identity.
- [ ] Domain/DNS, HTTPS certificate, proxy routing and private firewall rules verified.
- [ ] Authorized sign-in, project access and approved attachment upload/download verified.
- [ ] SQL and file backups automated, encrypted, stored off-host and restored successfully in a test environment.
- [ ] Logs, updates, certificate renewal, incident response and a migration-aware rollback plan documented.
