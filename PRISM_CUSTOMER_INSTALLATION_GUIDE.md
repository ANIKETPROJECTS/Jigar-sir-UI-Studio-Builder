# PRISM Customer Installation Guide

**Read this first:** The Windows installation has not been qualified on a real Windows Server. Do not use these steps for a live customer system until the checks in **What has not been tested** pass. This guide describes the current setup files; it does not certify the software for production.

This is the short guide for a customer’s IT team. The detailed technical reference is [PRISM_WINDOWS_SERVER_SETUP.md](PRISM_WINDOWS_SERVER_SETUP.md).

## Who does what

| Person | Responsibilities |
|---|---|
| Customer IT administrator | Windows Server, Node.js, pnpm, Git, folders, file access, Windows service, IIS, DNS and HTTPS certificate. |
| Customer SQL Server DBA | Confirm the correct PRISM database, create the SQL login, review and run the required web-module migrations, verify backup and restore. |
| PRISM release owner | Provide the approved repository address, release tag, commit and migration instructions. |
| PRISM customer administrator | Complete first sign-in and create the PRISM web password for an existing active Management (Admin) login. |

## What the build does — and does not do

**Automatic when you run the build script:** it checks the required Node.js and pnpm versions, installs the locked application dependencies, runs type checks and API tests, builds the API and website, and checks that the Windows production API bundle does not include the development SSH relay.

**Manual work is still required:** installing Windows software, preparing SQL Server, approving and applying database migrations, creating configuration files, setting folder permissions, installing the Windows service, configuring IIS and HTTPS, setting up the first administrator, and scheduling backups.

There is no `.msi` installer. The build script does not create the database, run SQL scripts, install a Windows service or IIS site, create secrets, or schedule backups.

## 1. Prepare the server

Run the PowerShell commands in this guide on the **PRISM application server**, unless a step says SQL Server or SSMS. Use a normal PowerShell window unless the guide says **Administrator**. Use the customer’s approved software sources.

The release requires:

- 64-bit Windows Server, Node.js **24.x**, and pnpm **10.26.1**.
- Git for Windows and access to the approved PRISM repository.
- IIS, IIS URL Rewrite 2.0, and Application Request Routing (ARR) for the website and API proxy.
- WinSW v3 to run the API as a Windows service.
- A private SQL Server connection, a trusted SQL certificate, and a DBA-approved existing PRISM `Prism` database.
- A DNS name and trusted HTTPS certificate for users who will connect over a network.

The workflow and service have not been tested on Windows Server. The Windows CI job also needs a verified successful run before this can be treated as a supported release.

## 2. Create folders and build the approved release

Choose a drive approved by IT. The examples use `D:\PRISM`. In **Administrator PowerShell** on the application server, create the folders:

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
```

Ask IT to give your normal installation account **Modify** access to `D:\PRISM\Application\releases`. The Windows service account only needs **Read & execute** access to a finished release.

Close Administrator PowerShell. Open a **normal PowerShell** window and define the approved repository and release values:

```powershell
$Root = 'D:\PRISM'
$RepositoryUrl = '<URL supplied by the PRISM release owner>'
$Version = '<approved release tag>'
$Release = Join-Path $Root "Application\releases\$Version"
```

Replace the two angle-bracket values with the values from the PRISM release owner. Do not paste a password or access token into the repository URL. For a private repository, use your organization's approved Git sign-in method.

Check the tools in the same PowerShell window:

```powershell
node --version
pnpm --version
git --version
```

Node must report `v24.x.x`; pnpm must report `10.26.1`. If pnpm is missing and IT permits Corepack, run these commands in Administrator PowerShell, then confirm the displayed version:

```powershell
corepack enable
corepack prepare pnpm@10.26.1 --activate
pnpm --version
```

Clone the approved release and build it:

```powershell
git clone --branch $Version --single-branch $RepositoryUrl $Release
git -C $Release rev-parse HEAD
git -C $Release status --short
& "$Release\scripts\windows\build-prism.ps1" -RepositoryRoot $Release
```

The release owner must confirm that the displayed commit matches the approved release. The build needs access to the package registry. It does not connect to SQL Server or change customer data.

If you close PowerShell before a later step, open a new window and set `$Root` and `$Release` again:

```powershell
$Root = 'D:\PRISM'
$Version = '<same approved release tag>'
$Release = Join-Path $Root "Application\releases\$Version"
```

## 3. Have the DBA prepare the database

**Do not run SQL scripts yourself unless you are the authorized PRISM SQL Server DBA.** Give the DBA the approved release tag and [technical deployment guide](PRISM_WINDOWS_SERVER_SETUP.md).

**Timing:** This step happens after the application release has been built and checked, and after the DBA has tested a database restore. The DBA applies the approved scripts to the customer database while the PRISM API service is stopped, before its first start and before anyone signs in. The scripts are not part of the build and are not run automatically.

The application uses an existing SQL Server database named `Prism` with the desktop PRISM tables. This project does not create a blank replacement desktop database. Before web access is enabled, the DBA must:

1. Confirm the correct database and take a restorable backup.
2. Confirm the database schema and company records are compatible with this release.
3. Configure a private TCP port and a trusted SQL Server certificate.
4. Create a dedicated SQL login and database user. Do not use `sysadmin`, `db_owner`, or a personal account.
5. Review and apply only the migrations required for this database version, in the approved order, while the PRISM API service is stopped.
6. Confirm the `PRISM_SQL_USER` login maps to the database user granted by migration `002`. The two names are usually the same; the DBA must verify them.

The clean-install scripts are in `artifacts\api-server\migrations`. Follow the order in the [migration run list](artifacts/api-server/migrations/README.md); the application does not run them automatically. Existing-schema upgrades and do-not-run scripts are kept in separate subfolders. Do not use those extra files as part of this clean install.

Migration `012_prb_company_isolation.sql` assigns existing web-module data to the sole company in `dbo.mCompany`. In demo/test databases only, it inserts a sample Demo Studios row if the table is empty. Do not use that sample in a live client database; have the DBA create the client's real company first. If the table has multiple companies, stop and ask the PRISM release owner for an approved path. Existing company rows are never updated or deleted by this migration.

`001_prb_schema.sql` includes quote fields that the older-schema upgrade scripts `existing-schema-upgrades\009`–`011` add to older installations. The DBA decides whether those scripts are needed. Migration `014_prb_quote_internal_remarks.sql` depends on migration `013`. The complete sequence and prerequisites are in the migration `README.md`; there is no safe “run every SQL file” command.

**Do not install or start the API service, or allow user sign-in, until the DBA confirms in writing that the database is backed up, the required migrations are applied successfully, and the application login is ready.** The API readiness check only runs `SELECT 1`; it does not check the migration versions or all application tables.

## 4. Create the two configuration files

The API service reads these exact files from `D:\PRISM\ServerConfig`:

- `database.env`
- `application.env`

The folder must be outside the release folder. An administrator should restrict it to Administrators, SYSTEM, and the PRISM service account. The service account needs **Read** permission only.

To set access, right-click `D:\PRISM\ServerConfig` in File Explorer, choose **Properties > Security > Edit**, remove access for general users as your IT policy allows, keep Administrators and SYSTEM, and add the PRISM service account with **Read** only. Do this before saving real passwords in the files.

In **Administrator PowerShell** on the application server, open the first file:

```powershell
notepad 'D:\PRISM\ServerConfig\database.env'
```

Paste this template and replace the sample host, port, user, and password with the DBA-approved values:

```dotenv
PRISM_SQL_TRANSPORT=direct
PRISM_SQL_HOST=sql.customer.internal
PRISM_SQL_PORT=1433
PRISM_SQL_DATABASE=Prism
PRISM_SQL_USER=prism_app
PRISM_SQL_PASSWORD="replace with the DBA-provided password"
PRISM_SQL_ENCRYPT=true
PRISM_SQL_TRUST_SERVER_CERTIFICATE=false
```

Save it as **`database.env`**, not `database.env.txt`. In Notepad's **Save as type** menu, choose **All files**. If the password contains `#` or spaces, keep it inside double quotes. Do not put the password in a PowerShell command, Git, a screenshot, or a support request.

Generate two different random values in PowerShell. Run the command once for each value:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Copy each result directly into the matching field in `application.env` below. Do not reuse either value for another customer. Avoid leaving the generated values visible in a shared or recorded terminal.

Still in **Administrator PowerShell**, open the second file:

```powershell
notepad 'D:\PRISM\ServerConfig\application.env'
```

Paste this template:

```dotenv
SESSION_SECRET=replace-with-the-first-random-value
PRISM_WEB_BOOTSTRAP_TOKEN=replace-with-the-second-random-value
PRISM_DOCUMENT_ROOT=D:/PRISM/Storage/CommunicationFiles
LOG_LEVEL=info
```

Save it as **`application.env`**, not `application.env.txt`. The session secret must stay in the file after setup. After the first administrator setup, remove the `PRISM_WEB_BOOTSTRAP_TOKEN` line and restart the service to disable initial setup.

The service template sets `NODE_ENV=production`, `PRISM_SQL_TRANSPORT=direct`, `PRISM_API_HOST=127.0.0.1`, and `PORT=8080`. Those service values take precedence over values in the files. Keep the API port at `8080` unless IT also changes the service configuration, IIS proxy target, and any local firewall or monitoring checks.

## 5. Install the API Windows service

Do this only after the DBA has confirmed the required migrations and permissions succeeded. Install and start the API service after the database is ready.

IT must obtain a trusted WinSW v3 executable through the organization's approved process. The service account must have:

- Read and execute access to the release folder.
- Read access to `ServerConfig`.
- Modify access to `Storage\CommunicationFiles` and `Logs`.
- No broader access than necessary.

Open **Administrator PowerShell**. Re-enter the approved release tag because variables from your normal PowerShell window are not shared with this window, then copy the service template next to the WinSW executable:

```powershell
$Root = 'D:\PRISM'
$Version = '<same approved release tag>'
$Release = Join-Path $Root "Application\releases\$Version"
Copy-Item "$Release\deployment\windows\PRISM-API.xml.example" 'D:\PRISM\Service\PRISM-API.xml'
notepad 'D:\PRISM\Service\PRISM-API.xml'
```

Replace all four placeholders in the XML: `__NODE_EXE_PATH__`, `__PRISM_RELEASE_PATH__`, `__PRISM_CONFIG_PATH__`, and `__PRISM_LOG_PATH__`. Use full paths, such as `C:\Program Files\nodejs\node.exe`, the exact `$Release` path, `D:\PRISM\ServerConfig`, and `D:\PRISM\Logs`. Do not add passwords or tokens to the XML.

In **Services**, set the PRISM API service's **Log On** account to the dedicated service account before starting it. Then, from `D:\PRISM\Service` in Administrator PowerShell:

```powershell
Set-Location 'D:\PRISM\Service'
.\PRISM-API.exe install
.\PRISM-API.exe start
Get-Service -Name 'PRISM-API'
```

The expected service status is `Running`. Check logs in `D:\PRISM\Logs`.

Check API-to-SQL connectivity locally:

```powershell
Invoke-RestMethod 'http://127.0.0.1:8080/api/readyz'
```

Expected: `{"status":"ok"}`. This confirms the API can run `SELECT 1`; it does not confirm migrations or user permissions.

## 6. Install the website in IIS

In **Administrator PowerShell** on the application server, install the basic IIS features:

```powershell
Install-WindowsFeature Web-Server, Web-Static-Content, Web-Default-Doc, Web-Http-Errors -IncludeManagementTools
```

IT must separately install IIS URL Rewrite 2.0 and Application Request Routing (ARR), then enable **Proxy** in IIS Manager under **Application Request Routing Cache > Server Proxy Settings**. These components are not installed by the PRISM build script.

After IT creates the DNS name and installs a matching trusted certificate in **Local Computer > Personal**, open **Administrator PowerShell**, re-enter the release tag, and create the website:

```powershell
$Root = 'D:\PRISM'
$Version = '<same approved release tag>'
$Release = Join-Path $Root "Application\releases\$Version"
Import-Module WebAdministration
$HostName = 'prism.customer.example'
$WebRoot = Join-Path $Release 'artifacts\prism-pre-booking\dist\public'
New-Website -Name 'PRISM' -PhysicalPath $WebRoot -Port 80 -HostHeader $HostName
```

Replace the example host name. Ask IT to confirm the IIS site identity can read the website folder. In IIS Manager, add an HTTPS binding on port `443` for the same host name and choose its certificate. Enable **SNI** if the server hosts multiple HTTPS sites.

The built `web.config` redirects HTTP to HTTPS, proxies `/api` to `127.0.0.1:8080`, and routes website paths to `index.html`. Do not point IIS at `ServerConfig`, `Storage`, `Backups`, `Logs`, or the repository root.

From an authorized client, open `https://prism.customer.example` and check the certificate. Then test:

```powershell
Invoke-RestMethod 'https://prism.customer.example/api/readyz'
```

Expected: `{"status":"ok"}`. Do not expose the API port or SQL port to client networks or the public Internet.

## 7. First administrator sign-in

The initial setup does **not** create a new desktop PRISM user. It creates a separate PRISM web password for an existing, active Management (Admin) login in the customer's `dbo.mUser` table. The user must also select the correct company.

1. Open the PRISM HTTPS website.
2. Enter the existing active Management login ID.
3. Enter a new PRISM web password with at least 12 characters. This does not change the desktop PRISM password.
4. Enter the `PRISM_WEB_BOOTSTRAP_TOKEN` from `application.env`.
5. Submit setup and confirm the workspace opens.
6. Remove the bootstrap-token line from `application.env`, restart the service, and confirm normal sign-in still works. Keep `SESSION_SECRET`; changing it logs out existing sessions.

If the page says no companies are available, or the Management login is not accepted, stop and ask the DBA to review the database and migrations. Do not change customer records to make setup pass.

## 8. Backups and routine operation

The installation does not schedule or run backups. The DBA and IT team must arrange regular, access-restricted backups of both:

- SQL Server database `Prism`.
- The full `PRISM_DOCUMENT_ROOT` folder, including its NTFS permissions.

Coordinate the database and file backup times. Keep protected copies off the server and test restoring them in an isolated environment before relying on them. See the technical guide for sample SQL and file-backup commands.

## Troubleshooting

| Problem | First checks |
|---|---|
| Build says Node or pnpm version is wrong | Confirm Node is `24.x` and pnpm is exactly `10.26.1`; ask IT to install the pinned versions. |
| Build cannot download packages | Check the server's approved access to the Git repository and package registry. Do not bypass the frozen lockfile. |
| API service will not start | Check `D:\PRISM\Logs`, all four paths in `PRISM-API.xml`, exact config filenames, service-account permissions, and that both env files are readable. |
| `PRISM_CONFIG_DIR` or env file error | The service XML must point to an absolute external folder. Check files are exactly `database.env` and `application.env`, not `.txt` files. |
| `/api/readyz` returns an error or 503 | Ask IT to check the private SQL network/port and ask the DBA to check the login, database, TLS certificate, and service-account environment. Do not change certificate validation to `true` as a shortcut. |
| Website reports 502 for `/api` | Check `PRISM-API` is running on `127.0.0.1:8080` and IT enabled ARR proxy in IIS. |
| Website route returns 404 | Check the IIS path ends in `artifacts\prism-pre-booking\dist\public` and URL Rewrite is installed. |
| Browser says certificate is not trusted | Ask IT to check the certificate name, expiry, certificate chain, and IIS HTTPS binding. |
| First setup is rejected | Check the token matches the current file, the database has the required migrations, and the login is an active Management (Admin) user. Never send the token to support. |
| Attachment upload or download fails | Check `PRISM_DOCUMENT_ROOT` exists and the service account can modify it. Each file is limited to 8 MiB; each request is limited to 10 files and 20 MiB total file data. |
| SQL is connected but screens or sign-in fail | Readiness only checks SQL connectivity. Ask the DBA to verify migration versions and table permissions. Do not rerun scripts blindly. |

## What has not been tested

Do not treat any of these as production-ready until they pass in the customer's environment:

- The Windows build workflow and build script on an actual Windows Server installation.
- Direct SQL Server connectivity from Windows, including TLS certificate validation and customer login permissions.
- The migration sequence on a clean, representative restored database and on an existing customer's database.
- Windows service installation, permissions, boot start, shutdown, restart, and automatic recovery.
- IIS URL Rewrite, ARR proxying, HTTPS redirects, certificate renewal, and the deployed website.
- First administrator setup against the customer's active Management account and company.
- Communication file upload/download using the actual NTFS service account and configured folder.
- Coordinated SQL-and-file backup, restore, and recovery after failure.
- Load, security, and penetration testing; offline operation and third-party font availability.

The previous workspace checks covered Linux type checks, API tests, and Linux production builds; they do not replace these Windows, SQL Server, IIS, or restore tests. No database migration or customer-data change was made while preparing this guide.
