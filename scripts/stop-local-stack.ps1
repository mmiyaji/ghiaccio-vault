param(
  [int]$ApiPort = 43124,
  [int]$WebPort = 1425
)

$ErrorActionPreference = "Stop"

function Stop-ProcessByPort {
  param([int]$Port)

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

function Stop-ProcessByName {
  param([string]$ProcessName)

  $processes = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue
  foreach ($process in $processes) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
  }
}

Stop-ProcessByName -ProcessName "ghiaccio-api"

Stop-ProcessByPort -Port $ApiPort
Stop-ProcessByPort -Port $WebPort

Write-Host "Stopped local API/Web processes if they were running."
Write-Host "API port: $ApiPort"
Write-Host "Web port: $WebPort"
