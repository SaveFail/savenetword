#!/usr/bin/env bash
#
# actualizar.sh — trae la última versión del repositorio y la instala.
#
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ -d .git ]; then
  echo "Trayendo cambios del repositorio…"
  git pull --ff-only
else
  echo "Esta carpeta no es un clon de git." >&2
  echo "Descarga el ZIP desde https://github.com/SaveFail/savenetword y descomprímelo aquí." >&2
  exit 1
fi

./instalar.sh
echo
echo "Ahora pulsa ↻ en la tarjeta de la extensión dentro de chrome://extensions."
