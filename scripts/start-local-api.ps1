param(
  [string]$BindHost = "127.0.0.1",
  [int]$Port = 43124,
  [switch]$SkipSync
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $repoRoot "run"
$apiExe = Join-Path $runDir "ghiaccio-api.exe"

function Stop-ApiProcesses {
  $apiProcesses = Get-Process | Where-Object { $_.ProcessName -eq "ghiaccio-api" }
  foreach ($apiProcess in $apiProcesses) {
    Stop-Process -Id $apiProcess.Id -Force -ErrorAction SilentlyContinue
  }

  $processIds = @()
  try {
    $processIds += Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -ExpandProperty OwningProcess
  } catch {
  }
  $processIds = $processIds | Select-Object -Unique
  foreach ($processId in $processIds) {
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  }
}

Stop-ApiProcesses

if (-not $SkipSync) {
  & (Join-Path $PSScriptRoot "sync-runtime.ps1")
}

Stop-ApiProcesses

if (!(Test-Path $apiExe)) {
  throw "API executable was not found at $apiExe"
}

Start-Process -FilePath $apiExe -ArgumentList "--host", $BindHost, "--port", "$Port" -WorkingDirectory $repoRoot
Start-Sleep -Seconds 2
Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing | Out-Null

Write-Host "API started from fixed path:"
Write-Host $apiExe
Write-Host "Health: http://127.0.0.1:$Port/health"
