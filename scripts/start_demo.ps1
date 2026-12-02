$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$appDirectory = Join-Path $projectRoot "app"
$processFile = Join-Path $env:TEMP "smart-child-health-monitor-demo-pids.json"
$python = (& python -c "import sys; print(sys.executable)").Trim()
if (-not (Test-Path -LiteralPath $python)) {
    throw "Could not resolve the active Python executable."
}

if (Test-Path $processFile) {
    throw "A demo process file already exists. Run scripts/stop_demo.ps1 first."
}

$env:COOLDOWN_MINUTES = "0"
$processIds = @()

try {
    $backend = Start-Process -FilePath $python `
        -ArgumentList "-m uvicorn backend.main:app --port 8001" `
        -WorkingDirectory $projectRoot -PassThru
    $processIds += $backend.Id

    $web = Start-Process -FilePath $python `
        -ArgumentList "-m http.server 8000" `
        -WorkingDirectory $appDirectory -PassThru
    $processIds += $web.Id

    $deadline = (Get-Date).AddSeconds(60)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-RestMethod -Uri "http://127.0.0.1:8001/health" -TimeoutSec 2
            if ($response.status -eq "ok") {
                $healthy = $true
                break
            }
        } catch {
            Start-Sleep -Seconds 1
        }
    }

    if (-not $healthy) {
        throw "Backend did not become healthy within 60 seconds."
    }

    ConvertTo-Json -InputObject $processIds | Set-Content -Path $processFile
    Start-Process "http://localhost:8000/dashboard.html"
    Write-Host "Demo backend and web app are running. Use scripts/stop_demo.ps1 to stop them."
} catch {
    foreach ($processId in $processIds) {
        if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
            Stop-Process -Id $processId
        }
    }
    throw
}
