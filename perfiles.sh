#!/usr/bin/env bash
#
# perfiles.sh — varias cuentas de WhatsApp en paralelo, cada una en su propio
# perfil de Chrome.
#
#   ./perfiles.sh crear 3     crea los perfiles 1..3
#   ./perfiles.sh abrir 2     abre el perfil 2 en WhatsApp Web
#   ./perfiles.sh estado      dice qué hay y qué le falta a cada perfil
#   ./perfiles.sh borrar 2    borra el perfil 2 (pide confirmación)
#
# Un perfil de Chrome guarda su propia sesión de WhatsApp: son cuentas
# distintas de verdad, no pestañas. Cada perfil necesita cargar la extensión
# una vez (tres clics); el script no puede hacerlo por ti porque Chrome ya no
# acepta extensiones por línea de comandos.
#
set -euo pipefail

BASE="${XDG_DATA_HOME:-$HOME/.local/share}/savenetword"
PERFILES="$BASE/perfiles"
EXT="$BASE/extension"
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

orden="${1:-}"
n="${2:-}"

uso() {
  cat <<TXT
Uso: ./perfiles.sh <crear|abrir|estado|borrar> [número]

  crear 3     crea los perfiles 1, 2 y 3
  abrir 2     abre el perfil 2 en WhatsApp Web
  estado      qué perfiles existen y si ya tienen la extensión y la sesión
  borrar 2    elimina el perfil 2 (cierra Chrome antes)
TXT
}

existe_extension() {
  [ -f "$EXT/manifest.json" ]
}

crear() {
  local cuantos="${1:-2}"
  if ! existe_extension; then
    echo "Primero instala la extensión:  ./instalar.sh" >&2
    exit 1
  fi
  mkdir -p "$PERFILES"
  for i in $(seq 1 "$cuantos"); do
    local dir="$PERFILES/cuenta-$i"
    mkdir -p "$dir"
    cat > "$dir/LEEME.txt" <<TXT
Perfil de Chrome para la cuenta $i de SaveNetWord.

Primera vez, en este perfil:
  1. abre chrome://extensions
  2. activa «Modo de desarrollador»
  3. «Cargar descomprimida» → $EXT
  4. abre https://web.whatsapp.com y entra con la cuenta $i

A partir de ahí, este perfil queda con su sesión y su historial propios.
Para abrirlo:  ./perfiles.sh abrir $i
TXT
    echo "  creado: $dir"
  done
  echo
  echo "Para empezar:  ./perfiles.sh abrir 1"
}

abrir() {
  local i="$1"
  local dir="$PERFILES/cuenta-$i"
  if [ ! -d "$dir" ]; then
    echo "No existe el perfil $i. Créalo antes:  ./perfiles.sh crear $i" >&2
    exit 1
  fi
  google-chrome --user-data-dir="$dir" --no-first-run --no-default-browser-check \
    --new-window "https://web.whatsapp.com/" >/dev/null 2>&1 &
  echo "Abriendo el perfil $i…"
}

estado() {
  if [ ! -d "$PERFILES" ]; then
    echo "Todavía no hay perfiles.  ./perfiles.sh crear 3"
    return
  fi
  printf '%-10s %-14s %-16s %s\n' PERFIL EXTENSIÓN SESIÓN DATOS
  for dir in "$PERFILES"/cuenta-*; do
    [ -d "$dir" ] || continue
    local nombre ext sesion datos
    nombre=$(basename "$dir" | sed 's/cuenta-//')
    ext="falta"
    if grep -q '"wasend' "$dir/Default/Preferences" 2>/dev/null || compgen -G "$dir/Default/Extensions/*" >/dev/null 2>&1; then
      ext="cargada"
    fi
    sesion="sin entrar"
    if compgen -G "$dir/Default/Service Worker/CacheStorage/*" >/dev/null 2>&1 ||
       grep -q 'last-wid' "$dir/Default/Local Storage/leveldb/"* 2>/dev/null; then
      sesion="posible"
    fi
    datos=$(du -sh "$dir" 2>/dev/null | cut -f1)
    printf '%-10s %-14s %-16s %s\n' "$nombre" "$ext" "$sesion" "$datos"
  done
  echo
  echo "Recuerda: cada cuenta necesita su propio cupo diario."
}

borrar() {
  local i="$1"
  local dir="$PERFILES/cuenta-$i"
  if [ ! -d "$dir" ]; then
    echo "No existe el perfil $i." >&2
    exit 1
  fi
  read -r -p "¿Borrar el perfil $i y su sesión de WhatsApp? [s/N] " r
  case "$r" in
    s|S|si|sí) rm -rf "$dir" && echo "borrado" ;;
    *) echo "cancelado" ;;
  esac
}

case "$orden" in
  crear) crear "${n:-2}" ;;
  abrir) [ -n "$n" ] || { uso; exit 1; }; abrir "$n" ;;
  estado) estado ;;
  borrar) [ -n "$n" ] || { uso; exit 1; }; borrar "$n" ;;
  *) uso; exit 1 ;;
esac
