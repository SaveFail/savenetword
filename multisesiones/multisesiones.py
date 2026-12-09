#!/usr/bin/env python3
"""
SaveNetWord · multisesiones

Levanta varias cuentas de WhatsApp a la vez sobre el servidor local (OpenWA):
las crea, las arranca y te deja un tablero con todos los QR para escanearlas
seguidas. Sirve también de vigilante: si una cuenta se cae, la vuelve a subir.

Solo usa la biblioteca estándar.

    ./multisesiones.py arrancar -n 3 --abrir
    ./multisesiones.py estado
    ./multisesiones.py tablero --abrir
    ./multisesiones.py vigilar --cada 30
    ./multisesiones.py parar --todas

La clave de la API se busca sola: argumento --key, variable OPENWA_KEY, el
archivo de configuración que guarda el propio programa, el .env de ~/openwa o
el contenedor (docker exec openwa-api cat /app/data/.api-key).
"""

import argparse
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.error
import urllib.request

AQUI = pathlib.Path(__file__).resolve().parent
BASE = pathlib.Path(os.environ.get("XDG_DATA_HOME", os.path.expanduser("~/.local/share"))) / "savenetword"
CONF = pathlib.Path(os.environ.get("XDG_CONFIG_HOME", os.path.expanduser("~/.config"))) / "savenetword" / "multisesiones.json"
OPENWA_DIR = pathlib.Path(os.environ.get("OPENWA_DIR", os.path.expanduser("~/openwa")))

ESTADOS = {
    "created": "creada",
    "initializing": "iniciando",
    "qr_ready": "espera QR",
    "authenticating": "vinculando",
    "ready": "conectada",
    "disconnected": "desconectada",
    "action_required": "requiere accion",
    "failed": "fallo",
}

VERDE = "\033[32m"
AMARILLO = "\033[33m"
ROJO = "\033[31m"
GRIS = "\033[90m"
FIN = "\033[0m"


def color(t, c):
    if not sys.stdout.isatty():
        return t
    return c + t + FIN


# ───────────────────────────── configuración ──────────────────────────────


def leer_conf():
    try:
        return json.loads(CONF.read_text(encoding="utf-8"))
    except Exception:
        return {}


def guardar_conf(url, key):
    CONF.parent.mkdir(parents=True, exist_ok=True)
    CONF.write_text(json.dumps({"url": url, "key": key}, indent=2), encoding="utf-8")


def clave_del_contenedor():
    try:
        salida = subprocess.run(
            ["docker", "exec", "openwa-api", "cat", "/app/data/.api-key"],
            capture_output=True, text=True, timeout=10,
        )
        if salida.returncode == 0:
            return salida.stdout.strip()
    except Exception:
        pass
    return None


def clave_del_env():
    env = OPENWA_DIR / ".env"
    if not env.exists():
        return None
    for linea in env.read_text(encoding="utf-8", errors="ignore").splitlines():
        if linea.strip().startswith("API_KEY="):
            return linea.split("=", 1)[1].strip().strip('"').strip("'")
    return None


def puerto_del_env():
    env = OPENWA_DIR / ".env"
    if env.exists():
        for linea in env.read_text(encoding="utf-8", errors="ignore").splitlines():
            if linea.strip().startswith("API_PORT="):
                v = linea.split("=", 1)[1].strip()
                if v.isdigit():
                    return v
    return "2785"


def resolver(args):
    conf = leer_conf()
    url = args.url or os.environ.get("OPENWA_URL") or conf.get("url") or f"http://127.0.0.1:{puerto_del_env()}"
    key = args.key or os.environ.get("OPENWA_KEY") or conf.get("key") or clave_del_contenedor() or clave_del_env()
    url = url.rstrip("/")
    if not key:
        salir(
            "No encuentro la clave de la API de OpenWA.\n"
            "  Pásala con --key o exporta OPENWA_KEY.\n"
            "  La tienes en ~/openwa/.env o con: docker exec openwa-api cat /app/data/.api-key"
        )
    return url, key


def salir(msg, codigo=1):
    print(msg, file=sys.stderr)
    sys.exit(codigo)


# ───────────────────────────────── cliente ────────────────────────────────


class Api:
    def __init__(self, url, key):
        self.url = url
        self.key = key

    def req(self, ruta, metodo="GET", cuerpo=None, timeout=30):
        datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
        req = urllib.request.Request(self.url + ruta, data=datos, method=metodo)
        req.add_header("X-API-Key", self.key)
        if datos:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                texto = r.read().decode("utf-8", "replace")
                return json.loads(texto) if texto.strip() else None
        except urllib.error.HTTPError as e:
            detalle = e.read().decode("utf-8", "replace")
            try:
                detalle = json.loads(detalle).get("message", detalle)
            except Exception:
                pass
            raise RuntimeError(f"{e.code}: {detalle}") from None
        except urllib.error.URLError as e:
            raise RuntimeError(f"no responde ({e.reason})") from None

    def sesiones(self):
        return self.req("/api/sessions") or []

    def crear(self, nombre):
        return self.req("/api/sessions", "POST", {"name": nombre})

    def arrancar(self, sid):
        return self.req(f"/api/sessions/{sid}/start", "POST", timeout=60)

    def parar(self, sid):
        return self.req(f"/api/sessions/{sid}/stop", "POST")

    def borrar(self, sid):
        return self.req(f"/api/sessions/{sid}", "DELETE")

    def qr(self, sid):
        return self.req(f"/api/sessions/{sid}/qr")

    def sesion(self, sid):
        return self.req(f"/api/sessions/{sid}")

    def infra(self):
        return self.req("/api/infra/status")


# ───────────────────────────────── acciones ───────────────────────────────


def esperar_servidor(api, segundos=90):
    fin = time.time() + segundos
    while time.time() < fin:
        try:
            api.infra()
            return True
        except RuntimeError:
            time.sleep(2)
    return False


def levantar_docker(api):
    if not (OPENWA_DIR / "docker-compose.yml").exists():
        salir(f"No encuentro {OPENWA_DIR}/docker-compose.yml")
    print("Levantando el contenedor de OpenWA…")
    r = subprocess.run(["docker", "compose", "up", "-d"], cwd=str(OPENWA_DIR))
    if r.returncode != 0:
        salir("docker compose falló")
    if not esperar_servidor(api):
        salir("El servidor no respondió después de arrancarlo")


def asegurar_cuentas(api, cuantas):
    """Crea las que falten (cuenta-1, cuenta-2, …) y devuelve todas."""
    existentes = {s["name"]: s for s in api.sesiones()}
    nuevas = []
    for i in range(1, cuantas + 1):
        nombre = f"cuenta-{i}"
        if nombre in existentes:
            continue
        try:
            s = api.crear(nombre)
        except RuntimeError:
            nombre = f"cuenta-{i}-{int(time.time()) % 1000}"
            s = api.crear(nombre)
        existentes[nombre] = s
        nuevas.append(nombre)
        print(f"  creada {nombre}")
    elegidas = [existentes[f"cuenta-{i}"] for i in range(1, cuantas + 1) if f"cuenta-{i}" in existentes]
    return elegidas, nuevas


def arrancar_todas(api, sesiones):
    for s in sesiones:
        if s["status"] in ("ready", "qr_ready"):
            continue
        try:
            api.arrancar(s["id"])
            print(f"  arrancada {s['name']}")
        except RuntimeError as e:
            print(f"  {s['name']}: {e}", file=sys.stderr)


def tabla(sesiones):
    if not sesiones:
        print("No hay cuentas todavía. Crea con:  ./multisesiones.py arrancar -n 3")
        return
    ancho = max(len(s["name"]) for s in sesiones) + 2
    print(f"{'CUENTA'.ljust(ancho)}{'ESTADO':<14}{'NÚMERO':<16}MOTOR")
    for s in sesiones:
        est = ESTADOS.get(s["status"], s["status"])
        c = VERDE if s["status"] == "ready" else AMARILLO if "qr" in s["status"] or s["status"] in ("initializing", "authenticating", "created") else ROJO
        numero = ("+" + s["phone"]) if s.get("phone") else "—"
        motor = "sí" if s.get("engineLoaded") else "no"
        print(f"{s['name'].ljust(ancho)}{color(est.ljust(14), c)}{numero:<16}{motor}")


def tablero(api, sesiones, ruta=None):
    """HTML con todos los QR, que se refresca solo para que no caduquen."""
    ruta = pathlib.Path(ruta) if ruta else BASE / "multisesiones.html"
    ruta.parent.mkdir(parents=True, exist_ok=True)

    tarjetas = []
    for s in sesiones:
        est = ESTADOS.get(s["status"], s["status"])
        if s["status"] == "ready":
            tarjetas.append(
                f'<div class="card ok"><h2>{s["name"]}</h2><p class="n">+{s.get("phone","")}</p>'
                f'<p class="e">conectada</p></div>'
            )
            continue
        img = ""
        try:
            q = api.qr(s["id"])
            img = f'<img alt="QR de {s["name"]}" src="{q["qrCode"]}">'
        except RuntimeError as e:
            img = f'<p class="err">sin QR ({e})</p>'
        tarjetas.append(
            f'<div class="card"><h2>{s["name"]}</h2>{img}<p class="e">{est}</p></div>'
        )

    html = f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="5">
<title>SaveNetWord · cuentas</title>
<style>
  :root {{ color-scheme: light dark; }}
  body {{ font: 15px/1.4 system-ui, sans-serif; margin: 0; padding: 24px; background:#f6f2eb; color:#1b1714; }}
  h1 {{ font-size: 19px; margin: 0 0 4px; }}
  .sub {{ color:#6f665b; font-size: 13px; margin-bottom: 18px; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:16px; }}
  .card {{ background:#fff; border:1px solid #e9e2d7; border-radius:12px; padding:14px; text-align:center; }}
  .card.ok {{ border-color:#1c7a4b; }}
  .card h2 {{ font-size:14px; margin:0 0 8px; }}
  .card img {{ width:100%; max-width:210px; height:auto; image-rendering:pixelated; }}
  .e {{ font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:#6f665b; margin:8px 0 0; }}
  .n {{ font-size:13px; color:#1c7a4b; margin:0; }}
  .err {{ font-size:12px; color:#a02a1e; }}
  @media (prefers-color-scheme: dark) {{
    body {{ background:#171310; color:#f1ece4; }}
    .card {{ background:#201b17; border-color:#332c26; }}
    .sub, .e {{ color:#a89e91; }}
  }}
</style></head><body>
<h1>Cuentas de WhatsApp</h1>
<p class="sub">Escanea cada código desde su teléfono: WhatsApp → Dispositivos vinculados.
Esta página se refresca sola cada 5 s · {time.strftime('%H:%M:%S')}</p>
<div class="grid">{''.join(tarjetas)}</div>
</body></html>"""
    ruta.write_text(html, encoding="utf-8")
    return ruta


# ───────────────────────────────── comandos ───────────────────────────────


def cmd_arrancar(api, args):
    print("Preparando cuentas…")
    sesiones, _ = asegurar_cuentas(api, args.cuentas)
    arrancar_todas(api, sesiones)
    sesiones = api.sesiones()
    print()
    tabla(sesiones)
    ruta = tablero(api, sesiones)
    print(f"\nTablero con los QR: {ruta}")
    if args.abrir:
        abrir(ruta)


def cmd_estado(api, args):
    sesiones = api.sesiones()
    if args.json:
        print(json.dumps(sesiones, indent=2, ensure_ascii=False))
        return
    tabla(sesiones)
    listas = sum(1 for s in sesiones if s["status"] == "ready")
    print(f"\n{listas} conectada(s) de {len(sesiones)}.")
    if args.tablero:
        print("Tablero:", tablero(api, sesiones, args.tablero))


def cmd_tablero(api, args):
    sesiones = api.sesiones()
    ruta = tablero(api, sesiones, args.destino)
    print("Tablero:", ruta)
    if args.abrir:
        abrir(ruta)


def cmd_qr(api, args):
    sesiones = {s["name"]: s for s in api.sesiones()}
    if args.nombre not in sesiones:
        salir(f"No existe la cuenta {args.nombre}. Hay: {', '.join(sesiones) or 'ninguna'}")
    q = api.qr(sesiones[args.nombre]["id"])
    if args.imagen:
        # guarda el PNG tal cual (data URL -> archivo)
        import base64

        datos = q["qrCode"].split(",", 1)[1]
        pathlib.Path(args.imagen).write_bytes(base64.b64decode(datos))
        print("Imagen:", args.imagen)
    else:
        print(q["qrCode"])


def cmd_parar(api, args):
    sesiones = api.sesiones()
    if args.todas:
        elegidas = sesiones
    else:
        elegidas = [s for s in sesiones if s["name"] == args.nombre]
    if not elegidas:
        salir("No hay cuentas que coincidan.")
    for s in elegidas:
        try:
            api.parar(s["id"])
            print("  parada", s["name"])
        except RuntimeError as e:
            print(f"  {s['name']}: {e}", file=sys.stderr)


def cmd_borrar(api, args):
    sesiones = api.sesiones()
    elegidas = sesiones if args.todas else [s for s in sesiones if s["name"] == args.nombre]
    if not elegidas:
        salir("No hay cuentas que coincidan.")
    if not args.si:
        print("Se van a borrar:", ", ".join(s["name"] for s in elegidas))
        if input("¿Seguro? [s/N] ").strip().lower() not in ("s", "si", "sí"):
            return
    for s in elegidas:
        try:
            api.borrar(s["id"])
            print("  borrada", s["name"])
        except RuntimeError as e:
            print(f"  {s['name']}: {e}", file=sys.stderr)


def cmd_vigilar(api, args):
    print(f"Vigilando cada {args.cada}s. Ctrl+C para salir.")
    while True:
        try:
            sesiones = api.sesiones()
            if args.cuentas:
                sesiones, _ = asegurar_cuentas(api, args.cuentas)
            caidas = [s for s in sesiones if s["status"] in ("disconnected", "failed", "created")]
            for s in caidas:
                try:
                    api.arrancar(s["id"])
                    print(f"{time.strftime('%H:%M:%S')}  revivida {s['name']} (estaba {ESTADOS.get(s['status'], s['status'])})")
                except RuntimeError as e:
                    print(f"{time.strftime('%H:%M:%S')}  {s['name']}: {e}", file=sys.stderr)
            listas = sum(1 for s in api.sesiones() if s["status"] == "ready")
            print(f"{time.strftime('%H:%M:%S')}  {listas} conectada(s) · {len(caidas)} reiniciada(s)")
            tablero(api, api.sesiones())
        except RuntimeError as e:
            print(f"{time.strftime('%H:%M:%S')}  servidor: {e}", file=sys.stderr)
        try:
            time.sleep(args.cada)
        except KeyboardInterrupt:
            print("\nfuera.")
            return


def abrir(ruta):
    for cmd in (["xdg-open", str(ruta)], ["open", str(ruta)]):
        try:
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
        except FileNotFoundError:
            continue
    print("Abre el archivo a mano:", ruta)
    return False


# ─────────────────────────────────── main ─────────────────────────────────


def main():
    p = argparse.ArgumentParser(
        prog="multisesiones",
        description="Levanta y vigila varias cuentas de WhatsApp a la vez (SaveNetWord · OpenWA).",
    )
    p.add_argument("--url", help="dirección de OpenWA (por defecto http://127.0.0.1:2785)")
    p.add_argument("--key", help="clave de la API")
    sub = p.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("arrancar", help="crea y arranca N cuentas, y deja el tablero con los QR")
    a.add_argument("-n", "--cuentas", type=int, default=3)
    a.add_argument("--abrir", action="store_true", help="abre el tablero en el navegador")
    a.add_argument("--docker", action="store_true", help="levanta el contenedor antes")
    a.set_defaults(fn=cmd_arrancar, necesita_docker=True)

    e = sub.add_parser("estado", help="tabla de cuentas")
    e.add_argument("--json", action="store_true")
    e.add_argument("--tablero", nargs="?", const=True, help="además, escribe el tablero")
    e.set_defaults(fn=cmd_estado)

    t = sub.add_parser("tablero", help="escribe (y opcionalmente abre) el HTML con los QR")
    t.add_argument("--destino", help="ruta del HTML")
    t.add_argument("--abrir", action="store_true")
    t.set_defaults(fn=cmd_tablero)

    q = sub.add_parser("qr", help="saca el QR de una cuenta")
    q.add_argument("nombre")
    q.add_argument("--imagen", help="guarda el PNG en esa ruta")
    q.set_defaults(fn=cmd_qr)

    s = sub.add_parser("parar", help="detiene una cuenta (o todas)")
    s.add_argument("nombre", nargs="?")
    s.add_argument("--todas", action="store_true")
    s.set_defaults(fn=cmd_parar)

    b = sub.add_parser("borrar", help="elimina una cuenta (o todas)")
    b.add_argument("nombre", nargs="?")
    b.add_argument("--todas", action="store_true")
    b.add_argument("--si", action="store_true", help="sin confirmación")
    b.set_defaults(fn=cmd_borrar)

    v = sub.add_parser("vigilar", help="las reinicia si se caen (bucle)")
    v.add_argument("--cada", type=int, default=30)
    v.add_argument("--cuentas", type=int, help="además, asegura que existan N")
    v.set_defaults(fn=cmd_vigilar)

    args = p.parse_args()
    url, key = resolver(args)
    api = Api(url, key)

    if getattr(args, "necesita_docker", False) and args.docker:
        levantar_docker(api)

    try:
        api.infra()
    except RuntimeError as e:
        salir(
            f"OpenWA no responde en {url} ({e}).\n"
            "  Arráncalo con:  cd ~/openwa && docker compose up -d\n"
            "  O usa --docker con el comando arrancar."
        )

    try:
        args.fn(api, args)
    except RuntimeError as e:
        salir("Error: " + str(e))
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
