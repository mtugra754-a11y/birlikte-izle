# Birlikte Izle - sunucuyu ve Cloudflare tunelini baslatir.
# Kullanim:  powershell -ExecutionPolicy Bypass -File .\start.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$ProgressPreference = "SilentlyContinue"

Write-Host "Birlikte Izle baslatiliyor..." -ForegroundColor Magenta

# 1) Python ortami / sunucu -------------------------------------------------
if (-not (Test-Path "$root\.venv\Scripts\python.exe")) {
    Write-Host "Python ortami yok, olusturuluyor (uv)..." -ForegroundColor Yellow
    uv venv
    uv pip install -r requirements.txt
}

$serverUp = $false
try {
    Invoke-RestMethod "http://127.0.0.1:8000/healthz" -TimeoutSec 2 | Out-Null
    $serverUp = $true
} catch {}

if (-not $serverUp) {
    Start-Process -FilePath "$root\.venv\Scripts\python.exe" `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
        -WorkingDirectory $root -WindowStyle Hidden

    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            Invoke-RestMethod "http://127.0.0.1:8000/healthz" -TimeoutSec 2 | Out-Null
            $serverUp = $true
            break
        } catch {}
    }
}

if (-not $serverUp) {
    Write-Host "Sunucu baslatilamadi. .venv ve requirements.txt kontrol et." -ForegroundColor Red
    exit 1
}
Write-Host "Sunucu hazir: http://localhost:8000" -ForegroundColor Green

# 2) cloudflared ------------------------------------------------------------
if (-not (Test-Path "$root\cloudflared.exe")) {
    Write-Host "cloudflared indiriliyor..." -ForegroundColor Yellow
    Invoke-WebRequest `
        -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" `
        -OutFile "$root\cloudflared.exe" -UseBasicParsing
}

$tunnelRunning = Get-Process cloudflared -ErrorAction SilentlyContinue
if (-not $tunnelRunning) {
    Remove-Item "$root\cloudflared.log" -ErrorAction SilentlyContinue
    Start-Process -FilePath "$root\cloudflared.exe" `
        -ArgumentList "tunnel", "--url", "http://localhost:8000", "--logfile", "$root\cloudflared.log", "--no-autoupdate" `
        -WorkingDirectory $root -WindowStyle Hidden
}

$url = $null
for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path "$root\cloudflared.log") {
        $match = Select-String -Path "$root\cloudflared.log" `
            -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" -AllMatches |
            Select-Object -First 1
        if ($match) {
            $url = $match.Matches[0].Value
            break
        }
    }
}

if (-not $url) {
    Write-Host "Tunel linki alinamadi. cloudflared.log dosyasini kontrol et." -ForegroundColor Red
    exit 1
}

$url | Set-Content "$root\link.txt" -Encoding ascii
Set-Clipboard $url

Write-Host ""
Write-Host "  HAZIR! Asagidaki linki tarayicinda ac ve oda olustur:" -ForegroundColor Magenta
Write-Host "  $url" -ForegroundColor Green
Write-Host ""
Write-Host "  (Link panoya da kopyalandi, link.txt dosyasina da yazildi.)" -ForegroundColor DarkGray
Write-Host "  Bu pencereyi kapatabilirsin; sunucu arka planda calisir." -ForegroundColor DarkGray
Write-Host "  Durdurmak icin: .\stop.ps1" -ForegroundColor DarkGray
