#!/usr/bin/env bash
#
# actualizar-extension.sh — baja la última release y la deja escrita en disco.
# Lo llama el temporizador de systemd (ver autoactualizar.sh). No abre Chrome:
# la extensión se recarga sola cuando ve el aviso en _update.json.
#
# Variables para probar:
#   SAVENETWORD_DEST=/ruta   instala en otro sitio
#
set -euo pipefail

REPO="SaveFail/savenetword"
DEST="${SAVENETWORD_DEST:-${XDG_DATA_HOME:-$HOME/.local/share}/savenetword/extension}"
BASE="$(dirname "$DEST")"
LOG="$BASE/updater.log"

mkdir -p "$BASE"

log() {
  printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M')" "$*" >>"$LOG"
  # el registro no crece sin freno
  if [ "$(wc -l <"$LOG")" -gt 400 ]; then tail -n 200 "$LOG" >"$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
}

leer_version() {
  python3 - "$1" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['version'])
PY
}

[ -f "$DEST/manifest.json" ] || { log "no hay instalación en $DEST; nada que hacer"; exit 0; }

LOCAL=$(leer_version "$DEST/manifest.json")

# La API de releases no pasa por caché; raw.githubusercontent puede servir una
# copia vieja durante varios minutos después de publicar.
REMOTE=$(curl -fsSL --max-time 25 "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null \
  | python3 -c "import json,sys; print(json.load(sys.stdin).get('tag_name','').lstrip('v'))" 2>/dev/null || true)

if [ -z "$REMOTE" ]; then
  REMOTE=$(curl -fsSL --max-time 25 "https://raw.githubusercontent.com/$REPO/main/version.json" 2>/dev/null \
    | python3 -c "import json,sys; print(json.load(sys.stdin).get('version',''))" 2>/dev/null || true)
fi

if [ -z "$REMOTE" ]; then
  log "sin conexión con el repositorio; se reintenta luego"
  exit 0
fi

# compara 1.0.2 > 1.0.10 correctamente
mas_nueva() {
  python3 - "$1" "$2" <<'PY'
import sys
def p(v): return [int(x) for x in v.replace('v','').split('.') if x.isdigit()]
a, b = p(sys.argv[1]), p(sys.argv[2])
sys.exit(0 if a > b else 1)
PY
}

if ! mas_nueva "$REMOTE" "$LOCAL"; then
  exit 0
fi

log "hay versión nueva: $LOCAL → $REMOTE"

URL="https://github.com/$REPO/releases/download/v$REMOTE/savenetword-$REMOTE.zip"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if ! curl -fsSL --max-time 180 "$URL" -o "$TMP/paquete.zip"; then
  log "no se pudo descargar $URL"
  exit 1
fi

if ! unzip -q "$TMP/paquete.zip" -d "$TMP/x"; then
  log "el paquete llegó dañado"
  exit 1
fi

if [ ! -f "$TMP/x/manifest.json" ]; then
  log "el paquete no trae manifest.json"
  exit 1
fi

# la clave tiene que ser la misma o Chrome vería otra extensión
if ! cmp -s <(python3 -c "import json;print(json.load(open('$TMP/x/manifest.json'))['key'])") \
            <(python3 -c "import json;print(json.load(open('$DEST/manifest.json'))['key'])"); then
  log "el paquete trae otra clave; se aborta para no duplicar la extensión"
  exit 1
fi

rsync -a --delete "$TMP/x/" "$DEST/"

# aviso para que la extensión se recargue sola
printf '{"version":"%s","at":"%s"}\n' "$REMOTE" "$(date -Iseconds)" >"$DEST/_update.json"

log "instalada $REMOTE en $DEST"
