param(
  [string]$ApiBaseUrl = "http://127.0.0.1:43124",
  [string]$BindHost = "127.0.0.1",
  [int]$Port = 1425
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$webDir = Join-Path $repoRoot "apps\web"

$processIds = @()
try {
  $processIds += Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -ExpandProperty OwningProcess
} catch {
}
$processIds = $processIds | Select-Object -Unique
foreach ($processId in $processIds) {
  Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
}

Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "set VITE_API_BASE_URL=$ApiBaseUrl&& cd /d $webDir && node_modules\.bin\vite.cmd --host $BindHost --port $Port --strictPort" -WorkingDirectory $webDir
for ($attempt = 0; $attempt -lt 20; $attempt++) {
  Start-Sleep -Milliseconds 500
  try {
    Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing | Out-Null
    break
  } catch {
    if ($attempt -eq 19) {
      throw
    }
  }
}

Write-Host "Web started:"
Write-Host "http://127.0.0.1:$Port/"
