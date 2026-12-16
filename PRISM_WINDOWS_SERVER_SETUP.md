# PRISM Windows Server Setup — technical deployment reference

This is the detailed technical guide for developers, IT administrators, and SQL Server DBAs. The simplified customer-facing guide is [PRISM_CUSTOMER_INSTALLATION_GUIDE.md](PRISM_CUSTOMER_INSTALLATION_GUIDE.md). Keep the database, settings, uploaded files, logs, and backups outside each Git release folder.

## Read this before installing

The source implements direct SQL Server connections in production, external configuration files, a Windows build script, a WinSW service template, and an IIS configuration file. The Windows build script also checks that the production API bundle excludes the development SSH relay. The development environment can still use that relay.

**This source has not been qualified for customer production.** No real Windows Server installation, Windows service, IIS deployment, or direct connection from Windows to a customer's SQL Server was verified while reviewing this guide. A CI workflow exists at `.github/workflows/windows-prism-build.yml`; confirm its result for the exact release before using it. The configuration tests do not prove connectivity to the customer's SQL Server.

**A DBA must approve migrations for the exact customer database.** The repository documents the web-module migration dependencies below, but those scripts have not been applied or tested against a representative customer database. The existing PRISM desktop database is required. This guide does not create it, run migrations, or change customer records.

The `do-not-run` subfolder contains two drafts and a customer-specific script that can delete a legacy project row. **Never run these files as a normal installation or update.** There is no automatic migration command.

The Windows build script builds and tests application files only. It does not install Windows software, configure SQL Server, create the service or IIS site, run migrations, or schedule backups.

### Package a built release for transfer

On the build server, after the build above has succeeded, open a normal
PowerShell window in the repository and run:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\windows\package-prism.ps1" `
  -RepositoryRoot (Get-Location).Path `
  -OutputDirectory "D:\PRISM\Packages\PRISM-1.0"
```

Choose a new output name each time. The script creates that folder and a
same-named ZIP; it refuses to overwrite either. The output must be outside the
source repository. It uses pnpm to stage production dependencies, then copies
the API and website builds without PRISM workspace source or source maps. The
package still contains readable JavaScript and third-party code; it is not a
protection against copying or reverse engineering. Customer configuration
and database files are not intentionally included; inspect built assets for
customer-specific content before sharing.

Do not run this command while the build output is being changed. It does not
rebuild the application; use an approved production build first. The package
contains the standard SQL scripts only for DBA review and places the unqualified
pre-project migration in `database\pending-review`, not the install order.
The bundle and packaging command have not been qualified end-to-end on a clean
Windows Server. Verify the extracted ZIP, actual SQL connection, IIS routing,
permissions, and automatic startup there before delivering it to a customer.

## 1. Software and information you need

Ask your PRISM administrator or IT team for:

- A Windows Server x64 machine. Windows Server 2022 or 2025 is a target for qualification, not a tested support claim.
- Node.js 24 x64 and pnpm 10.26.1.
- Git for Windows and read access to the approved PRISM GitHub repository.
- The customer's existing PRISM SQL Server database, named `Prism`, plus a DBA who can configure its private TCP listener, certificate and application login.
- IIS, IIS URL Rewrite 2.0 and Application Request Routing (ARR).
- WinSW v3 from its official release source, to run Node as a Windows service.
- A domain name and trusted HTTPS certificate if users will connect over a network.
- A dedicated Windows service account. Do not run PRISM as a normal user's account or as Local System.

Do not expose SQL Server or the API port to the public Internet. Users should reach PRISM through IIS over HTTPS; the API and SQL Server ports stay private.

In PowerShell on the application server, verify Node:

```powershell
node --version
```

Expected: `v24.x.x`. Install pnpm 10.26.1 using your organization's approved package source. If Corepack is installed and approved:

```powershell
corepack enable
corepack prepare pnpm@10.26.1 --activate
pnpm --version
```

Expected pnpm version: `10.26.1`. If Corepack is not installed, ask IT to install the pinned pnpm release; do not install a different major version.

## 2. Create folders and install a release

Choose one data volume. This example uses `D:\PRISM`; change it consistently if your server uses a different drive. Run the folder-creation commands in Administrator PowerShell. Use a normal, non-elevated PowerShell window for Git and the build:

```powershell
$Root = 'D:\PRISM'
$Folders = @(
  'Application\releases',
  'ServerConfig',
  'Storage\CommunicationFiles',
  'Backups',
  'Logs',
  'Service'
)
foreach ($Folder in $Folders) {
  New-Item -ItemType Directory -Force -Path (Join-Path $Root $Folder) | Out-Null
}
Get-ChildItem $Root
```

Close Administrator PowerShell. Open a normal, non-elevated PowerShell window and get the exact repository URL and release tag from the PRISM software owner. Use a new folder for every release:

```powershell
$Root = 'D:\PRISM'
$RepositoryUrl = '<APPROVED-PRISM-GITHUB-URL>'
$Version = '<APPROVED-RELEASE-TAG>'
$Release = Join-Path $Root "Application\releases\$Version"
git clone --branch $Version --single-branch $RepositoryUrl $Release
git -C $Release rev-parse HEAD
git -C $Release status --short
```

The release owner must confirm the displayed commit matches the approved release. For a private repository, use your organization's approved Git sign-in method. Do not put a GitHub password or access token in the repository URL.

Build the application and run its checks:

```powershell
& "$Release\scripts\windows\build-prism.ps1" -RepositoryRoot $Release
```

Expected output: the script reports that the PRISM build and checks completed. It installs locked dependencies, runs type checks and API tests, builds the API and frontend, then checks for:

- `artifacts\api-server\dist\index.mjs`
- `artifacts\prism-pre-booking\dist\public\index.html`
- `artifacts\prism-pre-booking\dist\public\web.config`

The script stops on a failed command. Do not ignore a failed Windows CI job or failed build. It does not connect to SQL Server or run database migrations.

## 3. Configure the customer's SQL Server

Have the SQL Server DBA perform these steps on the SQL host:

1. Confirm the customer's existing `Prism` database is present and backed up. PRISM requires the existing desktop schema; this repository does not create it.
2. In SQL Server Configuration Manager, enable TCP/IP for the correct SQL Server instance, choose a fixed TCP port and restart that SQL Server service.
3. Install a SQL Server TLS certificate trusted by the PRISM application server. The certificate name must match the SQL host name used in the PRISM configuration.
4. Permit that SQL port only from the PRISM application server's private address. Do not open the database port publicly.
5. Create a dedicated SQL login and map it to a database user in `Prism`. Do not use a personal login, `sysadmin` or `db_owner`. The DBA must review the permissions required by the installed PRISM application and its web migrations.

From the PRISM server, check the private SQL port:

```powershell
Test-NetConnection -ComputerName '<PRIVATE-SQL-HOSTNAME>' -Port 1433
```

Replace `1433` if the DBA selected another port. Expected: `TcpTestSucceeded : True`. This checks network reachability only; it does not check the login, database, certificate or schema.

The application connects directly to the configured host and port. Production defaults to encrypted SQL connections and validates the SQL certificate (`PRISM_SQL_TRUST_SERVER_CERTIFICATE=false`). Do not disable certificate validation to make a connection error disappear; ask the DBA to fix the certificate trust or host name.

### Database migrations: DBA approval required

**When to run them:** For a first installation, build and verify the approved application release first. Then, after the DBA has tested a restore and approved the target database, the DBA runs the required scripts while the PRISM API service is stopped and **before its first start or any user sign-in**. Do not run migrations during the application build or after users begin using that release.

For an update, stop the running API service before the DBA applies any approved database migration. Apply only the migrations required for that release; do not repeat the clean-install sequence. Start or switch to the new release only after the DBA confirms the migration succeeded.

The application does not create or migrate tables when it starts. The ordered legacy-database install list is in [the migration README](artifacts/api-server/migrations/README.md). Each current script declares `@ExpectedDatabase` and checks the selected SSMS database; it does not issue `USE [Prism]`. The scripts run in ordinary SSMS Query mode without SQLCMD Mode. The DBA must inspect `mkt.PRB_SchemaVersion`, confirm the desktop schema and data, take a restorable backup, and decide which scripts are missing before running anything.

For a new web-module schema on a supported existing desktop database, the documented dependency order is:

1. `001_prb_schema.sql` — only when the web-module `mkt.PRB_*` schema is not already complete.
2. `002_prb_permissions.sql`
3. `003_prb_web_users.sql`
4. `004_prb_web_clients.sql`
5. `005_prb_permissions_archive.sql`
6. `006_prb_employee.sql`
7. `007_prb_project_employee.sql`
8. `012_prb_company_isolation.sql` — after its prerequisites are present. It backfills to the sole `dbo.mCompany` row; if that table is empty it inserts the Demo Studios example, for demo/test databases only.
9. `013_prb_employee_company.sql` — after `012` and `006`.
10. `014_prb_quote_internal_remarks.sql` — after `013`.

Migrations `existing-schema-upgrades\009_prb_quote_line_discounts.sql`, `existing-schema-upgrades\010_prb_quote_carryforward_credit.sql`, and `existing-schema-upgrades\011_prb_quote_gst_snapshot.sql` add fields already present in `001` for new schemas. On an older installation, the DBA must inspect the current columns and apply only the required scripts. Migration `010` adds columns without updating existing quote rows.

At the top of each migration, set `@ExpectedDatabase` to the exact target name and select that database in SSMS before running the full file. In `002_prb_permissions.sql`, also set `@PrismSqlUser` to the database user mapped to the application SQL login. The script uses regular T-SQL variables; SQLCMD Mode and `sqlcmd` are not required.

If the database already has every `mkt.PRB_*` table required by `002_prb_permissions.sql`, the DBA may skip `001`; `002` checks the required tables directly and does not require a version-1 marker. The legacy `dbo` Prism tables alone do not satisfy this check: `001` creates the separate web-module schema. Later scripts still enforce their own version and prerequisite checks.

Migration `012` backfills web-owned `mkt` company assignments and requires exactly one `dbo.mCompany` row. If the table is empty, it inserts the Demo Studios example row; this is for demo/test databases only. For a live client, the DBA must set up the client's real company through the approved desktop process before running migration 012. If there are multiple company rows, stop and get an approved migration plan. Existing company rows are never updated or deleted by migration 012.

The `do-not-run` subfolder is excluded from normal migration order. The project-specific deletion migration and project-move draft are disabled in the current tree. The original migration files are preserved in `migrations\v1` for reference only; do not run archived files.

The DBA must still test the applicable sequence against a representative restored database and obtain business approval. Stop if the customer schema, company count, migration result, or restore readiness is uncertain. No database migrations were run to prepare this guide.

## 4. Create the external configuration files

The service reads both files from a folder set by `PRISM_CONFIG_DIR`. Keep the folder outside every release directory. This example is `D:\PRISM\ServerConfig`.

Create `D:\PRISM\ServerConfig\database.env` using Notepad:

```dotenv
PRISM_SQL_TRANSPORT=direct
PRISM_SQL_HOST=sql.customer.internal
PRISM_SQL_PORT=1433
PRISM_SQL_DATABASE=Prism
PRISM_SQL_USER=prism_app
PRISM_SQL_PASSWORD=PUT_THE_CUSTOMER_SQL_PASSWORD_HERE
PRISM_SQL_ENCRYPT=true
PRISM_SQL_TRUST_SERVER_CERTIFICATE=false
```

Replace the host, port, login and password with the DBA-approved values. Use the same database user that the approved migration permissions grant. Do not send the password to the PRISM software owner or put it in Git, a command, a service command line or a screenshot.

If the password contains spaces or `#`, wrap its value in double quotes, for example `PRISM_SQL_PASSWORD="your actual password"`. Use Notepad to edit the file; do not put the real password in a PowerShell command. In Notepad's **Save as type**, select **All files** so Windows does not silently add `.txt`; verify the final names with `Get-ChildItem D:\PRISM\ServerConfig`.

Create `D:\PRISM\ServerConfig\application.env`:

```dotenv
NODE_ENV=production
PORT=8080
PRISM_API_HOST=127.0.0.1
SESSION_SECRET=PUT_A_UNIQUE_RANDOM_SECRET_OF_AT_LEAST_32_BYTES_HERE
PRISM_WEB_BOOTSTRAP_TOKEN=PUT_A_SEPARATE_RANDOM_BOOTSTRAP_TOKEN_HERE
PRISM_DOCUMENT_ROOT=D:/PRISM/Storage/CommunicationFiles
LOG_LEVEL=info
```

Generate private random values on the customer server with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Run it twice: once for `SESSION_SECRET` and once for `PRISM_WEB_BOOTSTRAP_TOKEN`. Paste each result into the matching file using Notepad, then close the terminal and protect the files. Do not reuse values between customers. Keep the bootstrap token private and use it only for the first administrator setup.

The loader requires **both** files when `PRISM_CONFIG_DIR` is set. It loads `database.env` first, then `application.env`. Variables already set in the Windows service environment take precedence over values in the files. Store real credentials only in the external files or another approved secret store; never in the release folder.

The service template sets `NODE_ENV`, `PRISM_SQL_TRANSPORT`, `PRISM_API_HOST`, and `PORT` in the service process. Those values override the same keys in `application.env`. Keep `PORT=8080` unless the service XML, IIS rewrite target, local tests, and firewall rules are all deliberately updated together.

Grant the service account read access to the configuration folder and administrators full access. Keep the folder outside the IIS website. In File Explorer, right-click `D:\PRISM\ServerConfig`, select **Properties > Security > Edit**, remove access for general users, retain Administrators and SYSTEM, and add the dedicated PRISM service account with **Read** only.

Only server-side communication attachments currently use disk storage. `PRISM_DOCUMENT_ROOT` is their configurable root. The application creates customer/project subfolders during upload; the service account still needs Modify permission on the root. Limits are 10 files, 8 MiB per file, and 20 MiB of file data per upload request, with an additional 28 MB JSON request-body limit and 35 MiB IIS request-body limit. Base64 encoding adds overhead, so a maximum-sized file set may hit the API body limit first. Quote PDFs are downloaded by the user's browser; they are not saved by the server. There are no server-side Reports or Exports folders in the current application.

## 5. Install and start the Windows service

1. Obtain the approved WinSW v3 executable from its official release. Verify its publisher/checksum using your organization's process.
2. Place it in `D:\PRISM\Service` and rename it `PRISM-API.exe`.
3. Open Administrator PowerShell, set the release variables again, and copy the PRISM service template into the service folder:

   ```powershell
   $Root = 'D:\PRISM'
   $Version = '<same approved release tag>'
   $Release = Join-Path $Root "Application\releases\$Version"
   Copy-Item "$Release\deployment\windows\PRISM-API.xml.example" 'D:\PRISM\Service\PRISM-API.xml'
   notepad 'D:\PRISM\Service\PRISM-API.xml'
   ```

4. Replace all **four** placeholders: `__NODE_EXE_PATH__`, `__PRISM_RELEASE_PATH__`, `__PRISM_CONFIG_PATH__`, and `__PRISM_LOG_PATH__`. Use full paths. The release path is the `$Release` value, the config path is `D:\PRISM\ServerConfig`, and the log path is `D:\PRISM\Logs`. Use the full path to `node.exe`, commonly `C:\Program Files\nodejs\node.exe`. Do not add passwords or other secrets to this XML.
5. In **Computer Management > Local Users and Groups**, choose or create a dedicated service account. Give it **Read & execute** on the release, **Read** on ServerConfig, and **Modify** only on `Storage\CommunicationFiles` and `Logs`. Grant access through the folder's **Properties > Security** page. Do not grant access to other customers' files.
6. Open an elevated PowerShell window in `D:\PRISM\Service` and install the service:

   ```powershell
   Set-Location 'D:\PRISM\Service'
   .\PRISM-API.exe install
   ```

   In **Services**, set the PRISM API **Log On** account to the dedicated service account before starting. Then run:

   ```powershell
   .\PRISM-API.exe start
   Get-Service -Name 'PRISM-API'
   ```

   Expected: service status is `Running`. The service template sets the API to listen only on `127.0.0.1:8080`. WinSW captures process output in the configured log folder with `log mode="roll"`; define log retention and disk monitoring separately.

7. Check direct SQL readiness locally:

   ```powershell
   Invoke-RestMethod 'http://127.0.0.1:8080/api/readyz'
   ```

   Expected response: `{"status":"ok"}`. `503` or `not_ready` means the service has no usable SQL connection; check service logs, the two config files, SQL firewall, login, database and certificate. `/api/healthz` checks only that the process is responding; use `/api/readyz` to check SQL connectivity too.

`/api/readyz` checks that SQL answers a simple query. It does not verify that every required PRISM migration or table is installed; the DBA's migration review is still required.

Start and stop PRISM with an elevated PowerShell window in `D:\PRISM\Service`:

```powershell
.\PRISM-API.exe start
.\PRISM-API.exe stop
.\PRISM-API.exe restart
.\PRISM-API.exe status
```

The API handles normal Node shutdown signals and closes its HTTP listener and SQL pool. The service wrapper and shutdown behavior still require an end-to-end Windows Server test before production.

## 6. Configure IIS and HTTPS

Run once as an administrator to add IIS static web features:

```powershell
Install-WindowsFeature Web-Server, Web-Static-Content, Web-Default-Doc, Web-Http-Errors -IncludeManagementTools
```

Install **IIS URL Rewrite 2.0** and **Application Request Routing (ARR)** from their official IIS downloads. In IIS Manager, select the server, open **Application Request Routing Cache > Server Proxy Settings**, enable **Proxy**, and apply. The supplied `web.config` contains the API proxy, HTTPS redirect and frontend route fallback. The WinSW template sets `PORT=8080` and takes precedence over `application.env`; the proxy also targets port 8080. Keep this port unchanged unless you update the service XML and `web.config` together and retest the deployment.

In Administrator PowerShell, set the release path again if this is a new session, then create an IIS site pointing only to the static build output:

```powershell
$Root = 'D:\PRISM'
$Version = '<same approved release tag>'
$Release = Join-Path $Root "Application\releases\$Version"
Import-Module WebAdministration
$HostName = 'prism.customer.example'
$WebRoot = Join-Path $Release 'artifacts\prism-pre-booking\dist\public'
New-Website -Name 'PRISM' -PhysicalPath $WebRoot -Port 80 -HostHeader $HostName
```

Replace the example host name. Have IT create DNS for that name and install a trusted matching certificate in **Local Computer > Personal**. In IIS Manager, select the PRISM site, choose **Bindings > Add**, choose **https**, port `443`, the exact host name, enable **SNI** if this server hosts multiple HTTPS sites, and select the matching certificate.

The copied `web.config` redirects HTTP to HTTPS, sends `/api` requests to the loopback API and sends frontend routes to `index.html`. IIS allows request bodies up to 35 MiB; Express limits JSON bodies to 28 MB. Do not make `ServerConfig`, `Storage`, `Backups` or `Logs` part of the IIS website.

From an authorized client, open `https://prism.customer.example`. Confirm the browser reports a valid certificate. Verify API access:

```powershell
Invoke-RestMethod 'https://prism.customer.example/api/readyz'
```

Expected: `{"status":"ok"}`. Do not expose port 8080 or the SQL port to client networks or the public Internet.

## 7. First sign-in

Only continue after the DBA confirms the required web-module schema and permissions are installed and `/api/readyz` returns `ok`. Open the HTTPS site and complete setup using the bootstrap token from `application.env`. Setup requires an existing **active Management (Admin) login** from the customer's `dbo.mUser` table and a company selection; it creates a separate PRISM web password and does not create a desktop user or change the legacy password. After setup, remove the `PRISM_WEB_BOOTSTRAP_TOKEN` line from `application.env` and restart the API service to disable the bootstrap endpoint. Keep `SESSION_SECRET`; changing it invalidates sessions. Never put the token in a support request.

## 8. Update from GitHub without overwriting customer data

Do not run `git pull` inside the active release. Do not store config, database files, uploads or backups inside the release tree.

1. Follow the same backup steps in section 9 before updating.
2. Ask the release owner for the approved tag and migration instructions.
3. Clone the new tag to a **new** release directory:

   ```powershell
   $NewVersion = '<NEW-APPROVED-TAG>'
   $NewRelease = Join-Path 'D:\PRISM\Application\releases' $NewVersion
   git clone --branch $NewVersion --single-branch '<APPROVED-PRISM-GITHUB-URL>' $NewRelease
   & "$NewRelease\scripts\windows\build-prism.ps1" -RepositoryRoot $NewRelease
   ```

4. Check the Windows CI result for this tag and confirm its database compatibility.
5. Stop the service before any approved database migration:

   ```powershell
   Set-Location 'D:\PRISM\Service'
   .\PRISM-API.exe stop
   ```

6. Have the DBA apply only the approved migrations for this release, after confirming a restorable backup. Do not repeat the clean-install sequence. Keep the service stopped until the DBA confirms success.
7. Edit `PRISM-API.xml` so its release path points to `$NewRelease`. In IIS Manager, update the PRISM site's physical path to `$NewRelease\artifacts\prism-pre-booking\dist\public`. Keep `PRISM_CONFIG_DIR` pointing at `D:\PRISM\ServerConfig`.
8. Refresh and restart the Windows service:

   ```powershell
   .\PRISM-API.exe refresh
   .\PRISM-API.exe start
   Invoke-RestMethod 'http://127.0.0.1:8080/api/readyz'
   ```

   Confirm the site, sign-in and a permitted read operation. Keep the previous release until the new one is accepted.
9. If the new code fails, stop it and point the service XML and IIS site back to the previous release. Do not restore a database unless the DBA approves it: code rollback does not undo schema changes, and restoring a backup can discard work created after that backup.

Config files, SQL data, attachment files and backups stay outside both release folders. The build script does not copy, replace or delete them.

## 9. Back up and restore database and files

Schedule regular backups with the DBA. Back up SQL and attachments together so attachment metadata and uploaded files represent the same time. Also protect the external `ServerConfig` files and the WinSW/IIS configuration with the organization's secure configuration-backup process. Keep encrypted, access-restricted copies off the PRISM server. A backup is not proven until it has been restored and checked in an isolated test environment.

In SSMS, connected to the correct SQL Server, run the following after changing the date in the filename. Make sure the SQL Server **service account** can write to this directory:

```sql
BACKUP DATABASE [Prism]
TO DISK = N'D:\PRISM\Backups\Prism-full-YYYYMMDD.bak'
WITH COPY_ONLY, CHECKSUM, STATS = 10;
RESTORE VERIFYONLY
FROM DISK = N'D:\PRISM\Backups\Prism-full-YYYYMMDD.bak'
WITH CHECKSUM;
```

`RESTORE VERIFYONLY` is an integrity check, not a full restore test. Have the DBA periodically restore a copy to a separate test database and verify the application against it.

For communication attachments, run as a backup operator after stopping PRISM writes or taking an approved consistent snapshot. The destination must be new:

```powershell
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Source = 'D:\PRISM\Storage\CommunicationFiles'
$Destination = "D:\PRISM\Backups\Attachments-$Stamp"
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
robocopy $Source $Destination /E /COPY:DAT /DCOPY:DAT /R:2 /W:2 /XJ
if ($LASTEXITCODE -ge 8) { throw "Attachment backup failed: robocopy exit $LASTEXITCODE" }
```

This copies files and basic timestamps, not NTFS security permissions. Store the backup securely and use a backup product that preserves ACLs if required.

For recovery, stop PRISM, have the DBA restore SQL to the intended database, restore the matching attachment folder and ACLs, then start PRISM and check `/api/readyz`, sign-in, record access and attachments. Get business approval before replacing current data; restoring an older backup loses later changes. Never restore by copying backup files over a live folder.

## 10. Common problems

| Problem | What to check |
|---|---|
| `PRISM_CONFIG_DIR` error | The service XML must point to an absolute folder outside the API working directory and, operationally, outside all release folders. Both exact filenames `database.env` and `application.env` must exist and be readable by the service account. In Notepad, use **Save as type: All files** to avoid a hidden `.txt` suffix. |
| API service exits on startup | Check WinSW logs in `D:\PRISM\Logs`, verify `SESSION_SECRET` is at least 32 bytes, and check SQL host/port/login/TLS. The API now stops startup if it cannot verify the database. |
| `/api/readyz` returns 503 | Check SQL Server's TCP/IP listener, private firewall, SQL login mapping, database name and trusted certificate. The endpoint checks `SELECT 1` only; it does not verify migrations or required tables. A network probe alone does not test credentials. |
| SQL certificate error | Install a trusted SQL Server certificate whose name matches `PRISM_SQL_HOST`. Do not change `PRISM_SQL_TRUST_SERVER_CERTIFICATE` to `true` as a shortcut. |
| `pnpm install` fails | Check Node is v24, pnpm is exactly 10.26.1, GitHub/npm access is permitted and `pnpm-lock.yaml` was not changed. Read the first error; do not bypass lockfile or security checks. |
| Windows build fails | Check the PowerShell error and, when available, the GitHub Actions **Windows PRISM build** result for the same commit. The build script checks dependencies, library/API/frontend type checks, API tests and both production builds. |
| IIS shows 404 for a frontend route | Confirm IIS physical path ends in `artifacts\prism-pre-booking\dist\public`, the build contains `web.config`, and URL Rewrite is installed. |
| `/api` gives 502 or 500 | Confirm the PRISM-API service is running on `127.0.0.1:8080`, ARR proxy is enabled, and both API rewrite rules exist in `web.config`. |
| Browser reports certificate warning | Check the host name, certificate chain, expiration date, IIS HTTPS binding and SNI setting with IT. |
| Attachment upload/read fails | Confirm `PRISM_DOCUMENT_ROOT` exists and the service account can modify it. It must not be an IIS public folder. |
| Existing app data is missing | Confirm the service connects to the correct `Prism` database and ask the DBA to inspect migration versions, company assignments, and permissions. Do not run SQL scripts repeatedly to troubleshoot. |
| Service cannot read config or write files | In folder Properties > Security, check the service account has Read on ServerConfig and Modify on communication storage and Logs. |

## What this release still needs

- A successful run of the Windows CI job and a real Windows Server installation test.
- Direct connection testing against the customer's SQL Server and certificate.
- A DBA-approved migration selection for the customer's existing schema and a test against a representative restored database. The full legacy `dbo` desktop schema is not included here.
- A tested Windows service start/stop/recovery procedure and IIS/HTTPS validation before customer production use.
- First administrator setup against a customer's active Management account and company.
- Communication attachment access under the Windows service identity and a coordinated SQL/file/configuration restore test.
- Independent security and load testing, including the actual customer network, TLS, authentication, and access controls.
- Server-side document/report/export persistence if the business later requires more than communication attachments. Quote PDFs currently download to the user's browser.

No database migrations or customer-data writes were performed while preparing this implementation or guide.
