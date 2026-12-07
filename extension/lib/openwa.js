/**
 * Cliente de OpenWA (el gateway de WhatsApp que corre en este equipo).
 *
 * Permite tener varias cuentas con sesión propia, cada una vinculada por QR
 * desde el panel. La API vive en 127.0.0.1 y se autentica con X-API-Key.
 */

const DEFAULTS = { url: 'http://127.0.0.1:2785', key: '' };

let cfg = { ...DEFAULTS };

export function configure(c = {}) {
  cfg = { ...cfg, ...c };
  if (cfg.url) cfg.url = String(cfg.url).replace(/\/+$/, '');
}

export function configActual() {
  return { ...cfg };
}

async function req(path, { method = 'GET', body, timeout = 20000 } = {}) {
  if (!cfg.key) throw new Error('Falta la clave de OpenWA (Ajustes).');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(cfg.url + path, {
      method,
      headers: {
        'X-API-Key': cfg.key,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const texto = await res.text();
    let data = null;
    try {
      data = texto ? JSON.parse(texto) : null;
    } catch (e) {
      data = texto;
    }
    if (!res.ok) {
      const detalle = (data && (data.message || data.error)) || ('HTTP ' + res.status);
      throw new Error(Array.isArray(detalle) ? detalle.join(', ') : detalle);
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('OpenWA no respondió a tiempo');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ── estado del servicio ─────────────────────────────────────────────────── */

export const infra = () => req('/api/infra/status');

/* ── sesiones ────────────────────────────────────────────────────────────── */

export const sesiones = () => req('/api/sessions');
export const sesion = (id) => req('/api/sessions/' + id);
export const crear = (name) => req('/api/sessions', { method: 'POST', body: { name } });
export const arrancar = (id) => req('/api/sessions/' + id + '/start', { method: 'POST', timeout: 45000 });
export const parar = (id) => req('/api/sessions/' + id + '/stop', { method: 'POST' });
export const desconectar = (id) => req('/api/sessions/' + id + '/logout', { method: 'POST' });
export const borrar = (id) => req('/api/sessions/' + id, { method: 'DELETE' });
export const qr = (id) => req('/api/sessions/' + id + '/qr');

/* ── envío ───────────────────────────────────────────────────────────────── */

export function jid(phone) {
  const n = String(phone).replace(/\D/g, '').replace(/^0+/, '');
  return n + '@c.us';
}

export function enviarTexto(id, phone, text) {
  return req('/api/sessions/' + id + '/messages/send-text', {
    method: 'POST',
    body: { chatId: jid(phone), text },
    timeout: 45000,
  });
}

/** Elige el endpoint según el tipo de archivo y manda el contenido en base64. */
export function enviarArchivo(id, phone, { base64, mimetype, filename, caption }) {
  const tipo = String(mimetype || '');
  const punto = tipo.startsWith('image/')
    ? 'send-image'
    : tipo.startsWith('video/')
      ? 'send-video'
      : tipo.startsWith('audio/')
        ? 'send-audio'
        : 'send-document';
  return req('/api/sessions/' + id + '/messages/' + punto, {
    method: 'POST',
    body: {
      chatId: jid(phone),
      base64,
      mimetype: tipo || 'application/octet-stream',
      filename,
      ...(caption ? { caption } : {}),
    },
    timeout: 120000,
  });
}

export function enviarContacto(id, phone, contacto) {
  return req('/api/sessions/' + id + '/messages/send-contact', {
    method: 'POST',
    body: {
      chatId: jid(phone),
      contacts: [
        {
          name: contacto.name || contacto.phone,
          number: String(contacto.phone).replace(/\D/g, ''),
        },
      ],
    },
    timeout: 45000,
  });
}

/** Prueba rápida: lista de sesiones con la clave puesta. */
export async function probar(c = {}) {
  configure(c);
  const lista = await sesiones();
  const info = await infra().catch(() => null);
  return { sesiones: lista, motor: info && info.engine ? info.engine.type : null };
}
