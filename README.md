# SaveNetWord

Extensión de Chrome que envía por **WhatsApp Web** desde una lista. La hice
porque Wasup Sender se pone su propio cupo diario; aquí el cupo es un ajuste y
0 significa sin límite.

> La lista, el mensaje y el resultado se guardan en tu equipo. No hay servidor
> ni cuenta.

Versión 1.0 · 3 de diciembre de 2026.

---

## Qué hace

| Función | Detalle |
|---|---|
| Listas | Pegadas a mano, CSV/TSV o **.xlsx** de Excel (sin convertirlo) |
| Sin guardar contactos | Escribe a cualquier número sin añadirlo a la agenda |
| Personalización | `{{nombre}}`, `{{telefono}}` y cualquier columna del Excel (`{{Ciudad}}`) |
| Variantes aleatorias | `{hola|buenas|qué tal}` — una distinta en cada envío |
| Adjuntos | Imágenes, vídeos, PDF y documentos, como pie de foto o mensaje aparte |
| Tarjeta de contacto | Adjunta tu vCard a cada mensaje |
| Ritmo | Espera aleatoria entre mensajes (20–45 s) y **pausa larga configurable cada N mensajes, de 0 a 5 minutos**, más «escribiendo…» |
| Cupo configurable | 0 = **sin límite** |
| Validación | Comprueba antes de enviar si el número tiene WhatsApp |
| Reanudar | Pausa, reanuda, detiene y reintenta solo los fallidos |
| Registro | Historial por envío y **exportación a CSV** con el estado de cada número |

## Instalar (sin Chrome Web Store)

Chrome permite cargar una extensión desde una carpeta. No hay que publicar nada
ni firmar nada.

```sh
./instalar.sh
```

Copia la extensión a `~/.local/share/savenetword/extension` —una ruta fija— y te
imprime los tres pasos que quedan:

1. `chrome://extensions`
2. Activar **Modo de desarrollador** (arriba a la derecha)
3. **Cargar descomprimida** → elegir `~/.local/share/savenetword/extension`

Después abre <https://web.whatsapp.com>, entra con tu cuenta y pulsa el icono de
**SaveNetWord**: se abre el panel lateral.

Si acabas de instalarla con WhatsApp Web ya abierto, pulsa **↻** en el panel una
vez. A partir de ahí no hace falta más.

### Por qué hay una ruta fija

El manifest lleva una `key`, así que el identificador no depende de dónde esté
la carpeta: **`pgihnflnmgiofoecojkflcdlhmgfddlo`**. Aun así, copiarla a
`~/.local/share` es lo que evita que un día muevas o borres el proyecto y la
extensión desaparezca de Chrome.

**Actualizar** es volver a ejecutar `./instalar.sh` y pulsar ↻ en la tarjeta de
la extensión dentro de `chrome://extensions`. La ruta y el identificador no
cambian, así que conservas historial, plantillas y ajustes.

### El aviso de «modo desarrollador»

Chrome muestra de vez en cuando una burbuja ofreciendo *desactivar las
extensiones en modo desarrollador*. **Dale a cancelar**: si aceptas, SaveNetWord se
apaga y hay que volver a cargarla. No hay forma de quitar ese aviso sin publicar
en la tienda.

### Llevarla a otro equipo

Copia el `.zip` de `dist/`, descomprímelo en una carpeta estable del otro equipo
y repite los tres pasos. Sirve para dos o tres equipos sin trámite.

Un `.crx` suelto **no** se instala en Chrome estable: solo acepta extensiones de
la tienda, salvo que el equipo esté gestionado por una política de empresa. Si
algún día hace falta repartirla a mucha gente sin la tienda, el camino es
empaquetarla con `build.sh`, publicar el `.crx` y su `update.xml` en un servidor
propio, y empujar la política `ExtensionInstallForcelist` por administrador.

## Cuentas con QR (por API)

Además de WhatsApp Web, la extensión puede enviar por el **servidor local de
cuentas** (OpenWA), que ya está montado en este equipo. Ahí cada cuenta se
vincula con un QR **desde el panel**, sin abrir WhatsApp Web.

1. **Ajustes → Servidor de cuentas**: dirección `http://127.0.0.1:2785` y la
   clave de API. *Probar conexión*.
2. **Cuentas → Conectar una**: sale el QR. En el teléfono,
   *Dispositivos vinculados* → escanear. La tarjeta pasa a **conectada**.
3. **Enviar → Enviar desde → Cuenta con QR**: eliges la cuenta y lanzas la
   campaña igual que siempre (lista, variables, adjuntos, ritmo, reparto,
   historial y CSV funcionan igual).

Cada cuenta guarda su sesión en el servidor: al reiniciar no hay que volver a
escanear. Puedes tener varias y elegir cuál envía.

**La diferencia que hay que saber:** en este modo el motor corre en el panel. Si
lo cierras, el envío queda **en pausa** y se retoma donde iba al volver a
abrirlo (o al abrir la pestaña completa con **⤢**). En el modo WhatsApp Web el
motor vive en la pestaña y no hace falta tener el panel abierto.

### Levantar el servidor

```sh
cd ~/openwa && docker compose up -d
```

La clave está en `~/openwa/.env` o en `/app/data/.api-key` dentro del
contenedor.

## Multisesiones (herramienta aparte)

`multisesiones/multisesiones.py` levanta y vigila varias cuentas de golpe, sin
tocar la extensión:

```sh
./multisesiones/multisesiones.py arrancar -n 3 --abrir
```

Crea las cuentas que falten, las arranca y abre un tablero en el navegador con
los tres QR, refrescándose solo: escaneas uno, se pone verde, sigues con el
siguiente. `vigilar` las vuelve a levantar si se caen, y se puede dejar como
servicio de usuario para que arranquen con el equipo.

Instrucciones completas en [`multisesiones/LEEME.md`](multisesiones/LEEME.md).

## Varias cuentas a la vez

Una cuenta de WhatsApp por **perfil de Chrome**. Dos pestañas del mismo perfil
comparten sesión, así que la segunda pisa la primera; dos perfiles no.

```sh
./perfiles.sh crear 3     # crea los perfiles 1, 2 y 3
./perfiles.sh abrir 1     # abre el perfil 1 en WhatsApp Web
./perfiles.sh estado      # qué perfiles hay y qué les falta
```

En cada perfil, la primera vez: `chrome://extensions` → modo desarrollador →
**Cargar descomprimida** → la carpeta de la extensión → entrar con esa cuenta.
Son tres clics por perfil; Chrome ya no permite cargar extensiones por línea de
comandos.

La misma guía está dentro: pestaña **Cuentas** del panel, con los comandos y su
botón de copiar, y casillas que recuerdan por dónde ibas. El botón **⤢** de la
barra superior abre toda la interfaz en una pestaña normal, que es más cómoda
para configurar los perfiles.

El script no puede hacerlo por ti, pero sí deja el perfil listo: cada carpeta
lleva su `LEEME.txt` con los tres pasos.

### Repartir la lista

En el panel, con la lista cargada: **Destinatarios → Repartir entre cuentas**.
Eliges cuántas y descarga `cuenta-1-de-3.csv`, `cuenta-2-de-3.csv`…

Cada número va a una cuenta **por el hash de su teléfono**, no por orden. Eso
significa que si repartes otra vez la misma lista con el mismo número de
cuentas, cada número cae otra vez en la misma: nadie recibe el mensaje dos
veces, aunque importes de nuevo. Con un número distinto de cuentas el reparto
cambia, así que reparte una sola vez por campaña.

### Lo que el reparto no hace

Reparte el trabajo, no el riesgo. Cada cuenta necesita su **propio cupo diario**
(20–30 el primer día, subiendo poco a poco), no cuatro veces el ritmo. Y
WhatsApp relaciona cuentas que comparten número de recuperación, método de pago
o que se crearon el mismo día: si sospecha, caen juntas.

## Uso, en cuatro pasos

1. **Destinatarios.** Pega los números (uno por línea, o `número, nombre`) o
   pulsa *Importar Excel o CSV*. Si el archivo trae encabezados (`Telefono`,
   `Nombre`, `Ciudad`…) se detectan solos.
2. **Mensaje.** Escribe el texto. Las fichas de arriba insertan las variables
   disponibles según las columnas de tu lista. Abajo ves la vista previa real
   del primer destinatario.
3. **Adjuntos.** Opcional. Si adjuntas varios archivos se envían en un solo
   mensaje. Elige si el texto va como *pie de foto* o en un mensaje aparte.
4. **Ritmo.** Dos ajustes y ya: la espera entre un mensaje y el siguiente
   (por defecto 20–45 s) y la **pausa larga: cada 10 mensajes se detiene de 3 a
   5 minutos** antes de seguir. Los presets *Prudente / Normal / Rápido* cambian
   ambos. La nota de abajo calcula cuánto tardará el envío completo.
   Pulsa **Iniciar envío**.

Durante el envío puedes cerrar el panel: el trabajo sigue en la pestaña de
WhatsApp Web. Si cierras esa pestaña, el envío se detiene.

## Números

- Venezuela por defecto (`58`). `0412-1234567`, `4121234567` y `+58 412…`
  acaban todos en `584121234567`.
- Se descartan los repetidos y los que no tienen pinta de número.
- Si importas de Excel, los teléfonos guardados como número científico
  (`4.123571807E9`) se convierten correctamente.
- Cambia el código de país por defecto en **Ajustes**.

## Por dentro

```
extension/
  manifest.json          MV3: panel lateral + content script en WhatsApp Web
  inject.js              puente en el contexto de la página (usa wa-js)
  vendor/wppconnect-wa.js  WPPConnect wa-js 4.8.6 (Apache-2.0)
  content.js             motor de envío: cola, ritmo, resultados, reanudar
  sidepanel/             interfaz (HTML + CSS + JS, sin frameworks)
  lib/                   teléfonos, CSV, Excel, plantillas, IndexedDB
```

El envío no simula clics sobre la interfaz: usa la API interna de WhatsApp Web
que expone **WPPConnect wa-js** (la misma librería que emplea Wasup Sender). Por
eso no depende de en qué idioma tengas WhatsApp ni de que el diseño cambie de
posición: mientras la versión de WhatsApp Web sea compatible, sigue igual.

El motor vive en el *content script* de la pestaña, no en el panel. Esa es la
razón de que puedas cerrar el panel sin cortar el envío, y de que el progreso se
guarde en `chrome.storage` para retomarlo.

### Pruebas

```sh
node test/logic.test.mjs    # 25: números, CSV, Excel, plantillas, renderizador del motor
node test/engine.test.mjs   # 8: el motor real con WhatsApp simulado
```

La segunda carga `content.js` de verdad en Node con un `chrome` y un `WPP`
falsos y comprueba el envío completo: cola, adjuntos por trozos, pie de foto,
pausa, detener y reanudar, reanudar tras recargar la página, tarjeta de contacto
y que un mensaje vacío no se cuente como enviado. Sirve para no repetir los
fallos que ya aparecieron una vez.

## Límites reales

La extensión no pone cupos. WhatsApp sí:

- Un número nuevo o que nunca ha escrito a esas personas levanta sospecha
  rápido. Empieza con 20–30 mensajes al día y sube poco a poco.
- Un mensaje que parece plantilla copiada a 500 desconocidos es lo que más
  bloqueos provoca. Personaliza, espacia (20–45 s), usa pausas largas.
- Si WhatsApp detecta automatización puede limitar el envío o suspender el
  número. Es el riesgo real de cualquier herramienta de este tipo, incluida la
  de pago: aquí lo único que cambia es que **no hay un contador artificial**.
- Para volumen alto y legal, el camino es la **API oficial de WhatsApp Business**
  (con plantillas aprobadas y costo por conversación), no WhatsApp Web.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| «Recarga la pestaña de WhatsApp (↻)» | Pulsa ↻ en el panel; la extensión se instaló con la pestaña ya abierta |
| «Motor: sin cargar» en Ajustes | WhatsApp Web cambió y wa-js no enganchó: recarga la pestaña; si sigue, hay que actualizar `vendor/wppconnect-wa.js` |
| Todo falla de golpe a mitad | WhatsApp cerró la sesión: vuelve a escanear el QR y pulsa **Reanudar** |
| «sin WhatsApp» en varios números | Normal en listas viejas; esos no se envían y quedan marcados |
| El panel no abre | `chrome://extensions` → SaveNetWord → *Detalles* → comprobar que el panel lateral está permitido |

## Repositorio y actualizaciones

El código vive en <https://github.com/SaveFail/savenetword>.

En **Ajustes → Versión** hay un botón **Buscar actualización**: consulta la
última release del repositorio, compara con la versión instalada y, si hay una
nueva, muestra qué cambió y un botón **Descargar**. También hace una consulta
silenciosa al día como mucho.

### Que se actualice sola

```sh
./autoactualizar.sh activar
```

Monta un temporizador de systemd **de tu usuario** (sin root) que cada 15
minutos mira el repositorio. Si hay versión nueva, la baja, la escribe en
`~/.local/share/savenetword/extension` y deja un aviso `_update.json`. La
extensión compara ese aviso con su versión cada 5 minutos y, si hay diferencia
y no hay un envío en marcha, llama a `chrome.runtime.reload()`: se recarga sola
con el código nuevo. Después vuelve a inyectar el content script en la pestaña
de WhatsApp, así que no hay que refrescar nada.

```sh
./autoactualizar.sh estado      # ¿está activo? ¿qué versión hay? últimos avisos
./autoactualizar.sh ahora       # forzar una pasada
./autoactualizar.sh desactivar
```

Nunca se recarga con un envío en curso ni con uno pausado: espera a que
termines. El registro queda en `~/.local/share/savenetword/updater.log`.

### A mano

```sh
cd ~/savenetword && git pull && ./actualizar.sh
```

y pulsar ↻ en `chrome://extensions`. Si no usas git, basta con descomprimir el
ZIP encima de `~/.local/share/savenetword/extension`.

## Licencias

- Código de este proyecto: MIT (ver `LICENSE`).
- `vendor/wppconnect-wa.js`: **WPPConnect wa-js**, Apache-2.0
  (`vendor/LICENSE-wppconnect.txt` y `LICENSE-wppconnect-vendors.txt`).
  Atribución en `NOTICE.md`.

WhatsApp es una marca de Meta. Esta extensión no está afiliada ni respaldada por
WhatsApp. Se envía a listas propias, con consentimiento.
