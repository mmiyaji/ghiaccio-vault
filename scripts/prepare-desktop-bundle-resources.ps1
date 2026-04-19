param()

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$desktopTauriRoot = Join-Path $repoRoot "apps\desktop\src-tauri"
$bundleRoot = Join-Path $desktopTauriRoot "bundle-resources"
$apiSource = Join-Path $repoRoot "run\ghiaccio-api.exe"
$webProjectRoot = Join-Path $repoRoot "apps\web"
$webDistSource = Join-Path $repoRoot "apps\web\dist"
$apiTargetDir = Join-Path $bundleRoot "api"
$webTargetDir = Join-Path $bundleRoot "web"
$webTargetDist = Join-Path $webTargetDir "dist"

if (!(Test-Path $apiSource)) {
  throw "API executable was not found at $apiSource"
}

Write-Host "Building apps/web for desktop bundle..."
& pnpm.cmd --dir $webProjectRoot build
if ($LASTEXITCODE -ne 0) {
  throw "apps/web build failed with exit code $LASTEXITCODE"
}

if (!(Test-Path $webDistSource)) {
  throw "Web dist was not found at $webDistSource after build."
}

New-Item -ItemType Directory -Force -Path $apiTargetDir | Out-Null
New-Item -ItemType Directory -Force -Path $webTargetDir | Out-Null

Copy-Item -LiteralPath $apiSource -Destination (Join-Path $apiTargetDir "ghiaccio-api.exe") -Force

if (Test-Path $webTargetDist) {
  Remove-Item -LiteralPath $webTargetDist -Recurse -Force
}
Copy-Item -LiteralPath $webDistSource -Destination $webTargetDist -Recurse -Force

Write-Host "Prepared desktop bundle resources:"
Write-Host "  API: $apiTargetDir"
Write-Host "  Web: $webTargetDist"
