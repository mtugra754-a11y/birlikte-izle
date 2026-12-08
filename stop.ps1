# Birlikte Izle - sunucuyu ve tuneli durdurur.
# Kullanim:  powershell -ExecutionPolicy Bypass -File .\stop.ps1

$ErrorActionPreference = "SilentlyContinue"

Get-Process cloudflared | Stop-Process -Force

Get-NetTCPConnection -LocalPort 8000 -State Listen | ForEach-Object {
    $proc = Get-Process -Id $_.OwningProcess
    if ($proc -and $proc.ProcessName -like "python*") {
        Stop-Process -Id $proc.Id -Force
    }
}

Write-Host "Birlikte Izle durduruldu." -ForegroundColor Magenta
