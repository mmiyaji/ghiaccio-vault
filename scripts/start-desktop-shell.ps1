param(
  [switch]$SkipSync
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$desktopExe = Join-Path $repoRoot "run\ghiaccio-desktop.exe"

function Stop-DesktopProcesses {
  $processes = Get-Process -Name "ghiaccio-desktop" -ErrorAction SilentlyContinue
  foreach ($process in $processes) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
  }
}

Stop-DesktopProcesses

if (-not $SkipSync) {
  & (Join-Path $PSScriptRoot "sync-runtime.ps1")
}

Stop-DesktopProcesses

if (!(Test-Path $desktopExe)) {
  throw "Desktop executable was not found at $desktopExe"
}

Start-Process -FilePath $desktopExe -WorkingDirectory $repoRoot

Write-Host "Desktop started from fixed path:"
Write-Host $desktopExe
