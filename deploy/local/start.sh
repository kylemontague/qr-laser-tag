#!/usr/bin/env sh
# Start QR Laser Tag on this computer for testing from phones on the same Wi-Fi.
set -eu
cd "$(dirname "$0")"

# This computer's address on the local network
if [ -n "${LAN_HOST:-}" ]; then
  ip="$LAN_HOST"
elif command -v ipconfig >/dev/null 2>&1 && ipconfig getifaddr en0 >/dev/null 2>&1; then
  ip="$(ipconfig getifaddr en0 || ipconfig getifaddr en1)"   # macOS
else
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"          # Linux
fi
if [ -z "$ip" ]; then
  echo "Couldn't find this computer's network address. Run: LAN_HOST=192.168.x.y ./start.sh"
  exit 1
fi

[ -f .env ] || printf "ADMIN_TOKEN=local\n" > .env
grep -v '^LAN_HOST=' .env > .env.tmp || true
printf "LAN_HOST=%s\n" "$ip" >> .env.tmp && mv .env.tmp .env

docker compose up -d --build
token="$(grep '^ADMIN_TOKEN=' .env | cut -d= -f2)"
cat <<INFO

QR Laser Tag is running for this Wi-Fi network.

  On this computer      https://localhost:8443/try
  On phones             https://$ip:8443/try
  Referee console       https://$ip:8443/admin   (token: $token)
  Phone certificate     http://$ip:8081/root.crt   (install once, see LOCAL.md)
  App server address    wss://$ip:8443/ws   or, without the certificate, ws://$ip:8080/ws

Stop with: docker compose -f deploy/local/docker-compose.yml down
INFO
