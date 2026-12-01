#!/usr/bin/env sh
# Save events, approvals, profiles and past proceedings to a dated archive here.
set -eu
cd "$(dirname "$0")"
file="qr-laser-tag-data-$(date +%Y%m%d-%H%M).tgz"
docker run --rm -v qr-laser-tag_game_data:/data:ro -v "$PWD":/backup busybox tar czf "/backup/$file" -C /data .
echo "Saved $file"
