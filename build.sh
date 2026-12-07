#!/usr/bin/env bash
# Empaqueta la extensión en dist/savenetword-<versión>.zip
set -euo pipefail
cd "$(dirname "$0")"

VER=$(python3 -c "import json;print(json.load(open('extension/manifest.json'))['version'])")
OUT="dist/savenetword-${VER}.zip"
mkdir -p dist
rm -f "$OUT"

cd extension
zip -r -q "../$OUT" . \
  -x "sidepanel/_harness*.html" \
  -x "**/.DS_Store" \
  -x "**/__pycache__/*"
cd ..

echo "listo: $OUT ($(du -h "$OUT" | cut -f1))"
unzip -l "$OUT" | tail -3
