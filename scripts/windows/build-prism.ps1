[CmdletBinding()]
param(
  [string]$RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

$ErrorActionPreference = 'Stop'

function Invoke-Pnpm {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
  & pnpm @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "pnpm $($Arguments -join ' ') failed with exit code $LASTEXITCODE."
  }
}

Push-Location $RepositoryRoot
try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 24 is required. Install the supported Node.js release and reopen PowerShell.'
  }
  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    throw 'pnpm 10.26.1 is required. Enable Corepack or install the pinned pnpm version.'
  }

  $nodeMajor = [int]((node --version).TrimStart('v').Split('.')[0])
  if ($nodeMajor -ne 24) {
    throw "This release targets Node.js 24; found $nodeMajor."
  }
  if ((pnpm --version) -ne '10.26.1') {
    throw "This release targets pnpm 10.26.1; run 'corepack prepare pnpm@10.26.1 --activate' and retry."
  }

  Invoke-Pnpm install --frozen-lockfile
  Invoke-Pnpm run typecheck:libs
  Invoke-Pnpm --filter @workspace/api-server run typecheck
  Invoke-Pnpm --filter @workspace/prism-pre-booking run typecheck
  Invoke-Pnpm --filter @workspace/api-server run test
  Invoke-Pnpm --filter @workspace/api-server run build

  $env:NODE_ENV = 'production'
  $env:PORT = '5173'
  $env:BASE_PATH = '/'
  Invoke-Pnpm --filter @workspace/prism-pre-booking run build

  $apiOutput = Join-Path $RepositoryRoot 'artifacts\api-server\dist\index.mjs'
  $webOutput = Join-Path $RepositoryRoot 'artifacts\prism-pre-booking\dist\public\index.html'
  if (-not (Test-Path $apiOutput) -or -not (Test-Path $webOutput)) {
    throw 'Build commands finished but expected API or frontend output is missing.'
  }

  Write-Host 'PRISM build and checks completed. No database migrations were run.'
}
finally {
  Pop-Location
}
