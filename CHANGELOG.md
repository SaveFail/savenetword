# Cambios

## 1.0.2 — 7 de diciembre de 2026

- **Actualización automática**: `./autoactualizar.sh activar` monta un
  temporizador de systemd (de usuario, sin root) que revisa el repositorio cada
  15 minutos, baja la versión nueva y la escribe en disco. La extensión detecta
  el aviso `_update.json` y se recarga sola con `chrome.runtime.reload()`, nunca
  a mitad de un envío. Ya no hay que pulsar ↻ en `chrome://extensions`.
- Al recargarse, el content script se vuelve a inyectar en la pestaña de
  WhatsApp Web: no hay que refrescarla.
- El panel avisa con un aviso flotante cuando acaba de actualizarse.

## 1.0.1 — 7 de diciembre de 2026

- Pestaña **Cuentas**: guía paso a paso para montar varias sesiones de WhatsApp
  en el mismo equipo. Las casillas recuerdan lo que ya hiciste y cada comando
  tiene su botón de copiar.
- Botón **⤢** en la barra superior: abre la interfaz a pantalla completa en una
  pestaña normal, para trabajar cómodo mientras configuras los perfiles.
- La interfaz se centra y se reparte mejor en pantallas anchas (hasta 880 px).
- La vista abierta queda en la URL (`#cuentas`), así se puede abrir directamente
  en esa sección.

## 1.0.0 — 7 de diciembre de 2026

- Primera versión: envío masivo por WhatsApp Web sin cupos, importación de CSV y
  Excel, plantillas con variables, adjuntos, pausa larga configurable, reparto
  entre varias cuentas, historial con CSV y comprobación de actualizaciones.
