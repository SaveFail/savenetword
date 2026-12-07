#!/usr/bin/env bash
#
# autoactualizar.sh — activa la actualización automática de la extensión.
#
#   ./autoactualizar.sh activar      revisa cada 15 min y actualiza solo
#   ./autoactualizar.sh desactivar   deja de revisar
#   ./autoactualizar.sh estado       qué hay montado y qué dice el registro
#   ./autoactualizar.sh ahora        fuerza una pasada ahora mismo
#
# Lo que hace: un temporizador de systemd (de tu usuario, sin root) ejecuta
# updater/actualizar-extension.sh cada 15 minutos. Si hay versión nueva, la
# escribe en ~/.local/share/savenetword/extension y deja un aviso; la extensión,
# al verlo, se recarga sola (chrome.runtime.reload) en cuanto no hay un envío
# en curso. No hay que pulsar nada en chrome://extensions.
#
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASE="${XDG_DATA_HOME:-$HOME/.local/share}/savenetword"
UNIDADES="$HOME/.config/systemd/user"
SERVICIO="savenetword-updater.service"
TIMER="savenetword-updater.timer"
LOG="$BASE/updater.log"

accion="${1:-estado}"

if ! command -v systemctl >/dev/null 2>&1; then
  echo "Este sistema no usa systemd; no puedo montar el temporizador." >&2
  exit 1
fi

case "$accion" in
  activar)
    mkdir -p "$UNIDADES"
    cat >"$UNIDADES/$SERVICIO" <<EOF
[Unit]
Description=SaveNetWord · busca e instala actualizaciones de la extensión

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash $RAIZ/updater/actualizar-extension.sh
EOF
    cat >"$UNIDADES/$TIMER" <<EOF
[Unit]
Description=SaveNetWord · revisa actualizaciones cada 15 minutos

[Timer]
OnCalendar=*:0/15
AccuracySec=1min
Persistent=true
Unit=$SERVICIO

[Install]
WantedBy=timers.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now "$TIMER"
    echo "Activado. La extensión se actualizará sola en cuanto haya versión nueva."
    echo "Revisión cada 15 minutos · registro en $LOG"
    systemctl --user --no-pager list-timers "$TIMER" 2>/dev/null | head -3 || true
    ;;

  desactivar)
    systemctl --user disable --now "$TIMER" 2>/dev/null || true
    rm -f "$UNIDADES/$SERVICIO" "$UNIDADES/$TIMER"
    systemctl --user daemon-reload
    echo "Desactivado: ya no se revisan actualizaciones automáticamente."
    ;;

  ahora)
    bash "$RAIZ/updater/actualizar-extension.sh"
    echo "Pasada hecha. Últimas líneas del registro:"
    tail -n 5 "$LOG" 2>/dev/null || echo "(todavía no hay registro)"
    ;;

  estado)
    if systemctl --user is-enabled "$TIMER" >/dev/null 2>&1; then
      echo "Temporizador: ACTIVO"
      systemctl --user --no-pager list-timers "$TIMER" 2>/dev/null | sed -n 2p || true
    else
      echo "Temporizador: inactivo  (actívalo con ./autoactualizar.sh activar)"
    fi
    echo
    echo "Versión instalada: $(python3 -c "import json;print(json.load(open('$BASE/extension/manifest.json'))['version'])" 2>/dev/null || echo '—')"
    if [ -f "$BASE/extension/_update.json" ]; then
      echo "Último aviso:      $(cat "$BASE/extension/_update.json")"
    fi
    echo
    echo "Registro (últimas líneas):"
    tail -n 8 "$LOG" 2>/dev/null || echo "(sin registro todavía)"
    ;;

  *)
    echo "Uso: ./autoactualizar.sh activar|desactivar|estado|ahora" >&2
    exit 1
    ;;
esac
