$ErrorActionPreference = "Stop"

$desktopInfo = Get-Process -Name "ghiaccio-desktop" -ErrorAction SilentlyContinue |
  Select-Object ProcessName, Id, StartTime

Write-Host "Desktop processes:"
if ($desktopInfo.Count -eq 0) {
  Write-Host "  none"
} else {
  $desktopInfo | Format-Table -AutoSize
}
