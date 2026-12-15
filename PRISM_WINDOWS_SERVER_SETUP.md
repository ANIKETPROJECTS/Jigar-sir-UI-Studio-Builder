# PRISM Windows Server Setup

This is the operator guide for the current PRISM source. It keeps the database, settings, uploaded files and backups outside the Git release folder so code updates do not replace customer data.

## Read this before installing

The source now supports direct SQL Server connections in production, reads external configuration files, includes an IIS configuration file and has a Windows build script. The development environment can still use its SSH relay; the Windows production build removes that relay implementation from the API bundle.

**A real Windows Server installation has not yet been run from this workspace.** A Windows CI build has been added, but its first run must pass before treating this release as Windows-qualified. The direct SQL code has configuration tests; it has not been tested against a customer's SQL Server from Windows.

**There is not yet a confirmed, safe migration sequence for every customer database.** The existing PRISM desktop database is required. A DBA must approve the exact database version and web-module migrations before staff use the system. This guide does not create the desktop database, run migrations or change customer records.

The migration files `008_prb_preproject_schema.sql` and `008b_prb_move_discussion_projects_DRAFT.sql` are drafts. `008_admin_prism_project18.sql` is a customer-specific script that deletes a legacy project row. **Never run those three files as a normal installation or update.** There is no automatic migration command.

## 1. Software and information you need

Ask your PRISM administrator or IT team for:

- A supported Windows Server x64 machine. Windows Server 2022 or 2025 is the target for initial qualification; this work has not been tested on either Server release.
- Node.js 24 x64 and pnpm 10.26.1.
- Git for Windows and read access to the approved PRISM GitHub repository.
- The customer's existing PRISM SQL Server database, named `Prism`, plus a DBA who can configure its private TCP listener, certificate and application login.
- IIS, IIS URL Rewrite 2.0 and Application Request Routing (ARR).
- WinSW v3 from its official release source, to run Node as a Windows service.
- A domain name and trusted HTTPS certificate if users will connect over a network.
- A dedicated Windows service account. Do not run PRISM as a normal user's account or as Local System.

Do not expose SQL Server or the API port to the public Internet. Users should reach PRISM through IIS over HTTPS; the API and SQL Server ports stay private.

Open PowerShell and verify Node:

```powershell
node --version
```

Expected: `v24.x.x`. Install pnpm using your organization's approved package source. If Corepack is available:

```powershell
corepack enable
corepack prepare pnpm@10.26.1 --activate
pnpm --version
```

Expected pnpm version: `10.26.1`. If Corepack is not installed, ask IT to install the pinned pnpm release; do not install a different major version.

## 2. Create folders and install a release

Choose one data volume. This example uses `D:\PRISM`; change it consistently if your server uses a different drive. Run PowerShell as an administrator:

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

Get the exact repository URL and release tag from the PRISM software owner. Use a new folder for every release:

```powershell
$RepositoryUrl = '<APPROVED-PRISM-GITHUB-URL>'
$Version = '<APPROVED-RELEASE-TAG>'
$Release = Join-Path 'D:\PRISM\Application\releases' $Version
git clone --branch $Version --single-branch $RepositoryUrl $Release
git -C $Release rev-parse HEAD
git -C $Release status --short
```

The release owner must confirm the displayed commit matches the approved release. Do not put a GitHub password or access token in the repository URL.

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

The application does not create tables when it starts. Migration scripts are in `artifacts\api-server\migrations`, and most target `USE [Prism]`. Before any customer installation or update, have the PRISM database owner provide the supported migration order for the customer's exact desktop and `mkt.PRB_*` schema versions.

`002_prb_permissions.sql` now has a SQLCMD variable named `PrismSqlUser`, initially set to `prism_app`. If the DBA chooses another application database user, edit a **reviewed copy** of that value to match. In SSMS, enable **Query > SQLCMD Mode** before running that script. Do not run every `.sql` file in a folder. Do not run draft `008`/`008b` or the customer-specific `008_admin_prism_project18.sql`.

This release still needs an owner-approved, end-to-end migration matrix and a clean-install test using a representative restored database. Stop here if that has not been supplied. No database migrations were run to prepare this guide.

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

If the password contains spaces or `#`, wrap its value in double quotes, for example `PRISM_SQL_PASSWORD="your actual password"`. Use Notepad to edit the file; do not put the real password in a PowerShell command.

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

Grant the service account read access to the configuration folder and administrators full access. Keep the folder outside the IIS website. In File Explorer, right-click `D:\PRISM\ServerConfig`, select **Properties > Security > Edit**, remove access for general users, retain Administrators and SYSTEM, and add the dedicated PRISM service account with **Read** only.

Only server-side communication attachments currently use disk storage. `PRISM_DOCUMENT_ROOT` is their configurable root. Quote PDFs are downloaded by the user's browser; they are not saved by the server. There are no server-side Reports or Exports folders in the current application.

## 5. Install and start the Windows service

1. Obtain the approved WinSW v3 executable from its official release. Verify its publisher/checksum using your organization's process.
2. Place it in `D:\PRISM\Service` and rename it `PRISM-API.exe`.
3. Copy the PRISM service template into the same folder:

   ```powershell
   Copy-Item "$Release\deployment\windows\PRISM-API.xml.example" 'D:\PRISM\Service\PRISM-API.xml'
   notepad 'D:\PRISM\Service\PRISM-API.xml'
   ```

4. Replace `__NODE_EXE_PATH__`, `__PRISM_RELEASE_PATH__`, `__PRISM_CONFIG_PATH__` and `__PRISM_LOG_PATH__` in the XML with full paths. For this example, the release path is the `$Release` value, the config path is `D:\PRISM\ServerConfig`, and the log path is `D:\PRISM\Logs`. Use the full path to `node.exe`, commonly `C:\Program Files\nodejs\node.exe`. Do not add passwords or other secrets to this XML.
5. In **Computer Management > Local Users and Groups**, choose or create a dedicated service account. Give it **Read & execute** on the release, **Read** on ServerConfig, and **Modify** only on `Storage\CommunicationFiles` and `Logs`. Grant access through the folder's **Properties > Security** page. Do not grant access to other customers' files. In **Services**, set PRISM API's **Log On** account to this dedicated account before starting the service.
6. Open an elevated PowerShell window in `D:\PRISM\Service` and install/start:

   ```powershell
   Set-Location 'D:\PRISM\Service'
   .\PRISM-API.exe install
   ```

   Set the service account in Services, then start:

   ```powershell
   .\PRISM-API.exe start
   Get-Service -Name 'PRISM-API'
   ```

   Expected: service status is `Running`. The service template sets the API to listen only on `127.0.0.1:8080`. WinSW captures and rotates process logs in the configured log folder.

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

Install **IIS URL Rewrite 2.0** and **Application Request Routing (ARR)** from their official IIS downloads. In IIS Manager, select the server, open **Application Request Routing Cache > Server Proxy Settings**, enable **Proxy**, and apply. The supplied `web.config` contains the API proxy, HTTPS redirect and frontend route fallback. The API proxy expects port 8080; if you change `PORT`, also update the API target in `web.config`.

Create an IIS site pointing only to the static build output:

```powershell
Import-Module WebAdministration
$HostName = 'prism.customer.example'
$WebRoot = Join-Path $Release 'artifacts\prism-pre-booking\dist\public'
New-Website -Name 'PRISM' -PhysicalPath $WebRoot -Port 80 -HostHeader $HostName
```

Replace the example host name. Have IT create DNS for that name and install a trusted matching certificate in **Local Computer > Personal**. In IIS Manager, select the PRISM site, choose **Bindings > Add**, choose **https**, port `443`, the exact host name, enable **SNI** if this server hosts multiple HTTPS sites, and select the matching certificate.

The copied `web.config` redirects HTTP to HTTPS, sends `/api` requests to the loopback API and sends frontend routes to `index.html`. It allows request bodies up to 35 MiB; Express limits JSON bodies to 28 MB. Do not make `ServerConfig`, `Storage`, `Backups` or `Logs` part of the IIS website.

From an authorized client, open `https://prism.customer.example`. Confirm the browser reports a valid certificate. Verify API access:

```powershell
Invoke-RestMethod 'https://prism.customer.example/api/readyz'
```

Expected: `{"status":"ok"}`. Do not expose port 8080 or the SQL port to client networks or the public Internet.

## 7. First sign-in

Only continue after the DBA confirms the required web-module schema and permissions are installed and `/api/readyz` returns `ok`. Open the HTTPS site and follow PRISM's first-administrator setup using the bootstrap token from `application.env`. Create the initial administrator login, then remove or rotate the bootstrap token using the approved account procedure. Never put the token in a support request.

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

4. Check the Windows CI result for this tag and confirm its database compatibility. Do not apply migration files unless the DBA approved the exact sequence and verified a restorable backup.
5. Stop the service:

   ```powershell
   Set-Location 'D:\PRISM\Service'
   .\PRISM-API.exe stop
   ```

6. Edit `PRISM-API.xml` so its release path points to `$NewRelease`. In IIS Manager, update the PRISM site's physical path to `$NewRelease\artifacts\prism-pre-booking\dist\public`. Keep `PRISM_CONFIG_DIR` pointing at `D:\PRISM\ServerConfig`.
7. Refresh and restart the Windows service:

   ```powershell
   .\PRISM-API.exe refresh
   .\PRISM-API.exe start
   Invoke-RestMethod 'http://127.0.0.1:8080/api/readyz'
   ```

   Confirm the site, sign-in and a permitted read operation. Keep the previous release until the new one is accepted.
8. If the new code fails, stop it and point the service XML and IIS site back to the previous release. Do not restore a database unless the DBA approves it: code rollback does not undo schema changes, and restoring a backup can discard work created after that backup.

Config files, SQL data, attachment files and backups stay outside both release folders. The build script does not copy, replace or delete them.

## 9. Back up and restore database and files

Schedule regular backups with the DBA. Back up SQL and attachments together so attachment metadata and uploaded files represent the same time. Keep encrypted, access-restricted copies off the PRISM server. A backup is not proven until it has been restored and checked in an isolated test environment.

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
| `PRISM_CONFIG_DIR` error | The service XML must point to an absolute folder outside the release. Both `database.env` and `application.env` must exist and be readable by the service account. |
| API service exits on startup | Check WinSW logs in `D:\PRISM\Logs`, verify `SESSION_SECRET` is at least 32 bytes, and check SQL host/port/login/TLS. The API now stops startup if it cannot verify the database. |
| `/api/readyz` returns 503 | Check SQL Server's TCP/IP listener, private firewall, SQL login mapping, database name, trusted certificate and database schema. A network probe alone does not test credentials. |
| SQL certificate error | Install a trusted SQL Server certificate whose name matches `PRISM_SQL_HOST`. Do not change `PRISM_SQL_TRUST_SERVER_CERTIFICATE` to `true` as a shortcut. |
| `pnpm install` fails | Check Node is v24, pnpm is exactly 10.26.1, GitHub/npm access is permitted and `pnpm-lock.yaml` was not changed. Read the first error; do not bypass lockfile or security checks. |
| Windows build fails | Open the GitHub Actions **Windows PRISM build** result and the PowerShell error. The build script checks dependencies, API/frontend type checks, API tests and both production builds. |
| IIS shows 404 for a frontend route | Confirm IIS physical path ends in `artifacts\prism-pre-booking\dist\public`, the build contains `web.config`, and URL Rewrite is installed. |
| `/api` gives 502 or 500 | Confirm the PRISM-API service is running on `127.0.0.1:8080`, ARR proxy is enabled, and both API rewrite rules exist in `web.config`. |
| Browser reports certificate warning | Check the host name, certificate chain, expiration date, IIS HTTPS binding and SNI setting with IT. |
| Attachment upload/read fails | Confirm `PRISM_DOCUMENT_ROOT` exists and the service account can modify it. It must not be an IIS public folder. |
| Existing app data is missing | Confirm the service connects to the correct `Prism` database and the DBA approved its web migrations. Do not run SQL scripts repeatedly to troubleshoot. |
| Service cannot read config or write files | In folder Properties > Security, check the service account has Read on ServerConfig and Modify on communication storage and Logs. |

## What this release still needs

- A successful run of the Windows CI job and a real Windows Server installation test.
- Direct connection testing against the customer's SQL Server and certificate.
- A DBA-approved, versioned migration path and a clean-install test using a representative restored PRISM database. No complete fresh `dbo` database is supplied here.
- A tested Windows service start/stop/recovery procedure and IIS/HTTPS validation before customer production use.
- Server-side document/report/export persistence if the business later requires more than communication attachments. Quote PDFs currently download to the user's browser.

No database migrations or customer-data writes were performed while preparing this implementation or guide.
