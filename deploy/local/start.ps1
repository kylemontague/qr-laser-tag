# Start QR Laser Tag on this computer for testing from phones on the same Wi-Fi (Windows).
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$ip = $env:LAN_HOST
if (-not $ip) {
  $ip = (Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Wireless|Ethernet' -and $_.PrefixOrigin -in 'Dhcp','Manual' -and $_.IPAddress -notlike '169.254*' } |
    Select-Object -First 1).IPAddress
}
if (-not $ip) { Write-Error "Couldn't find this computer's network address. Set LAN_HOST, e.g. `$env:LAN_HOST='192.168.1.20'"; exit 1 }

if (-not (Test-Path .env)) { "ADMIN_TOKEN=local" | Out-File -Encoding ascii .env }
$lines = Get-Content .env | Where-Object { $_ -notmatch '^LAN_HOST=' }
$lines + "LAN_HOST=$ip" | Out-File -Encoding ascii .env

docker compose up -d --build
$token = ((Get-Content .env | Where-Object { $_ -match '^ADMIN_TOKEN=' }) -split '=', 2)[1]
Write-Host ""
Write-Host "QR Laser Tag is running for this Wi-Fi network."
Write-Host ""
Write-Host "  On this computer      https://localhost:8443/try"
Write-Host "  On phones             https://${ip}:8443/try"
Write-Host "  Referee console       https://${ip}:8443/admin   (token: $token)"
Write-Host "  Phone certificate     http://${ip}:8081/root.crt   (install once, see LOCAL.md)"
Write-Host "  App server address    wss://${ip}:8443/ws   or, without the certificate, ws://${ip}:8080/ws"
