# Cambios

## Herramientas (sin publicación)

- `multisesiones/multisesiones.py` — levanta N cuentas a la vez sobre el
  servidor local, escribe un tablero HTML con todos los QR y las revive si se
  caen (`vigilar`). No cambia la extensión, así que no hay versión nueva.

## 1.1.0 — 7 de diciembre de 2026

- **Envío por cuentas con QR**: nueva pestaña en *Cuentas* para vincular varias
  sesiones escaneando el código desde el panel, sobre el servidor local OpenWA.
  Cada cuenta guarda su sesión y se elige cuál envía en *Enviar desde*.
- Todo lo demás sigue igual en ese modo: lista, variables, adjuntos, ritmo,
  reparto entre cuentas, pausa/reanudar, historial y CSV.
- Si cierras el panel con un envío por API en marcha, queda en pausa y se
  retoma donde iba al volver.
- Ajustes: dirección y clave del servidor, con botón de prueba.

## 1.0.4 — 7 de diciembre de 2026

- El programa pasa a llamarse **SaveNetWord**. Cambian el nombre visible, el
  repositorio, la carpeta del proyecto y la de instalación
  (`~/.local/share/savenetword/extension`).
- Mismo motor, mismas funciones y mismo identificador de extensión: la `key`
  del manifest no se ha tocado, así que no hay dos extensiones distintas.
- Si tenías la instalación anterior, hay que quitar la entrada vieja de
  `chrome://extensions` y cargar la carpeta nueva una vez.

## 1.0.3 — 7 de diciembre de 2026

- **Arreglado**: el service worker no arrancaba. `background.js` usaba
  `chrome.alarms` sin declarar el permiso `alarms`, así que la API era
  `undefined`, la primera línea lanzaba un `TypeError` y la extensión entera
  dejaba de responder: al pulsar el icono no se abría el panel.
- El acceso a las APIs opcionales ahora se comprueba antes de usarlas, para que
  un permiso olvidado no vuelva a tumbar la extensión en silencio.
- Prueba nueva `test/background.test.mjs`: compara cada `chrome.*` del service
  worker con los permisos del manifest. Es la que habría cazado este fallo.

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
