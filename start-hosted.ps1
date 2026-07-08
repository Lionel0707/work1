$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

Set-Location $ProjectRoot

Write-Host "Starting production app..." -ForegroundColor Cyan
docker compose -f docker-compose.prod.yml up -d

Write-Host "Starting public tunnel..." -ForegroundColor Cyan
docker rm -f expense-approval-tunnel 2>$null | Out-Null
docker run -d --name expense-approval-tunnel cloudflare/cloudflared:latest tunnel --url http://host.docker.internal:8080 | Out-Null

$publicUrl = $null
for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Seconds 1
    $logs = docker logs expense-approval-tunnel 2>&1 | Out-String
    if ($logs -match "https://[a-z0-9-]+\.trycloudflare\.com") {
        $publicUrl = $Matches[0]
        break
    }
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Green
Write-Host " APP IS LIVE" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host ""
Write-Host " Public link:" -ForegroundColor Yellow
if ($publicUrl) {
    Write-Host " $publicUrl" -ForegroundColor White
} else {
    Write-Host " Tunnel is still starting. Run this to get the link:" -ForegroundColor Yellow
    Write-Host ' docker logs expense-approval-tunnel | findstr trycloudflare.com' -ForegroundColor White
}
Write-Host ""
Write-Host " Local link:" -ForegroundColor Yellow
Write-Host " http://localhost:8080" -ForegroundColor White
Write-Host ""
