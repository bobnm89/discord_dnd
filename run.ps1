# Ember & Ink local server
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$port = if ($env:EMBERINK_PORT) { [int]$env:EMBERINK_PORT } else { 8765 }
$url = "http://127.0.0.1:$port/"

python -c "import fastapi, uvicorn" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "FastAPI/uvicorn not found. Installing into the current Python..." -ForegroundColor Yellow
    python -m pip install fastapi uvicorn
}

Write-Host ""
Write-Host "  Ember & Ink" -ForegroundColor Yellow
Write-Host "  Campaign console starting at $url" -ForegroundColor Gray
Write-Host "  Press Ctrl+C to stop. Your data lives in data\emberink.db" -ForegroundColor DarkGray
Write-Host ""

# Open the browser once the server is listening (without blocking the server).
Start-Process powershell -WindowStyle Hidden -ArgumentList @(
    "-NoProfile", "-Command",
    "for (`$i=0; `$i -lt 40; `$i++) { try { Invoke-WebRequest -UseBasicParsing '$url' -TimeoutSec 1 | Out-Null; break } catch { Start-Sleep -Milliseconds 250 } }; Start-Process '$url'"
) | Out-Null

$env:EMBERINK_PORT = "$port"
python server/app.py
