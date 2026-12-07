#!/usr/bin/env bash
#
# instalar.sh — deja SaveNetWord lista para cargar en Chrome sin pasar por la
# Chrome Web Store.
#
# Copia la extensión a una ruta fija (~/.local/share/savenetword/extension) para
# que puedas mover o borrar la carpeta del proyecto sin romper la instalación,
# y para que las actualizaciones conserven el historial y los ajustes.
#
#   ./instalar.sh           instala o actualiza
#   ./instalar.sh --abrir   además abre Chrome en chrome://extensions
#
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ORIGEN="$RAIZ/extension"
DESTINO_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/savenetword"
DESTINO="$DESTINO_DIR/extension"

if [ ! -f "$ORIGEN/manifest.json" ]; then
  echo "No encuentro $ORIGEN/manifest.json. Ejecuta este script desde la carpeta del proyecto." >&2
  exit 1
fi

mkdir -p "$DESTINO_DIR"
rsync -a --delete "$ORIGEN/" "$DESTINO/"
echo "Extensión copiada a: $DESTINO"

ID=$(python3 - "$DESTINO/manifest.json" <<'PY'
import base64, hashlib, json, sys
m = json.load(open(sys.argv[1], encoding='utf-8'))
der = base64.b64decode(m['key'])
h = hashlib.sha256(der).hexdigest()[:32]
print(''.join(chr(ord('a') + int(c, 16)) for c in h))
PY
)

cat <<TXT

────────────────────────────────────────────────────────────
  Últimos dos pasos, en Chrome
────────────────────────────────────────────────────────────

  1. Abre  chrome://extensions
  2. Activa «Modo de desarrollador» (arriba a la derecha)
  3. Pulsa «Cargar descomprimida» y elige esta carpeta:

       $DESTINO

     (selecciona la carpeta, no un archivo)

  Identificador fijo de esta instalación: $ID
  Guárdalo: es el que aparece en chrome://extensions y en los ajustes.

  Después: abre https://web.whatsapp.com, entra con tu cuenta y pulsa el
  icono de SaveNetWord. Si el panel dice «recarga la pestaña», pulsa ↻ una vez.

  Para ACTUALIZAR más adelante: vuelve a ejecutar este script y pulsa el
  botón ↻ de la tarjeta de la extensión en chrome://extensions. No hace falta
  volver a cargarla: la ruta y el identificador no cambian.
────────────────────────────────────────────────────────────

TXT

if [ "${1:-}" = "--abrir" ]; then
  google-chrome --new-window "chrome://extensions/" >/dev/null 2>&1 &
fi
