/*!
 * inject.js — corre en el contexto de la página (web.whatsapp.com).
 * Expone una API mínima y segura sobre WPPConnect wa-js (Apache-2.0).
 * El content script le habla por postMessage; aquí no se toca el DOM.
 */
(function () {
  'use strict';
  if (window.__WASEND_PAGE__) return;
  window.__WASEND_PAGE__ = true;

  const VERSION = '1.0.0';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* --- almacén de adjuntos (los blobs viven aquí, no se recopian) --- */
  /** @type {File[]} */
  let files = [];
  let vcard = null;

  /* --- espera a que wa-js esté listo --- */
  let readyPromise = null;
  function whenReady(timeout = 90000) {
    if (!readyPromise) {
      readyPromise = (async () => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          const W = window.WPP;
          if (W && W.chat && typeof W.chat.sendTextMessage === 'function' && (W.isFullReady || W.isReady)) {
            return W;
          }
          await sleep(200);
        }
        throw new Error('wa-js no terminó de cargar');
      })();
    }
    return readyPromise;
  }

  function meInfo() {
    try {
      const W = window.WPP;
      const wid = W.conn.getMyUserWid && W.conn.getMyUserWid();
      const push = W.profile && W.profile.getMyProfileName ? W.profile.getMyProfileName() : null;
      return {
        number: wid && wid.user ? wid.user : null,
        name: push || null,
      };
    } catch (e) {
      return { number: null, name: null };
    }
  }

  /* --- utilidades --- */
  function normJid(jid) {
    if (!jid) return null;
    return String(jid).includes('@') ? String(jid) : String(jid) + '@c.us';
  }

  async function exists(phone) {
    const W = await whenReady();
    const jid = normJid(phone);
    try {
      const res = await W.contact.queryWidExists(jid);
      if (!res || !res.wid) return { exists: false, jid: null, biz: false, lid: null };
      return {
        exists: true,
        jid: res.wid._serialized,
        server: res.wid.server,
        biz: !!res.biz,
        verified: res.bizInfo && res.bizInfo.verifiedName ? res.bizInfo.verifiedName.name : null,
        lid: res.lid && res.lid._serialized ? res.lid._serialized : null,
      };
    } catch (e) {
      // Un error de red no significa "no existe": lo marcamos como desconocido.
      throw new Error('no se pudo verificar el número: ' + (e && e.message ? e.message : e));
    }
  }

  async function sendText(jid, text, opts = {}) {
    const W = await whenReady();
    if (!text) return { ok: false, error: 'texto vacío' };
    const out = await W.chat.sendTextMessage(normJid(jid), text, {
      createChat: true,
      waitForAck: opts.waitForAck !== false,
      delay: opts.delay || 0,
      linkPreview: opts.preview !== false,
    });
    return { ok: true, id: out && out.id, ack: out && out.ack };
  }

  async function sendFiles(jid, opts = {}) {
    const W = await whenReady();
    const target = normJid(jid);
    const results = [];
    for (const f of files) {
      try {
        const out = await W.chat.sendFileMessage(target, f, {
          type: 'auto-detect',
          filename: f.name,
          caption: opts.caption || undefined,
          waitForAck: true,
        });
        results.push({ ok: true, name: f.name, id: out && out.id });
      } catch (e) {
        results.push({ ok: false, name: f.name, error: e && e.message ? e.message : String(e) });
      }
    }
    return results;
  }

  async function sendVCard(jid, contact) {
    const W = await whenReady();
    const num = String(contact.phone || '').replace(/\D/g, '');
    if (!num) return { ok: false, error: 'teléfono de la tarjeta vacío' };
    const out = await W.chat.sendVCardContactMessage(normJid(jid), {
      id: num + '@c.us',
      name: contact.name || num,
    });
    return { ok: true, id: out && out.id };
  }

  async function checkAuth() {
    try {
      const W = window.WPP;
      if (!W || !W.conn) return { ready: false, auth: false };
      const auth = !!(W.conn.isAuthenticated && W.conn.isAuthenticated());
      const info = auth ? meInfo() : { number: null, name: null };
      return {
        ready: !!(W.isFullReady || W.isReady),
        auth,
        version: W.version || null,
        supported: W.supportedWhatsappWeb || null,
        ...info,
      };
    } catch (e) {
      return { ready: false, auth: false, error: String(e) };
    }
  }

  async function sendToSelf(text) {
    const W = await whenReady();
    const wid = W.conn.getMyUserWid();
    if (!wid) throw new Error('no se pudo leer tu número');
    const out = await W.chat.sendTextMessage(wid._serialized, text, { waitForAck: true });
    return { ok: true, id: out && out.id, to: wid._serialized };
  }

  const methods = {
    async ping() {
      const st = await checkAuth();
      return { ok: true, version: VERSION, ...st };
    },
    auth: checkAuth,
    exists: (p) => exists(p),
    sendText: (jid, text, o) => sendText(jid, text, o),
    setFiles: async (list) => {
      files = (list || []).filter(Boolean);
      return { count: files.length, total: files.reduce((a, f) => a + (f.size || 0), 0) };
    },
    clearFiles: async () => {
      files = [];
      return { count: 0 };
    },
    listFiles: async () => files.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    sendFiles: (jid, o) => sendFiles(jid, o),
    setVCard: async (c) => {
      vcard = c || null;
      return { ok: true };
    },
    sendVCard: (jid, c) => sendVCard(jid, c || vcard),
    sendToSelf,
    myNumber: async () => {
      const W = await whenReady();
      const wid = W.conn.getMyUserWid();
      return wid ? wid.user : null;
    },
  };

  window.addEventListener('message', async (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.__wasend !== 1 || d.dir !== 'req') return;
    const reply = (ok, data, error) =>
      window.postMessage({ __wasend: 1, dir: 'res', id: d.id, ok, data, error }, '*');
    const fn = methods[d.method];
    if (!fn) return reply(false, null, 'método desconocido: ' + d.method);
    try {
      const data = await fn(...(d.args || []));
      reply(true, data);
    } catch (e) {
      reply(false, null, (e && e.message) || String(e));
    }
  });

  // avisa al content script de que el puente está arriba
  window.postMessage({ __wasend: 1, dir: 'hello', version: VERSION }, '*');
})();
