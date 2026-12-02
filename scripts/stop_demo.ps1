$ErrorActionPreference = "Stop"

$processFile = Join-Path $env:TEMP "smart-child-health-monitor-demo-pids.json"
if (-not (Test-Path $processFile)) {
    Write-Host "No demo process file found; no demo servers were stopped."
    exit 0
}

$processIds = @(Get-Content -Path $processFile -Raw | ConvertFrom-Json)
foreach ($processId in $processIds) {
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
        Stop-Process -Id $processId
    }
}
Remove-Item -Path $processFile
Write-Host "Demo backend and web app stopped."
