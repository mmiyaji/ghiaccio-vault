param(
  [switch]$CleanWebDist = $true,
  [switch]$CleanBundleResources = $true
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$desktopRoot = Join-Path $repoRoot "apps\desktop"
$bundlePrepScript = Join-Path $PSScriptRoot "prepare-desktop-bundle-resources.ps1"

Write-Host "Preparing clean desktop bundle resources for installer build..."
& $bundlePrepScript -Configuration release -CleanWebDist:$CleanWebDist -CleanBundleResources:$CleanBundleResources
if ($LASTEXITCODE -ne 0) {
  throw "Desktop bundle resource preparation failed with exit code $LASTEXITCODE"
}

Push-Location $desktopRoot
try {
  Write-Host "Building desktop installers..."
  & pnpm.cmd tauri build
  if ($LASTEXITCODE -ne 0) {
    throw "Desktop installer build failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}

Write-Host "Installer build completed:"
Write-Host "  MSI : $(Join-Path $repoRoot 'target\release\bundle\msi\Ghiaccio Vault_0.1.0_x64_en-US.msi')"
Write-Host "  NSIS: $(Join-Path $repoRoot 'target\release\bundle\nsis\Ghiaccio Vault_0.1.0_x64-setup.exe')"
