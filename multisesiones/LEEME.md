# Multisesiones

Levanta varias cuentas de WhatsApp a la vez sobre el servidor local (OpenWA) y
te da un tablero con todos los QR para escanearlas seguidas.

```sh
./multisesiones.py arrancar -n 3 --abrir
```

Crea `cuenta-1`, `cuenta-2` y `cuenta-3` si no existen, las arranca y abre un
HTML con los tres códigos. La página se refresca sola cada 5 s, así que los QR
nunca caducan delante de ti: escaneas uno, se pone verde, sigues con el
siguiente.

## Comandos

| Comando | Qué hace |
|---|---|
| `arrancar -n 3 [--abrir] [--docker]` | crea y arranca N cuentas; `--docker` levanta el contenedor antes |
| `estado [--json]` | tabla con estado, número y si el motor cargó |
| `tablero [--abrir]` | reescribe el HTML con los QR |
| `qr cuenta-1 [--imagen qr.png]` | saca el código de una cuenta |
| `parar cuenta-1 \| --todas` | detiene la sesión (se puede volver a arrancar) |
| `borrar cuenta-1 \| --todas` | elimina la cuenta del servidor |
| `vigilar [--cada 30] [--cuentas 3]` | bucle: si una cuenta se cae, la levanta otra vez |

## Que arranque solo con el equipo

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/savenetword-multisesiones.service <<'EOF'
[Unit]
Description=SaveNetWord · mantiene las cuentas de WhatsApp arriba
After=docker.service

[Service]
ExecStart=%h/savenetword/multisesiones/multisesiones.py vigilar --cuentas 3
Restart=always
RestartSec=30

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now savenetword-multisesiones.service
```

Con eso, cada vez que enciendas el equipo el servicio levanta las cuentas y las
mantiene vivas.

## La clave de la API

Se busca sola, en este orden:

1. `--key` o la variable `OPENWA_KEY`
2. `~/.config/savenetword/multisesiones.json` (lo escribe el propio programa)
3. `docker exec openwa-api cat /app/data/.api-key`
4. `API_KEY=` en `~/openwa/.env`

Si prefieres fijarla:

```sh
./multisesiones.py --key owa_k1_… estado
```

## Notas

- Un nombre de cuenta solo puede existir una vez: `arrancar -n 3` es idempotente,
  no duplica.
- Borrar una cuenta en el servidor **no** desvincula el teléfono; para eso hay
  que quitarlo desde WhatsApp → Dispositivos vinculados.
- Motor por defecto: `whatsapp-web.js` (un Chromium por sesión, ~300–500 MB).
  Con `ENGINE_TYPE=baileys` en `~/openwa/.env` baja a ~50 MB por cuenta.
