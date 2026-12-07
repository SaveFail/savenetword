/**
 * Prueba del motor de envío (content.js) con WhatsApp simulado.
 * Ejecuta el archivo real cargado en un entorno falso: sin Chrome y sin WhatsApp.
 *
 *   node test/engine.test.mjs
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const src = await readFile(new URL('../extension/content.js', import.meta.url), 'utf8');

/* ── WhatsApp simulado ─────────────────────────────────────────────────── */

function nuevoEntorno(storagePrevio) {
  const storage = storagePrevio || {};
  const enviado = [];
  let pageFiles = [];
  let onMessage = null;
  let msgListener = null;

  const page = {
    ping: () => ({ ok: true, auth: true, ready: true, version: 'fake', number: '584000000000', name: 'Yo' }),
    exists: (phone) => ({ exists: true, jid: phone + '@c.us' }),
    sendText: (jid, text) => {
      enviado.push({ kind: 'text', jid, text });
      return { ok: true, id: 'm1' };
    },
    setFiles: (files) => {
      pageFiles = files;
      return { count: files.length, total: files.reduce((a, f) => a + f.size, 0) };
    },
    clearFiles: () => {
      pageFiles = [];
      return { count: 0 };
    },
    sendFiles: (jid, o) => {
      enviado.push({ kind: 'file', jid, files: pageFiles.map((f) => f.name), caption: o && o.caption });
      return pageFiles.map((f) => ({ ok: true, name: f.name }));
    },
    setVCard: () => ({ ok: true }),
    sendVCard: (jid, c) => {
      enviado.push({ kind: 'vcard', jid, contact: c });
      return { ok: true };
    },
    sendToSelf: () => ({ ok: true }),
    clearFiles2: () => ({ count: 0 }),
  };

  const win = {
    __wasendContent: false,
    addEventListener(type, fn) {
      if (type === 'message') msgListener = fn;
    },
    postMessage(data) {
      if (!data || data.__wasend !== 1 || data.dir !== 'req') return;
      const fn = page[data.method];
      Promise.resolve()
        .then(() => (fn ? fn(...(data.args || [])) : Promise.reject(new Error('método desconocido: ' + data.method))))
        .then(
          (out) => msgListener({ source: win, data: { __wasend: 1, dir: 'res', id: data.id, ok: true, data: out } }),
          (err) => msgListener({ source: win, data: { __wasend: 1, dir: 'res', id: data.id, ok: false, error: String(err.message || err) } })
        );
    },
  };

  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://fake/' + p,
      sendMessage: () => {},
      lastError: null,
      onMessage: {
        addListener(fn) {
          onMessage = fn;
        },
      },
    },
    storage: {
      local: {
        get: async (k) => {
          if (k == null) return { ...storage };
          if (typeof k === 'string') return k in storage ? { [k]: storage[k] } : {};
          if (Array.isArray(k)) {
            const out = {};
            for (const key of k) if (key in storage) out[key] = storage[key];
            return out;
          }
          return {};
        },
        set: async (obj) => Object.assign(storage, JSON.parse(JSON.stringify(obj))),
        remove: async (keys) => [].concat(keys).forEach((k) => delete storage[k]),
        clear: async () => Object.keys(storage).forEach((k) => delete storage[k]),
      },
      onChanged: { addListener() {} },
    },
    tabs: { sendMessage: async () => ({}) },
    scripting: { executeScript: async () => {} },
  };

  globalThis.window = win;
  globalThis.chrome = chrome;
  globalThis.document = { head: { appendChild() {} }, createElement: () => ({}), documentElement: {} };
  globalThis.fileURL = 'https://web.whatsapp.com/';

  new Function(src)();

  const send = (msg) =>
    new Promise((resolve) => {
      const keep = onMessage(msg, { tab: { id: 1 } }, resolve);
      if (keep !== true) resolve(undefined);
    });

  const estado = async () => (await chrome.storage.local.get('run')).run || {};

  const esperar = async (cond, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('tiempo de espera agotado');
  };

  return { storage, enviado, send, estado, esperar, sendChunk: send };
}

const cfgBase = (extra = {}) => ({
  cid: 'c' + Math.random().toString(36).slice(2, 8),
  name: 'Prueba',
  recipients: [
    { phone: '584121234567', name: 'Ana', vars: { Ciudad: 'Caracas' } },
    { phone: '584245551122', name: 'Luis', vars: { Ciudad: 'Maracaibo' } },
    { phone: '584141234567', name: 'María', vars: { Ciudad: 'Valencia' } },
  ],
  message: 'Hola {{nombre}} de {{Ciudad}}',
  options: { minDelay: 0.01, maxDelay: 0.02, longEvery: 0, typing: false, mediaMode: 'separate', stopAfterFails: 5, files: [] },
  startedAt: Date.now(),
  ...extra,
});

const rapido = (o) => ({ minDelay: 0.01, maxDelay: 0.02, longEvery: 0, typing: false, mediaMode: 'separate', stopAfterFails: 5, ...o });

let pass = 0;
const t = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.error('  ✗ ' + name + '\n    ' + (e && e.message));
    process.exitCode = 1;
  }
};

console.log('\nmotor de envío');

await t('envía a todos y resuelve las columnas', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase();
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => (await env.estado()).status === 'done');

  assert.equal(env.enviado.length, 3);
  assert.deepEqual(
    env.enviado.map((e) => e.text),
    ['Hola Ana de Caracas', 'Hola Luis de Maracaibo', 'Hola María de Valencia']
  );
  const st = await env.estado();
  assert.equal(st.sent, 3);
  assert.equal(st.cursor, 3);
  assert.equal(env.storage['res:' + cfg.cid + ':0'], 1);
});

await t('adjuntos: trozo con `mime` llega, se publica y viaja al destinatario', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ options: rapido({ files: ['foto.jpg'] }) });
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);

  const beg = await env.send({ type: 'wasend:files/begin', count: 1 });
  assert.equal(beg.ok, true);
  const trozo = await env.send({
    type: 'wasend:files/chunk',
    fileIndex: 0,
    name: 'foto.jpg',
    mime: 'image/jpeg',
    size: bytes.length,
    offset: 0,
    data: Buffer.from(bytes).toString('base64'),
  });
  assert.equal(trozo.ok, true, 'el trozo debe aceptarse');
  const fin = await env.send({ type: 'wasend:files/end' });
  assert.equal(fin.count, 1, 'debe quedar un archivo en la página');

  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => (await env.estado()).status === 'done');

  const archivos = env.enviado.filter((e) => e.kind === 'file');
  assert.equal(archivos.length, 3);
  assert.deepEqual(archivos[0].files, ['foto.jpg']);
  const textos = env.enviado.filter((e) => e.kind === 'text');
  assert.equal(textos.length, 3, 'en «mensaje aparte» el texto va por su lado');
});

await t('pie de foto: el texto es el pie y no se manda aparte', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ options: rapido({ files: ['foto.jpg'], mediaMode: 'caption' }) });
  await env.send({ type: 'wasend:files/begin', count: 1 });
  await env.send({
    type: 'wasend:files/chunk',
    fileIndex: 0,
    name: 'foto.jpg',
    mime: 'image/jpeg',
    size: 3,
    offset: 0,
    data: Buffer.from([9, 9, 9]).toString('base64'),
  });
  await env.send({ type: 'wasend:files/end' });
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => (await env.estado()).status === 'done');

  assert.equal(env.enviado.filter((e) => e.kind === 'text').length, 0);
  const files = env.enviado.filter((e) => e.kind === 'file');
  assert.equal(files.length, 3);
  assert.equal(files[0].caption, 'Hola Ana de Caracas');
});

await t('mensaje vacío y sin adjuntos no cuenta como enviado', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ message: '', options: rapido({}) });
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => (await env.estado()).status === 'done');

  const st = await env.estado();
  assert.equal(st.sent, 0);
  assert.equal(env.storage['res:' + cfg.cid + ':0'], 4);
  assert.equal(env.enviado.length, 0);
});

await t('detener y reanudar continúa desde el cursor', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ options: rapido({ minDelay: 0.15, maxDelay: 0.2 }) });
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => env.enviado.length >= 1);
  await env.send({ type: 'wasend:run/stop' });
  await env.esperar(async () => (await env.estado()).status === 'stopped');

  const antes = env.enviado.length;
  await env.send({ type: 'wasend:run/resume' });
  await env.esperar(async () => (await env.estado()).status === 'done');
  assert.equal(env.enviado.length, 3);
  assert.ok(antes < 3);
});

await t('un segundo inicio no cambia los adjuntos del que está en curso', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ options: rapido({ minDelay: 0.1, maxDelay: 0.12 }) });
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => env.enviado.length >= 1);
  const r = await env.send({ type: 'wasend:run/start', config: cfgBase() });
  assert.equal(r.ok, false);
  const f = await env.send({ type: 'wasend:files/begin', count: 1 });
  assert.equal(f.ok, false, 'no debe dejar tocar adjuntos en curso');
  await env.esperar(async () => (await env.estado()).status === 'done', 10000);
});

await t('tarjeta de contacto con número venezolano normalizado', async () => {
  const env = nuevoEntorno();
  const cfg = cfgBase({ vcard: { name: 'Carlos', phone: '0412-1234567' }, options: rapido({}) });
  await env.send({ type: 'wasend:run/start', config: cfg });
  await env.esperar(async () => (await env.estado()).status === 'done');
  const vc = env.enviado.filter((e) => e.kind === 'vcard');
  assert.equal(vc.length, 3);
  assert.equal(vc[0].contact.phone, '584121234567');
});

await t('tras recargar la pestaña, reanudar continúa el mismo envío', async () => {
  const uno = nuevoEntorno();
  const cfg = cfgBase({ options: rapido({ minDelay: 0.15, maxDelay: 0.2 }) });
  await uno.send({ type: 'wasend:run/start', config: cfg });
  await uno.esperar(async () => uno.enviado.length >= 1);
  await uno.send({ type: 'wasend:run/stop' });
  await uno.esperar(async () => (await uno.estado()).status === 'stopped');
  const cursor = (await uno.estado()).cursor;

  // nueva página de WhatsApp: el script se vuelve a ejecutar con la misma memoria
  const dos = nuevoEntorno(uno.storage);
  await dos.esperar(async () => {
    const st = await dos.estado();
    return st.status === 'paused' && st.total === 3;
  });

  const trasCargar = await dos.estado();
  assert.equal(trasCargar.cid, cfg.cid);
  assert.equal(trasCargar.total, 3);

  await dos.send({ type: 'wasend:run/resume' });
  await dos.esperar(async () => {
    const st = await dos.estado();
    return st.status === 'done' && st.sent === 3;
  });
  assert.ok(cursor >= 1);
});

console.log(`\n${pass} pruebas del motor correctas\n`);
