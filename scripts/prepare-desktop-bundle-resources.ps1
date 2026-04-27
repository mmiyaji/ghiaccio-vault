param(
  [ValidateSet("debug", "release")]
  [string]$Configuration = "release",
  [switch]$CleanWebDist,
  [switch]$CleanBundleResources,
  [switch]$SkipWebBuild,
  [switch]$SkipRustBuild
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if (Test-Path $cargoBin) {
  $env:PATH = "$cargoBin;$env:PATH"
}

$desktopTauriRoot = Join-Path $repoRoot "apps\desktop\src-tauri"
$bundleRoot = Join-Path $desktopTauriRoot "bundle-resources"
$webProjectRoot = Join-Path $repoRoot "apps\web"
$webDistSource = Join-Path $repoRoot "apps\web\dist"
$apiTargetDir = Join-Path $bundleRoot "api"
$webTargetDir = Join-Path $bundleRoot "web"
$webTargetDist = Join-Path $webTargetDir "dist"
$targetDir = Join-Path $repoRoot "target\$Configuration"
$apiSource = Join-Path $targetDir "ghiaccio-api.exe"
$desktopWorkerSource = Join-Path $targetDir "ghiaccio-desktop.exe"
$cargoArgs = @()
if ($Configuration -eq "release") {
  $cargoArgs += "--release"
}

if ($CleanWebDist) {
  if (Test-Path $webDistSource) {
    Remove-Item -LiteralPath $webDistSource -Recurse -Force
  }
  if (Test-Path $webTargetDist) {
    Remove-Item -LiteralPath $webTargetDist -Recurse -Force
  }
}

if ($CleanBundleResources -and (Test-Path $bundleRoot)) {
  Remove-Item -LiteralPath $bundleRoot -Recurse -Force
}

New-Item -ItemType Directory -Force -Path $bundleRoot | Out-Null

if (-not $SkipWebBuild) {
  Write-Host "Building apps/web for desktop bundle..."
  & pnpm.cmd --dir $webProjectRoot build
  if ($LASTEXITCODE -ne 0) {
    throw "apps/web build failed with exit code $LASTEXITCODE"
  }
}

if (-not $SkipRustBuild) {
  Push-Location $repoRoot
  try {
    Write-Host "Building release API and desktop worker binaries..."
    & cargo build -p ghiaccio-api @cargoArgs
    if ($LASTEXITCODE -ne 0) {
      throw "ghiaccio-api build failed with exit code $LASTEXITCODE"
    }
    & cargo build -p ghiaccio-desktop @cargoArgs
    if ($LASTEXITCODE -ne 0) {
      throw "ghiaccio-desktop build failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

if (!(Test-Path $webDistSource)) {
  throw "Web dist was not found at $webDistSource after build."
}
if (!(Test-Path $apiSource)) {
  throw "API executable was not found at $apiSource"
}
if (!(Test-Path $desktopWorkerSource)) {
  throw "Desktop worker executable was not found at $desktopWorkerSource"
}

New-Item -ItemType Directory -Force -Path $apiTargetDir | Out-Null
New-Item -ItemType Directory -Force -Path $webTargetDir | Out-Null

Copy-Item -LiteralPath $apiSource -Destination (Join-Path $apiTargetDir "ghiaccio-api.exe") -Force
Copy-Item -LiteralPath $desktopWorkerSource -Destination (Join-Path $apiTargetDir "ghiaccio-desktop.exe") -Force

if (Test-Path $webTargetDist) {
  Remove-Item -LiteralPath $webTargetDist -Recurse -Force
}
Copy-Item -LiteralPath $webDistSource -Destination $webTargetDist -Recurse -Force

Write-Host "Prepared desktop bundle resources:"
Write-Host "  API: $apiTargetDir"
Write-Host "  Desktop worker: $(Join-Path $apiTargetDir 'ghiaccio-desktop.exe')"
Write-Host "  Web: $webTargetDist"
