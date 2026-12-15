[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [string]$RepositoryRoot = ""
)

$ErrorActionPreference = 'Stop'
if (-not $RepositoryRoot) {
  $RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}
$RepositoryRoot = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
$ZipPath = "$OutputDirectory.zip"
if ((Test-Path -LiteralPath $OutputDirectory) -or (Test-Path -LiteralPath $ZipPath)) {
  throw 'The output folder or ZIP already exists. Choose a new output name.'
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue) -or -not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 24 and pnpm 10.26.1 are required on the build server.'
}
if ([int]((node --version).TrimStart('v').Split('.')[0]) -ne 24 -or (pnpm --version) -ne '10.26.1') {
  throw 'The release must be packaged with Node.js 24 and pnpm 10.26.1.'
}

$TemporaryName = ".prism-deploy-" + [Guid]::NewGuid().ToString('N')
$TemporaryRoot = Join-Path $RepositoryRoot $TemporaryName
if (Test-Path -LiteralPath $TemporaryRoot) {
  throw 'The temporary staging folder already exists; run the command again.'
}
Push-Location $RepositoryRoot
try {
  # Hoisting creates ordinary runtime directories instead of pnpm's usual links,
  # which Windows ZIP tools cannot reliably preserve.
  # A relative destination on the same drive avoids pnpm resolving a Windows
  # C: temporary path underneath a repository on a different drive.
  & pnpm --filter '@workspace/api-server' --prod --config.node-linker=hoisted deploy --legacy ".\$TemporaryName"
  if ($LASTEXITCODE -ne 0) { throw "Dependency packaging failed with exit code $LASTEXITCODE." }
  & node (Join-Path $RepositoryRoot 'scripts\windows\assemble-release.mjs') $TemporaryRoot $OutputDirectory
  if ($LASTEXITCODE -ne 0) { throw "Release assembly failed with exit code $LASTEXITCODE." }
  Compress-Archive -Path (Join-Path $OutputDirectory '*') -DestinationPath $ZipPath -CompressionLevel Optimal
  Write-Host "Release folder: $OutputDirectory"
  Write-Host "Release ZIP: $ZipPath"
  Write-Host 'This release still requires a clean Windows Server test and DBA-reviewed migrations.'
}
finally {
  Pop-Location
  if (Test-Path -LiteralPath $TemporaryRoot) { Remove-Item -LiteralPath $TemporaryRoot -Recurse -Force }
}
