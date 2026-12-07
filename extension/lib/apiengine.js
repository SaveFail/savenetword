/**
 * Motor de envío por la API de OpenWA.
 *
 * Sustituye al motor de WhatsApp Web cuando la campaña va por una cuenta
 * conectada por QR. Guarda el progreso con las mismas claves (`run`,
 * `res:<cid>:<i>`) para que Actividad, Historial y el CSV funcionen igual.
 *
 * Vive en el panel: si lo cierras, el envío queda en pausa y se retoma al
 * volver a abrirlo. Es lo que hay sin meter un servicio aparte.
 */

import { render } from './template.js';
import * as ow from './openwa.js';

const estado = {
  cid: null,
  nombre: '',
  status: 'idle', // idle | running | paused | stopped | done | error
  recipients: [],
  total: 0,
  cursor: 0,
  sent: 0,
  failed: 0,
  invalid: 0,
  message: '',
  options: null,
  sessionId: null,
  files: [],
  startedAt: 0,
  updatedAt: 0,
  current: null,
  error: null,
};

let pausado = false;
let detenido = false;
let ocupado = false;
let fallosSeguidos = 0;
let enviados = 0;
let ultimoVolcado = 0;

const hora = () => new Promise((r) => setTimeout(r, 300));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export function snapshot() {
  return {
    cid: estado.cid,
    name: estado.nombre,
    status: estado.status,
    total: estado.total,
    cursor: estado.cursor,
    sent: estado.sent,
    failed: estado.failed,
    invalid: estado.invalid,
    startedAt: estado.startedAt,
    updatedAt: estado.updatedAt || Date.now(),
    current: estado.current,
    error: estado.error,
    modo: 'api',
  };
}

export const estadoActual = () => snapshot();
export const enMarcha = () => ocupado;

async function volcar(forzar) {
  if (!estado.cid) return;
  const ahora = Date.now();
  if (!forzar && ahora - ultimoVolcado < 900) return;
  ultimoVolcado = ahora;
  estado.updatedAt = ahora;
  try {
    await chrome.storage.local.set({ run: snapshot() });
  } catch (e) {
    /* noop */
  }
}

function clave(i) {
  return 'res:' + estado.cid + ':' + i;
}

async function marcar(i, code, error) {
  const payload = { [clave(i)]: code };
  if (error) payload['rerr:' + estado.cid + ':' + i] = String(error).slice(0, 300);
  try {
    await chrome.storage.local.set(payload);
  } catch (e) {
    /* noop */
  }
}

function siguienteEspera(o) {
  const rnd = (a, b) => a + Math.random() * Math.max(0, b - a);
  let ms = rnd(o.minDelay, o.maxDelay) * 1000;
  if (o.longEvery > 0 && enviados > 0 && enviados % o.longEvery === 0) {
    ms += rnd(o.longMin, o.longMax) * 60000;
  }
  return Math.round(ms);
}

function hoy() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function cupoUsado() {
  const { day } = await chrome.storage.local.get('day');
  return day && day.date === hoy() ? day.count || 0 : 0;
}

async function cupoSumar() {
  const d = hoy();
  const { day } = await chrome.storage.local.get('day');
  await chrome.storage.local.set({ day: { date: d, count: day && day.date === d ? (day.count || 0) + 1 : 1 } });
}

function bytesAB64(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(out);
}

/* ───────────────────────────── bucle ───────────────────────────────────── */

export async function iniciar(cfg, hooks = {}) {
  if (ocupado) return { ok: false, error: 'Ya hay un envío en curso.' };

  estado.cid = cfg.cid;
  estado.nombre = cfg.name || 'Envío';
  estado.recipients = cfg.recipients || [];
  estado.total = estado.recipients.length;
  estado.cursor = cfg.resumeFrom || 0;
  estado.sent = cfg.sent || 0;
  estado.failed = cfg.failed || 0;
  estado.invalid = cfg.invalid || 0;
  estado.message = cfg.message || '';
  estado.sessionId = cfg.sessionId;
  estado.files = cfg.files || [];
  estado.options = Object.assign(
    { minDelay: 20, maxDelay: 45, longEvery: 10, longMin: 3, longMax: 5, dailyCap: 0, stopAfterFails: 6 },
    cfg.options || {}
  );
  estado.startedAt = cfg.startedAt || Date.now();
  estado.status = 'running';
  estado.error = null;
  pausado = false;
  detenido = false;
  fallosSeguidos = 0;
  enviados = 0;
  ocupado = true;

  await volcar(true);
  if (hooks.onEstado) hooks.onEstado(snapshot());
  bucle(hooks);
  return { ok: true, total: estado.total };
}

export function pausar(hooks) {
  pausado = true;
  estado.status = 'paused';
  volcar(true);
  if (hooks && hooks.onEstado) hooks.onEstado(snapshot());
}

export function reanudar(hooks) {
  if (!estado.cid || !estado.total) return { ok: false, error: 'No hay envío que reanudar.' };
  pausado = false;
  detenido = false;
  estado.error = null;
  estado.status = 'running';
  volcar(true);
  if (!ocupado) {
    ocupado = true;
    bucle(hooks);
  }
  if (hooks && hooks.onEstado) hooks.onEstado(snapshot());
  return { ok: true };
}

export function detener(hooks) {
  detenido = true;
  pausado = false;
  estado.status = 'stopped';
  volcar(true);
  if (hooks && hooks.onEstado) hooks.onEstado(snapshot());
}

/** Retoma un envío por API que quedó a medias (panel cerrado o recarga). */
export async function retomarSiHacia(hooks = {}) {
  const { run } = await chrome.storage.local.get('run');
  if (!run || run.modo !== 'api' || !run.cid) return false;
  if (run.status !== 'running' && run.status !== 'paused') return false;
  if (ocupado) return false;

  const key = 'payload:' + run.cid;
  const got = await chrome.storage.local.get(key);
  const p = got[key];
  if (!p) return false;

  estado.cid = run.cid;
  estado.nombre = p.name || run.name;
  estado.recipients = p.recipients || [];
  estado.total = estado.recipients.length;
  estado.cursor = run.cursor || 0;
  estado.sent = run.sent || 0;
  estado.failed = run.failed || 0;
  estado.invalid = run.invalid || 0;
  estado.message = p.message || '';
  estado.options = p.options || {};
  estado.sessionId = p.sessionId;
  estado.files = [];
  estado.startedAt = p.startedAt || run.startedAt;
  estado.status = 'paused';
  estado.error = 'Se cerró el panel a mitad del envío. Reanudar continúa donde iba.';
  pausado = true;
  detenido = false;
  await volcar(true);
  if (hooks.onEstado) hooks.onEstado(snapshot());
  return true;
}

async function bucle(hooks) {
  try {
    for (let i = estado.cursor; i < estado.total; i++) {
      if (detenido) break;
      while (pausado && !detenido) await dormir(400);
      if (detenido) break;

      const o = estado.options;
      if (o.dailyCap > 0) {
        const usado = await cupoUsado();
        if (usado >= o.dailyCap) {
          estado.status = 'stopped';
          estado.error = 'Se alcanzó el cupo diario de ' + o.dailyCap + ' mensajes.';
          if (hooks.onAlerta) hooks.onAlerta(estado.error, 'warn');
          break;
        }
      }

      const r = estado.recipients[i];
      estado.current = { i, phone: r.phone, name: r.name || '' };
      if (hooks.onEstado) hooks.onEstado(snapshot());
      await volcar();

      const t0 = Date.now();
      try {
        const texto = render(estado.message, r).trim();
        if (texto) await ow.enviarTexto(estado.sessionId, r.phone, texto);

        for (const f of estado.files) {
          const buf = await f.blob.arrayBuffer();
          await ow.enviarArchivo(estado.sessionId, r.phone, {
            base64: bytesAB64(buf),
            mimetype: f.type,
            filename: f.name,
            caption: estado.files.length === 1 && o.mediaMode === 'caption' ? texto : undefined,
          });
        }

        if (!texto && !estado.files.length) {
          estado.invalid++;
          await marcar(i, 4, 'mensaje vacío');
          if (hooks.onResultado) hooks.onResultado({ i, phone: r.phone, name: r.name, code: 4, note: 'mensaje vacío', ms: Date.now() - t0 });
        } else {
          estado.sent++;
          enviados++;
          fallosSeguidos = 0;
          await cupoSumar();
          await marcar(i, 1);
          if (hooks.onResultado) hooks.onResultado({ i, phone: r.phone, name: r.name, code: 1, note: '', ms: Date.now() - t0 });
        }
      } catch (e) {
        estado.failed++;
        fallosSeguidos++;
        const msg = (e && e.message) || String(e);
        await marcar(i, 2, msg);
        if (hooks.onResultado) hooks.onResultado({ i, phone: r.phone, name: r.name, code: 2, note: msg, ms: Date.now() - t0 });

        // sesión caída o clave mala: parar en vez de quemar la lista
        if (/401|403|session|not ready|not connected|logged out|disconnected/i.test(msg) && fallosSeguidos >= 2) {
          estado.status = 'error';
          estado.error = 'La cuenta dejó de responder: ' + msg;
          if (hooks.onAlerta) hooks.onAlerta(estado.error, 'error');
          break;
        }
        if (o.stopAfterFails > 0 && fallosSeguidos >= o.stopAfterFails) {
          estado.status = 'paused';
          pausado = true;
          estado.error = 'Pausado tras ' + fallosSeguidos + ' fallos seguidos: ' + msg;
          if (hooks.onAlerta) hooks.onAlerta(estado.error, 'error');
          break;
        }
      }

      estado.cursor = i + 1;
      await volcar(true);

      if (i < estado.total - 1 && !detenido) {
        const espera = siguienteEspera(o);
        if (hooks.onEspera) hooks.onEspera(espera);
        let transcurrido = 0;
        while (transcurrido < espera && !detenido) {
          await dormir(Math.min(500, espera - transcurrido));
          transcurrido += 500;
          if (pausado) {
            while (pausado && !detenido) await dormir(400);
            transcurrido = espera;
          }
        }
      }
    }
  } catch (e) {
    estado.status = 'error';
    estado.error = (e && e.message) || String(e);
    if (hooks.onAlerta) hooks.onAlerta(estado.error, 'error');
  }

  if (estado.status === 'running') estado.status = detenido ? 'stopped' : 'done';
  estado.current = null;
  ocupado = false;
  await volcar(true);
  await cerrar();
  if (hooks.onEstado) hooks.onEstado(snapshot());
}

async function cerrar() {
  try {
    const { campaigns } = await chrome.storage.local.get('campaigns');
    const lista = Array.isArray(campaigns) ? campaigns : [];
    const resumen = {
      id: estado.cid,
      name: estado.nombre,
      total: estado.total,
      sent: estado.sent,
      failed: estado.failed,
      invalid: estado.invalid,
      status: estado.status,
      startedAt: estado.startedAt,
      endedAt: Date.now(),
      error: estado.error,
      modo: 'api',
    };
    const i = lista.findIndex((c) => c.id === estado.cid);
    if (i >= 0) lista[i] = { ...lista[i], ...resumen };
    else lista.unshift(resumen);
    await chrome.storage.local.set({ campaigns: lista.slice(0, 20) });
  } catch (e) {
    /* noop */
  }
  await hora();
}
