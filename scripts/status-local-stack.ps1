param(
  [int]$ApiPort = 43124,
  [int]$WebPort = 1425
)

$ErrorActionPreference = "Stop"

function Get-PortProcessInfo {
  param([int]$Port)

  try {
    $connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop
  } catch {
    return @()
  }

  $infos = @()
  foreach ($connection in $connections) {
    try {
      $process = Get-Process -Id $connection.OwningProcess -ErrorAction Stop
      $infos += [PSCustomObject]@{
        Port = $Port
        ProcessName = $process.ProcessName
        Id = $process.Id
      }
    } catch {
    }
  }

  return $infos
}

$apiInfo = Get-PortProcessInfo -Port $ApiPort
$webInfo = Get-PortProcessInfo -Port $WebPort

Write-Host "API listeners:"
if ($apiInfo.Count -eq 0) {
  Write-Host "  none"
} else {
  $apiInfo | Format-Table -AutoSize
}

Write-Host "Web listeners:"
if ($webInfo.Count -eq 0) {
  Write-Host "  none"
} else {
  $webInfo | Format-Table -AutoSize
}
