/*!
 * content.js — motor de envío. Corre en el mundo aislado de web.whatsapp.com.
 *
 * Por qué aquí y no en el panel lateral: mientras la pestaña de WhatsApp Web
 * esté abierta este script sigue vivo. Si cierras el panel, el envío continúa.
 *
 * Habla con el puente de la página (inject.js) por postMessage y guarda el
 * progreso en chrome.storage.local para que el panel lo lea sin depender de
 * mensajes en vivo.
 */
(() => {
  'use strict';
  if (window.__wasendContent) return;
  window.__wasendContent = true;

  const VERSION = '1.0.0';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  /* ───────────────────────── puente con la página ───────────────────────── */

  let seq = 0;
  const pending = new Map();
  const boot = { injected: false, hello: false, error: null, lastPing: 0, status: null };

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.__wasend !== 1) return;
    if (d.dir === 'hello') {
      boot.hello = true;
      return;
    }
    if (d.dir !== 'res') return;
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if (d.ok) p.resolve(d.data);
    else p.reject(new Error(d.error || 'error de la página'));
  });

  function page(method, ...args) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error('sin respuesta de WhatsApp Web (' + method + ')'));
      }, 240000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        window.postMessage({ __wasend: 1, dir: 'req', id, method, args }, '*');
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(e);
      }
    });
  }

  function injectScript(file) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = chrome.runtime.getURL(file);
      s.async = false;
      s.onload = () => {
        s.remove();
        resolve();
      };
      s.onerror = () => {
        s.remove();
        reject(new Error('no se pudo inyectar ' + file));
      };
      (document.head || document.documentElement).appendChild(s);
    });
  }

  async function ensureBridge() {
    if (boot.injected && boot.hello) return;
    try {
      await injectScript('vendor/wppconnect-wa.js');
      await injectScript('inject.js');
    } catch (e) {
      /* se intentará por el service worker */
    }
    boot.injected = true;

    for (let i = 0; i < 12 && !boot.hello; i++) await sleep(250);

    // La CSP de WhatsApp puede bloquear <script src>: el service worker inyecta
    // en el mundo MAIN, que no está sujeto a la política de la página.
    if (!boot.hello) {
      try {
        await chrome.runtime.sendMessage({ type: 'wasend:injectFallback' });
      } catch (e) {
        /* sin service worker */
      }
      for (let i = 0; i < 24 && !boot.hello; i++) await sleep(250);
    }
    if (!boot.hello) boot.injected = false; // permite reintentar al siguiente ping
  }

  async function status() {
    try {
      await ensureBridge();
      const st = await page('ping');
      boot.status = st;
      boot.error = null;
      boot.lastPing = Date.now();
      return { ok: true, ...st };
    } catch (e) {
      boot.error = String(e && e.message ? e.message : e);
      return { ok: false, error: boot.error, injected: boot.injected };
    }
  }

  /* ──────────────────────────── utilidades ──────────────────────────────── */

  function normPhone(raw, defaultCc = '58') {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    // notación científica de Excel/CSV: 4.123571807E9
    if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) s = n.toFixed(0);
    }
    let d = s.replace(/[^\d+]/g, '');
    if (!d) return null;
    d = d.replace(/^\+/, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('0') && d.length === 11) d = defaultCc + d.slice(1);
    else if (d.length === 10 && /^4/.test(d)) d = defaultCc + d;
    if (d.length < 8 || d.length > 15) return null;
    return d;
  }

  const keyOf = (v) =>
    String(v == null ? '' : v)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

  function pick(obj, key) {
    if (!obj) return '';
    if (obj[key] !== undefined && obj[key] !== null) return String(obj[key]);
    const nk = keyOf(key);
    for (const kk of Object.keys(obj)) {
      if (keyOf(kk) === nk) return String(obj[kk] == null ? '' : obj[kk]);
    }
    return '';
  }

  function render(template, r) {
    if (!template) return '';
    let out = String(template);
    out = out.replace(/\{\{\s*([^{}|]+?)\s*\}\}/g, (m, key) => {
      const k = key.trim().toLowerCase();
      if (k === 'telefono' || k === 'phone' || k === 'numero' || k === 'número') return r.phone || '';
      if (k === 'nombre' || k === 'name') return r.name || pick(r.vars, 'nombre') || '';
      if (/^\d+$/.test(k)) return pick(r.vars, Object.keys(r.vars || {})[Number(k) - 1]) || '';
      const v = pick(r.vars, k);
      return v !== '' ? v : '';
    });
    out = out.replace(/\{([^{}]*\|[^{}]*)\}/g, (m, group) => {
      const parts = group.split('|');
      return parts[Math.floor(Math.random() * parts.length)];
    });
    return out;
  }

  const listeners = new Set();
  function emit(event) {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch (e) {
        /* noop */
      }
    }
    try {
      chrome.runtime.sendMessage({ type: 'wasend:event', event }, () => void chrome.runtime.lastError);
    } catch (e) {
      /* panel cerrado */
    }
  }

  /* ─────────────────────────── estado del envío ─────────────────────────── */

  const run = {
    cid: null,
    name: '',
    status: 'idle', // idle | running | paused | stopped | done | error
    recipients: [],
    total: 0,
    cursor: 0,
    sent: 0,
    failed: 0,
    invalid: 0,
    startedAt: 0,
    updatedAt: 0,
    current: null,
    message: '',
    options: null,
    vcard: null,
    error: null,
  };

  let paused = false;
  let stopped = false;
  let busy = false;
  let starting = false;
  let streakFailures = 0;
  let sentInRow = 0;
  let envoyes = 0;
  let lastFlush = 0;

  function snapshot() {
    return {
      cid: run.cid,
      name: run.name,
      status: run.status,
      total: run.total,
      cursor: run.cursor,
      sent: run.sent,
      failed: run.failed,
      invalid: run.invalid,
      startedAt: run.startedAt,
      updatedAt: run.updatedAt || Date.now(),
      current: run.current,
      error: run.error,
      busy: busy || starting,
      version: VERSION,
    };
  }

  async function flush(force) {
    if (!run.cid) return;
    const now = Date.now();
    if (!force && now - lastFlush < 900) return;
    lastFlush = now;
    run.updatedAt = now;
    try {
      await chrome.storage.local.set({ run: snapshot() });
    } catch (e) {
      /* noop */
    }
  }

  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  async function dayUsed() {
    const { day } = await chrome.storage.local.get('day');
    if (!day || day.date !== today()) return 0;
    return day.count || 0;
  }

  async function dayBump() {
    const d = today();
    const { day } = await chrome.storage.local.get('day');
    const count = day && day.date === d ? (day.count || 0) + 1 : 1;
    await chrome.storage.local.set({ day: { date: d, count } });
  }

  function nextDelay(o) {
    const rnd = (a, b) => a + Math.random() * Math.max(0, b - a);
    let ms = rnd(o.minDelay, o.maxDelay) * 1000;
    if (o.longEvery > 0 && envoyes > 0 && envoyes % o.longEvery === 0) {
      ms += rnd(o.longMin, o.longMax) * 60000; // la pausa larga va en minutos
    }
    return Math.round(ms);
  }

  async function markResult(i, code, error) {
    const k = 'res:' + run.cid + ':' + i;
    const payload = { [k]: code };
    if (error) payload['rerr:' + run.cid + ':' + i] = String(error).slice(0, 300);
    try {
      await chrome.storage.local.set(payload);
    } catch (e) {
      /* noop */
    }
  }

  /* ───────────────────────────── bucle ──────────────────────────────────── */

  async function sendOne(r, o) {
    const exists = await page('exists', r.phone);
    if (!exists || !exists.exists || !exists.jid) {
      return { code: 3, note: 'no tiene WhatsApp' };
    }
    const jid = exists.jid;
    const text = render(run.message, r).trim();
    const hasFiles = !!(o.files && o.files.length);
    const asCaption = hasFiles && o.mediaMode === 'caption';
    let enviado = false;

    // con "pie de foto" el texto viaja dentro del adjunto, no se manda aparte
    if (text && !asCaption) {
      const res = await page('sendText', jid, text, {
        delay: o.typing ? Math.round(clamp(text.length * 45, 800, 9000)) : 0,
      });
      if (!res || res.ok === false) throw new Error(res && res.error ? res.error : 'no se pudo enviar el texto');
      enviado = true;
    }

    if (hasFiles) {
      const caption = o.mediaMode === 'caption' ? text : '';
      const res = await page('sendFiles', jid, { caption });
      const bad = (res || []).filter((x) => !x.ok);
      if (bad.length) throw new Error('adjunto: ' + bad[0].error);
      if ((res || []).length) enviado = true;
    }

    if (run.vcard && run.vcard.phone) {
      await page('sendVCard', jid, run.vcard);
      enviado = true;
    }

    if (!enviado) return { code: 4, note: 'mensaje vacío: no se envió nada' };
    return { code: 1, note: '' };
  }

  async function loop() {
    if (busy) return;
    busy = true;
    run.status = 'running';
    await flush(true);
    emit({ kind: 'run', state: snapshot() });

    try {
      for (let i = run.cursor; i < run.total; i++) {
        if (stopped) break;
        while (paused) {
          await sleep(400);
          if (stopped) break;
        }
        if (stopped) break;

        const o = run.options;
        if (o.dailyCap > 0) {
          const used = await dayUsed();
          if (used >= o.dailyCap) {
            run.status = 'stopped';
            run.error = 'Se alcanzó el cupo diario de ' + o.dailyCap + ' mensajes.';
            emit({ kind: 'alert', level: 'warn', text: run.error });
            break;
          }
        }
        if (o.windowEnabled) {
          const h = new Date().getHours() + new Date().getMinutes() / 60;
          const dentro =
            o.windowStart <= o.windowEnd
              ? h >= o.windowStart && h < o.windowEnd
              : h >= o.windowStart || h < o.windowEnd; // franja que cruza medianoche
          if (!dentro) {
            run.status = 'stopped';
            run.error = 'Fuera de la franja horaria configurada.';
            emit({ kind: 'alert', level: 'warn', text: run.error });
            break;
          }
        }

        const r = run.recipients[i];
        run.current = { i, phone: r.phone, name: r.name || '' };
        emit({ kind: 'sending', i, phone: r.phone, name: r.name || '', total: run.total });
        await flush();

        const t0 = Date.now();
        try {
          const res = await sendOne(r, o);
          if (res.code === 1) {
            run.sent++;
            sentInRow++;
            envoyes++;
            streakFailures = 0;
            await dayBump();
          } else {
            run.invalid++;
            sentInRow = 0;
          }
          await markResult(i, res.code, res.note);
          emit({
            kind: 'result',
            i,
            phone: r.phone,
            name: r.name || '',
            code: res.code,
            note: res.note,
            ms: Date.now() - t0,
          });
        } catch (e) {
          run.failed++;
          sentInRow = 0;
          streakFailures++;
          const msg = e && e.message ? e.message : String(e);
          await markResult(i, 2, msg);
          emit({ kind: 'result', i, phone: r.phone, name: r.name || '', code: 2, note: msg, ms: Date.now() - t0 });

          const revisarSesion = streakFailures === 3 || (o.stopAfterFails > 0 && streakFailures >= o.stopAfterFails);
          if (revisarSesion) {
            const st = await status();
            if (st && st.ok && !st.auth) {
              run.status = 'error';
              run.error = 'Tu sesión de WhatsApp Web se cerró. Vuelve a iniciarla y reanuda.';
              emit({ kind: 'alert', level: 'error', text: run.error });
              break;
            }
            if (o.stopAfterFails > 0 && streakFailures >= o.stopAfterFails) {
              run.status = 'paused';
              paused = true;
              run.error = 'Pausado tras ' + streakFailures + ' fallos seguidos: ' + msg;
              emit({ kind: 'alert', level: 'error', text: run.error });
              break;
            }
          }
        }

        run.cursor = i + 1;
        await flush(true);

        if (i < run.total - 1 && !stopped) {
          const wait = nextDelay(o);
          emit({ kind: 'wait', ms: wait });
          let waited = 0;
          while (waited < wait && !stopped) {
            await sleep(Math.min(500, wait - waited));
            waited += 500;
            if (paused) {
              while (paused && !stopped) await sleep(400);
              waited = wait;
            }
          }
        }
      }
    } catch (e) {
      run.status = 'error';
      run.error = e && e.message ? e.message : String(e);
      emit({ kind: 'alert', level: 'error', text: run.error });
    }

    if (run.status === 'running') run.status = stopped ? 'stopped' : 'done';
    run.current = null;
    busy = false;
    await flush(true);
    await finishRun();
    emit({ kind: 'run', state: snapshot() });
  }

  async function finishRun() {
    if (!run.cid) return;
    try {
      const { campaigns } = await chrome.storage.local.get('campaigns');
      const list = Array.isArray(campaigns) ? campaigns : [];
      const idx = list.findIndex((c) => c.id === run.cid);
      const summary = {
        id: run.cid,
        name: run.name,
        total: run.total,
        sent: run.sent,
        failed: run.failed,
        invalid: run.invalid,
        status: run.status,
        startedAt: run.startedAt,
        endedAt: Date.now(),
        error: run.error,
      };
      if (idx >= 0) list[idx] = { ...list[idx], ...summary };
      else list.unshift(summary);
      await chrome.storage.local.set({ campaigns: list.slice(0, 20) });
    } catch (e) {
      /* noop */
    }
  }

  /* ───────────────────── recepción de adjuntos ──────────────────────────── */

  const incoming = { parts: new Map(), count: 0 };

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function pushFilesToPage() {
    const files = [];
    for (const [, entry] of incoming.parts) {
      const blob = new Blob([entry.bytes], { type: entry.type || 'application/octet-stream' });
      files.push(new File([blob], entry.name, { type: entry.type || 'application/octet-stream' }));
    }
    const res = await page('setFiles', files);
    return res;
  }

  /* ─────────────────────────── mensajería ───────────────────────────────── */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
      try {
        switch (msg && msg.type) {
          case 'wasend:ping':
            return sendResponse(await status());

          case 'wasend:files/begin':
            if (busy) return sendResponse({ ok: false, error: 'Hay un envío en curso: no se pueden cambiar los adjuntos.' });
            incoming.parts.clear();
            incoming.count = msg.count || 0;
            await page('clearFiles');
            return sendResponse({ ok: true });

          case 'wasend:files/chunk': {
            const key = msg.name + '#' + msg.fileIndex;
            let entry = incoming.parts.get(key);
            if (!entry) {
              entry = { name: msg.name, type: msg.mime, size: msg.size, bytes: new Uint8Array(msg.size), got: 0 };
              incoming.parts.set(key, entry);
            }
            const chunk = b64ToBytes(msg.data);
            entry.bytes.set(chunk, msg.offset);
            entry.got += chunk.length;
            return sendResponse({ ok: true, got: entry.got, size: entry.size });
          }

          case 'wasend:files/end': {
            const res = await pushFilesToPage();
            return sendResponse({ ok: true, ...res });
          }

          case 'wasend:run/start': {
            const cfg = msg.config || {};
            if (busy || starting) {
              return sendResponse({ ok: false, error: 'Ya hay un envío en curso. Páralo antes de empezar otro.' });
            }
            starting = true;
            run.cid = cfg.cid;
            run.name = cfg.name || 'Envío';
            run.recipients = cfg.recipients || [];
            run.total = run.recipients.length;
            run.cursor = cfg.resumeFrom || 0;
            run.sent = cfg.sent || 0;
            run.failed = cfg.failed || 0;
            run.invalid = cfg.invalid || 0;
            run.message = cfg.message || '';
            run.options = Object.assign(
              {
                minDelay: 20,
                maxDelay: 45,
                longEvery: 10,
                longMin: 3,
                longMax: 5,
                dailyCap: 0,
                typing: true,
                mediaMode: 'separate',
                stopAfterFails: 6,
                files: [],
                windowEnabled: false,
                windowStart: 8,
                windowEnd: 20,
              },
              cfg.options || {}
            );
            run.vcard = cfg.vcard || null;
            run.startedAt = cfg.startedAt || Date.now();
            run.error = null;
            paused = false;
            stopped = false;
            sentInRow = 0;
            streakFailures = 0;

            if (run.vcard && run.vcard.phone) {
              run.vcard = { ...run.vcard, phone: normPhone(run.vcard.phone, '58') || run.vcard.phone };
            }
            if (run.vcard) await page('setVCard', run.vcard);

            // guarda el envío completo para poder retomarlo si se recarga la pestaña
            try {
              await chrome.storage.local.set({
                ['payload:' + run.cid]: {
                  name: run.name,
                  recipients: run.recipients,
                  message: run.message,
                  options: run.options,
                  vcard: run.vcard,
                  startedAt: run.startedAt,
                },
              });
            } catch (e) {
              /* lista enorme: se sigue sin poder reanudar tras recarga */
            }

            emit({ kind: 'run', state: snapshot() });
            loop(); // sin await: responde ya
            starting = false;
            return sendResponse({ ok: true, total: run.total });
          }

          case 'wasend:run/pause':
            paused = true;
            run.status = 'paused';
            await flush(true);
            emit({ kind: 'run', state: snapshot() });
            return sendResponse({ ok: true });

          case 'wasend:run/resume':
            paused = false;
            stopped = false;
            run.error = null;
            if (!busy && run.cid && run.total) {
              if (run.status === 'stopped' || run.status === 'error') run.status = 'running';
              loop();
            } else {
              run.status = 'running';
              await flush(true);
            }
            emit({ kind: 'run', state: snapshot() });
            return sendResponse({ ok: true });

          case 'wasend:run/stop':
            stopped = true;
            paused = false;
            run.status = 'stopped';
            await flush(true);
            emit({ kind: 'run', state: snapshot() });
            return sendResponse({ ok: true });

          case 'wasend:test': {
            const res = await page('sendToSelf', 'Prueba de SaveNetWord ✔ todo funcionando.');
            return sendResponse({ ok: true, ...res });
          }

          case 'wasend:state':
            return sendResponse({ ok: true, state: snapshot() });

          default:
            return sendResponse({ ok: false, error: 'mensaje desconocido' });
        }
      } catch (e) {
        sendResponse({ ok: false, error: e && e.message ? e.message : String(e) });
      }
    })();
    return true; // respuesta asíncrona
  });

  /* ───────────────────── reanudación tras recargar ──────────────────────── */

  (async () => {
    try {
      const { run: saved } = await chrome.storage.local.get('run');
      if (!saved || !saved.cid) return;
      if (saved.status === 'done' || saved.status === 'idle') return;
      const recargadoEnMarcha = saved.status === 'running';

      const key = 'payload:' + saved.cid;
      const got = await chrome.storage.local.get(key);
      const payload = got[key];
      if (!payload) {
        await chrome.storage.local.set({
          run: { ...saved, status: 'paused', error: 'Se recargó la página y no se guardó la lista de este envío. Vuelve a lanzarlo.' },
        });
        return;
      }

      const conAdjuntos = (payload.options && payload.options.files && payload.options.files.length) > 0;
      run.cid = saved.cid;
      run.name = payload.name || saved.name;
      run.recipients = payload.recipients || [];
      run.total = run.recipients.length;
      run.cursor = saved.cursor || 0;
      run.sent = saved.sent || 0;
      run.failed = saved.failed || 0;
      run.invalid = saved.invalid || 0;
      run.startedAt = payload.startedAt || saved.startedAt;
      run.message = payload.message || '';
      run.options = { ...(payload.options || {}), files: conAdjuntos ? [] : (payload.options || {}).files || [] };
      run.vcard = payload.vcard || null;
      paused = true;
      stopped = false;
      run.status = 'paused';
      run.error = conAdjuntos
        ? 'Se recargó la página: los adjuntos se perdieron. Reanudar continúa solo con el texto.'
        : recargadoEnMarcha
          ? 'Se recargó la página de WhatsApp Web a mitad del envío. Reanudar continúa donde iba.'
          : saved.error || null;
      await flush(true);
      emit({ kind: 'run', state: snapshot() });
    } catch (e) {
      /* noop */
    }
  })();

  // aviso al panel de que este script existe
  emit({ kind: 'content', ready: true, version: VERSION });
})();
