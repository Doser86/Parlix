#!/usr/bin/env bash
# Regenerates PNG icons from the SVG sources. Requires rsvg-convert (librsvg2-bin).
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p build/icons assets
for size in 16 24 32 48 64 128 256 512; do
  rsvg-convert -w "$size" -h "$size" build/icon.svg -o "build/icons/${size}x${size}.png"
done
rsvg-convert -w 1024 -h 1024 build/icon.svg -o build/icon.png

# Tray icons (normal and with unread dot), plus window icon
rsvg-convert -w 32 -h 32 build/icon.svg -o assets/tray.png
rsvg-convert -w 64 -h 64 build/icon.svg -o assets/tray@2x.png
rsvg-convert -w 32 -h 32 build/tray-unread.svg -o assets/tray-unread.png
rsvg-convert -w 64 -h 64 build/tray-unread.svg -o assets/tray-unread@2x.png
rsvg-convert -w 256 -h 256 build/icon.svg -o assets/icon.png
echo "Icons generated."
