param(
  [string]$Configuration = "debug"
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if (Test-Path $cargoBin) {
  $env:PATH = "$cargoBin;$env:PATH"
}

$runDir = Join-Path $repoRoot "run"
New-Item -ItemType Directory -Force -Path $runDir | Out-Null

Push-Location $repoRoot
try {
  & pnpm.cmd --dir apps/desktop build
  cargo build -p ghiaccio-api
  cargo build -p ghiaccio-desktop

  $sourceDir = Join-Path $repoRoot "target\$Configuration"
  $apiSource = Join-Path $sourceDir "ghiaccio-api.exe"
  $desktopSource = Join-Path $sourceDir "ghiaccio-desktop.exe"
  $apiDest = Join-Path $runDir "ghiaccio-api.exe"
  $desktopDest = Join-Path $runDir "ghiaccio-desktop.exe"

  if (!(Test-Path $apiSource)) {
    throw "API executable was not found at $apiSource"
  }
  if (!(Test-Path $desktopSource)) {
    throw "Desktop worker executable was not found at $desktopSource"
  }

  Copy-Item -LiteralPath $apiSource -Destination $apiDest -Force
  Copy-Item -LiteralPath $desktopSource -Destination $desktopDest -Force

  Write-Host "Synchronized runtime executables to $runDir"
  Write-Host "API: $apiDest"
  Write-Host "Worker: $desktopDest"
} finally {
  Pop-Location
}
