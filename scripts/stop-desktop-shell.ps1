$ErrorActionPreference = "Stop"

$processes = Get-Process -Name "ghiaccio-desktop" -ErrorAction SilentlyContinue
foreach ($process in $processes) {
  Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
}

Write-Host "Stopped desktop shell processes if they were running."
