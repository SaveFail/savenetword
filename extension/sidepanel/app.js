/**
 * app.js — panel lateral de SaveNetWord.
 * Todo el estado de la campaña vive aquí; el envío lo ejecuta content.js
 * dentro de la pestaña de WhatsApp Web.
 */

import { nf, fmtBytes, escapeHtml, debounce, download, toast, uid, fmtDate, fmtDuration, clamp, normKey } from '../lib/util.js';
import { buildRecipients, parseTable } from '../lib/phone.js';
import { render as renderTemplate, variablesIn, DEFAULT_TEMPLATE, hasSpintax } from '../lib/template.js';
import { toCSV, readTextFile } from '../lib/csv.js';
import { parseXLSX } from '../lib/xlsx.js';
import { assets } from '../lib/db.js';
import { splitRecipients, allVars } from '../lib/split.js';
import { checkUpdate, REPO_URL, INSTALL_CMD } from '../lib/update.js';
import * as ow from '../lib/openwa.js';
import * as apiEngine from '../lib/apiengine.js';

const $ = (id) => document.getElementById(id);
const WA_URL = 'https://web.whatsapp.com/';

const S = {
  recipients: [],
  import: { invalid: 0, duplicated: 0 },
  files: [],
  settings: { cc: '58' },
  templates: [],
  run: null,
  logs: [],
  tabId: null,
  conn: null,
  detail: null,
  view: 'send',
  upd: null,
  origen: 'web',
  cuentaId: null,
  cuentas: [],
};

/* ───────────────────────────── utilidades UI ───────────────────────────── */

let askResolve = null;

function ask(title, text, okLabel = 'Continuar') {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = `<p class="note" style="margin:0">${escapeHtml(text)}</p>`;
  $('modalExport').hidden = true;
  $('modalOk').textContent = okLabel;
  if (!$('modal').open) $('modal').showModal();
  return new Promise((res) => {
    askResolve = res;
  });
}

function closeAsk(value) {
  if (!askResolve) return false;
  const r = askResolve;
  askResolve = null;
  r(value);
  return true;
}

/** Diálogo con un campo numérico. Devuelve el valor o null. */
function askForm(title, html, okLabel, onInput) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modalExport').hidden = true;
  $('modalOk').textContent = okLabel;
  $('modal').showModal();
  const inp = $('askNum');
  if (inp && onInput) {
    const f = () => onInput(inp.value, $('askInfo'));
    inp.addEventListener('input', f);
    f();
  }
  return new Promise((res) => {
    askResolve = (ok) => {
      const valor = ok && inp ? inp.value : null;
      $('modal').close();
      res(valor);
    };
  });
}

/** Celda CSV segura para Excel. `raw` evita el escapado (para ="584…"). */
function celda(v, raw) {
  const t = String(v == null ? '' : v);
  if (raw) return t;
  const safe = /^[=+\-@]/.test(t) ? "'" + t : t;
  return /[";\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

const VIEWS = ['send', 'activity', 'history', 'templates', 'accounts', 'settings'];

function setView(name) {
  if (!VIEWS.includes(name)) name = 'send';
  S.view = name;
  try {
    history.replaceState(null, '', '#' + name);
  } catch (e) {
    /* noop */
  }
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.dataset.view === name));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === name));
  if (name === 'history') renderHistory();
  if (name === 'activity') renderActivity();
  if (name === 'templates') renderTemplates();
  if (name === 'settings') renderDiag();
  if (name === 'accounts') renderSetup();
}

function setConn(ok, text, kind) {
  const el = $('conn');
  el.classList.toggle('ok', ok === true);
  el.classList.toggle('bad', ok === false && kind !== 'idle');
  $('connText').textContent = text;
}

const shortPhone = (p) => {
  const s = String(p || '');
  if (s.length < 9) return s;
  return '+' + s.slice(0, s.length - 7) + ' ' + s.slice(-7, -4) + ' ' + s.slice(-4);
};

/* ───────────────────────────── conexión ────────────────────────────────── */

async function findTab() {
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (!tabs.length) return null;
  let winId = null;
  try {
    winId = (await chrome.windows.getCurrent()).id;
  } catch (e) {
    /* sin ventana actual */
  }
  return tabs.find((t) => t.active && t.windowId === winId) || tabs.find((t) => t.active) || tabs[0];
}

async function tabSend(msg) {
  const tab = await findTab();
  if (!tab) throw new Error('Abre WhatsApp Web en una pestaña');
  S.tabId = tab.id;
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch (e) {
    throw new Error('La pestaña de WhatsApp Web no responde. Pulsa ↻ para recargarla.');
  }
}

async function ping() {
  const tab = await findTab();
  if (!tab) {
    setConn(false, 'Abre WhatsApp Web para empezar', 'idle');
    S.conn = null;
    renderDiag();
    return;
  }
  S.tabId = tab.id;
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'wasend:ping' });
    S.conn = r;
    if (r && r.ok && r.auth) {
      setConn(true, (r.name ? r.name : shortPhone(r.number)) + ' · conectado');
    } else if (r && r.ok) {
      setConn(false, 'Inicia sesión en WhatsApp Web');
    } else {
      setConn(false, 'Recarga la pestaña de WhatsApp (↻)');
    }
  } catch (e) {
    S.conn = null;
    setConn(false, 'Recarga la pestaña de WhatsApp (↻)');
  }
  renderDiag();
  updateStartButton();
}

/* ─────────────────────── destinatarios e importación ───────────────────── */

function rowsToTable(rows) {
  const clean = (rows || []).filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
  if (!clean.length) return { headers: [], rows: [] };
  const first = clean[0].map((c) => String(c ?? '').trim());
  const hasHeader = first.some((c) =>
    /^(telefono|tel[eé]fono|phone|numero|n[uú]mero|celular|movil|m[oó]vil|whatsapp|nombre|name|cliente)$/i.test(c)
  );
  const width = Math.max(...clean.map((r) => r.length));
  const headers = hasHeader
    ? Array.from({ length: width }, (_, i) => first[i] || 'col' + (i + 1))
    : Array.from({ length: width }, (_, i) => 'col' + (i + 1));
  const body = hasHeader ? clean.slice(1) : clean;
  return { headers, rows: body.map((r) => headers.map((_, i) => String(r[i] ?? ''))), hasHeader };
}

/** Suma una tabla a otra alineando por nombre de encabezado. */
function mergeTables(base, extra) {
  if (!base.rows.length) return extra;
  const headers = base.headers.slice();

  if (extra.hasHeader === false) {
    return { headers, rows: [...base.rows, ...extra.rows.map((r) => headers.map((_, i) => String(r[i] ?? '')))] };
  }

  const mapTo = extra.headers.map((h) => {
    const i = headers.findIndex((x) => normKey(x) === normKey(h));
    if (i >= 0) return i;
    headers.push(h);
    return headers.length - 1;
  });

  const rows = extra.rows.map((r) => {
    const out = headers.map(() => '');
    r.forEach((v, j) => {
      if (mapTo[j] != null) out[mapTo[j]] = v;
    });
    return out;
  });

  return { headers, rows: [...base.rows, ...rows], hasHeader: true };
}

function tableToText(table) {
  const lines = [table.headers.join('\t')];
  for (const r of table.rows) lines.push(r.join('\t'));
  return lines.join('\n');
}

function parseNumbers() {
  const text = $('phones').value;
  const table = parseTable(text);
  const { recipients, invalid, duplicated } = buildRecipients(table, { cc: S.settings.cc });
  S.recipients = recipients;
  S.import = { invalid, duplicated };
  renderRecipients();
  renderChips();
  updatePreview();
  updateStartButton();
  saveDraft();
}

function renderRecipients() {
  const n = S.recipients.length;
  $('rcCount').textContent = nf(n);
  const stats = $('rcStats');
  if (!n && !S.import.invalid && !S.import.duplicated) {
    stats.hidden = true;
    $('btnPreviewList').hidden = true;
    $('rcPreview').hidden = true;
    return;
  }
  stats.hidden = false;
  const parts = [`<span class="stat"><b>${nf(n)}</b> listos</span>`];
  if (S.import.duplicated) parts.push(`<span class="stat warn"><b>${nf(S.import.duplicated)}</b> repetidos</span>`);
  if (S.import.invalid) parts.push(`<span class="stat warn"><b>${nf(S.import.invalid)}</b> sin número válido</span>`);
  const vars = n ? Object.keys(S.recipients[0].vars || {}).length : 0;
  if (vars) parts.push(`<span class="stat"><b>${vars}</b> ${vars === 1 ? 'columna' : 'columnas'}</span>`);
  stats.innerHTML = parts.join('');

  $('btnPreviewList').hidden = n === 0;
  $('btnSplit').hidden = n < 2;
  $('btnPreviewList').textContent = $('rcPreview').hidden ? 'Ver la lista' : 'Ocultar la lista';
  if (!$('rcPreview').hidden) {
    const rows = S.recipients.slice(0, 80).map(
      (r) => `<tr><td class="num">${escapeHtml(r.phone)}</td><td>${escapeHtml(r.name || '—')}</td></tr>`
    );
    const more = n > 80 ? `<tr><td colspan="2" style="color:var(--ink-3)">y ${nf(n - 80)} más…</td></tr>` : '';
    $('rcPreview').innerHTML = `<table class="plain"><thead><tr><th>Número</th><th>Nombre</th></tr></thead><tbody>${rows.join('')}${more}</tbody></table>`;
  }
}

function renderChips() {
  const box = $('varChips');
  const keys = S.recipients.length ? Object.keys(S.recipients[0].vars || {}) : [];
  const chips = ['{{nombre}}', '{{telefono}}'];
  const generic = keys.length > 0 && keys.every((k) => /^col\d+$/i.test(k));
  if (generic) {
    for (let i = 1; i <= Math.min(3, keys.length); i++) chips.push('{{' + i + '}}');
  } else {
    keys.forEach((k) => {
      if (!/^(nombre|name|telefono|tel[eé]fono)$/i.test(k) && !/^col\d+$/i.test(k)) chips.push('{{' + k + '}}');
    });
  }
  box.innerHTML = chips
    .slice(0, 10)
    .map((c) => `<button class="chip" data-chip="${escapeHtml(c)}">${escapeHtml(c)}</button>`)
    .join('');
}

function insertAtCursor(el, text) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  el.selectionStart = el.selectionEnd = start + text.length;
  el.focus();
}

/* ───────────────────────── reparto entre cuentas ───────────────────────── */

async function repartir() {
  if (S.recipients.length < 2) {
    toast('Pega o importa una lista primero', 'error');
    return;
  }

  const html = `
    <p class="note" style="margin:0 0 12px">Cada número va a una cuenta según su teléfono, no por
    orden. Si vuelves a repartir la misma lista con el mismo número de cuentas, cada número vuelve
    a caer en la misma, así que nadie recibe el mensaje dos veces.</p>
    <label class="field"><span>Cuentas</span>
      <input id="askNum" class="num" type="number" min="2" max="8" value="3" inputmode="numeric" />
    </label>
    <div class="note" id="askInfo"></div>`;

  const valor = await askForm('Repartir entre cuentas', html, 'Descargar los archivos', (v, info) => {
    const n = clamp(Math.round(Number(v) || 2), 2, 8);
    const grupos = splitRecipients(S.recipients, n);
    info.textContent = grupos
      .map((g, i) => `Cuenta ${i + 1}: ${nf(g.length)}`)
      .join(' · ');
  });
  if (valor == null) return;

  const n = clamp(Math.round(Number(valor) || 2), 2, 8);
  const grupos = splitRecipients(S.recipients, n);
  const cols = allVars(S.recipients);

  for (let i = 0; i < grupos.length; i++) {
    const g = grupos[i];
    const lines = [['Telefono', 'Nombre', ...cols].map((c) => celda(c)).join(';')];
    for (const r of g) {
      const fila = [celda(`="${r.phone}"`, true), celda(r.name || '')];
      for (const c of cols) fila.push(celda(renderTemplate('{{' + c + '}}', r)));
      lines.push(fila.join(';'));
    }
    download(`cuenta-${i + 1}-de-${n}.csv`, lines.join('\r\n'));
    await new Promise((res) => setTimeout(res, 320));
  }

  toast(
    `${n} archivos descargados. Ábrelos, uno por perfil de Chrome. Si Chrome pregunta, permite varias descargas.`,
    'ok',
    6000
  );
}

/* ───────────────────────────── mensaje ─────────────────────────────────── */

function missingVariables(msg) {
  const vars = (S.recipients[0] && S.recipients[0].vars) || {};
  const keys = Object.keys(vars).map((k) => normKey(k));
  return variablesIn(msg).filter((v) => {
    const k = v.toLowerCase();
    if (['nombre', 'name', 'telefono', 'teléfono', 'phone', 'numero', 'número'].includes(k)) return false;
    if (/^\d+$/.test(k)) return Number(k) > keys.length;
    return !keys.includes(normKey(v));
  });
}

function updatePreview() {
  const msg = $('message').value;
  $('charCount').textContent = nf(msg.length) + ' caracteres';
  const box = $('msgPreview');
  const aviso = missingVariables(msg);
  const warn = aviso.length
    ? `<div class="warnline">Sin columna: ${aviso.map((v) => '{{' + escapeHtml(v) + '}}').join(', ')}. Se enviará vacío.</div>`
    : '';
  if (!msg.trim()) {
    box.innerHTML = warn;
    return;
  }
  const r = S.recipients[0] || { phone: '584121234567', name: 'Ana', vars: {} };
  let out = renderTemplate(msg, r);
  if ($('spinOn').checked && !hasSpintax(msg) && out.length < 420) {
    out = out + '\n\n_(aquí irá una variante distinta en cada envío)_';
  }
  box.innerHTML = warn + escapeHtml(out);
}

/* ───────────────────────────── adjuntos ────────────────────────────────── */

async function addFiles(list) {
  for (const f of list) {
    const rec = { id: uid(), name: f.name, size: f.size, type: f.type, blob: f };
    try {
      await assets.put(rec);
    } catch (e) {
      toast('No se pudo guardar el adjunto', 'error');
    }
    S.files.push(rec);
  }
  renderFiles();
}

function renderFiles() {
  const ul = $('fileList');
  ul.innerHTML = S.files
    .map(
      (f) => `<li data-id="${f.id}">
        <span class="fname" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
        <span class="fsize">${fmtBytes(f.size)}</span>
        <button class="fdel" data-del="${f.id}" title="Quitar">✕</button>
      </li>`
    )
    .join('');
  $('mediaMode').hidden = S.files.length === 0;
  $('filesHint').textContent = S.files.length ? `${S.files.length} archivo(s)` : 'opcional';
}

/* ───────────────────────────── opciones ────────────────────────────────── */

// Cada preset: espera entre mensajes y pausa larga (máximo 5 minutos).
const PRESETS = {
  safe: { minDelay: 45, maxDelay: 90, longEvery: 10, longMin: 4, longMax: 5 },
  normal: { minDelay: 20, maxDelay: 45, longEvery: 10, longMin: 3, longMax: 5 },
  fast: { minDelay: 8, maxDelay: 16, longEvery: 15, longMin: 1, longMax: 2 },
};

function readOptions() {
  const o = {
    minDelay: clamp(Number($('minDelay').value) || 20, 3, 900),
    maxDelay: clamp(Number($('maxDelay').value) || 45, 3, 900),
    longEvery: clamp(Math.round(Number($('longEvery').value) || 0), 0, 500),
    longMin: clamp(Number($('longMin').value) || 0, 0, 5),
    longMax: clamp(Number($('longMax').value) || 0, 0, 5),
    dailyCap: clamp(Number($('dailyCap').value) || 0, 0, 100000),
    typing: $('typing').checked,
    stopAfterFails: $('stopFails').checked ? 6 : 0,
    mediaMode: document.querySelector('#mediaMode .on')?.dataset.mode || 'separate',
    windowEnabled: $('windowOn').checked,
    windowStart: clamp(Number($('windowStart').value) || 0, 0, 23),
    windowEnd: clamp(Number($('windowEnd').value) || 23, 1, 24),
    files: S.files.map((f) => f.name),
  };
  if (o.longMin > o.longMax) [o.longMin, o.longMax] = [o.longMax, o.longMin];
  if (o.minDelay > o.maxDelay) [o.minDelay, o.maxDelay] = [o.maxDelay, o.minDelay];
  return o;
}

function estimate() {
  const o = readOptions();
  const n = S.recipients.length;
  if (!n) return 0;
  const avg = (o.minDelay + o.maxDelay) / 2;
  const longs = o.longEvery > 0 ? Math.floor(n / o.longEvery) : 0;
  const longAvg = ((o.longMin + o.longMax) / 2) * 60;
  return Math.round(n * avg + longs * longAvg) * 1000;
}

function updateRhythmSummary() {
  const el = $('rhythmSummary');
  if (!el) return;
  const o = readOptions();
  const active = document.querySelector('#presets button.on');
  const name = active ? active.textContent.trim() : 'A medida';
  const pausa = o.longEvery > 0 ? ` · pausa ${o.longMin}–${o.longMax} min cada ${o.longEvery}` : '';
  el.textContent = `${o.minDelay}–${o.maxDelay} s${pausa}${o.dailyCap ? ' · cupo ' + o.dailyCap : ''}`;
}

function updateEstimate() {
  updateRhythmSummary();
  const ms = estimate();
  const n = S.recipients.length;
  $('sendbarTotal').textContent = n ? `${nf(n)} contacto${n === 1 ? '' : 's'}` : 'Sin destinatarios';
  $('sendbarEta').textContent = n ? `≈ ${fmtDuration(ms)} de envío` : 'Pega o importa una lista';
  if (!n || !ms) {
    $('estimate').textContent = '';
    return;
  }
  const o = readOptions();
  const frase = o.longEvery > 0
    ? `A los ${o.longEvery}, ${o.longEvery * 2}, ${o.longEvery * 3}… mensajes se detiene entre ${o.longMin} y ${o.longMax} minutos.`
    : 'Sin pausa larga: solo la espera entre mensajes.';
  $('estimate').textContent = `${frase} Con este ritmo tardarías unas ${fmtDuration(ms)}.`;
}

function updateStartButton() {
  const tieneCuenta = S.origen !== 'api' || !!S.cuentaId;
  const ok = S.recipients.length > 0 && (!!$('message').value.trim() || S.files.length > 0) && tieneCuenta;
  $('btnStart').disabled = !ok;
  $('btnStart').textContent = S.recipients.length
    ? `Iniciar envío · ${nf(S.recipients.length)}`
    : 'Iniciar envío';
  updateEstimate();
}

/* ───────────────────────────── lanzar ──────────────────────────────────── */

function bytesToB64(bytes) {
  let out = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(out);
}

async function transferFiles(files) {
  if (!files.length) return;
  const beg = await tabSend({ type: 'wasend:files/begin', count: files.length });
  if (!beg || beg.ok === false) throw new Error((beg && beg.error) || 'no se pudieron preparar los adjuntos');
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const buf = new Uint8Array(await f.blob.arrayBuffer());
    const CHUNK = 512 * 1024;
    for (let off = 0; off < buf.length; off += CHUNK) {
      const part = buf.subarray(off, Math.min(off + CHUNK, buf.length));
      const r = await tabSend({
        type: 'wasend:files/chunk',
        fileIndex: fi,
        name: f.name,
        mime: f.type,
        size: buf.length,
        offset: off,
        data: bytesToB64(part),
      });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'no se pudo enviar el adjunto');
    }
  }
  await tabSend({ type: 'wasend:files/end' });
}

function listaFirma(recipients) {
  if (!recipients.length) return '';
  return [recipients.length, recipients[0].phone, recipients[recipients.length - 1].phone].join(':');
}

async function startRun() {
  const btn = $('btnStart');
  btn.disabled = true;
  btn.textContent = 'Preparando…';
  try {
    // si se detuvo a mitad, avisar antes de volver a escribir a los mismos
    const previo = S.run;
    const firma = listaFirma(S.recipients);
    const { lastSig } = await chrome.storage.local.get('lastSig');
    if (
      previo &&
      previo.cid &&
      previo.cursor > 0 &&
      previo.status !== 'idle' &&
      lastSig === firma
    ) {
      const ok = await ask(
        'Ese envío ya iba por la mitad',
        `De estos ${nf(S.recipients.length)} números ya se escribió a ${nf(previo.cursor)}. Si empiezas de nuevo, los primeros recibirán el mensaje otra vez. Para continuar donde quedó, usa Reanudar en Actividad.`,
        'Reenviar a todos'
      );
      if (!ok) {
        btn.disabled = false;
        updateStartButton();
        return;
      }
    }

    if (apiEngine.enMarcha()) throw new Error('Ya hay un envío en curso. Páralo antes de empezar otro.');

    if (S.origen === 'api') {
      if (!S.cuentaId) throw new Error('Elige una cuenta conectada o conecta una en la pestaña Cuentas.');
      const cuenta = S.cuentas.find((c) => c.id === S.cuentaId);
      if (!cuenta || cuenta.status !== 'ready') throw new Error('Esa cuenta no está conectada.');
    } else {
      const tab = await findTab();
      if (!tab) throw new Error('Abre WhatsApp Web en una pestaña y espera a que cargue.');
      const estado = await chrome.tabs.sendMessage(tab.id, { type: 'wasend:state' }).catch(() => null);
      if (estado && estado.ok && estado.state && estado.state.busy) {
        throw new Error('Ya hay un envío en curso. Páralo antes de empezar otro.');
      }
      const conn = await chrome.tabs.sendMessage(tab.id, { type: 'wasend:ping' }).catch(() => null);
      if (!conn || !conn.ok) throw new Error('La pestaña de WhatsApp Web aún no responde. Pulsa ↻ para recargarla.');
      if (!conn.auth) throw new Error('Inicia sesión en WhatsApp Web antes de enviar.');
    }

    const cid = uid();
    const recipients = S.recipients.map((r) => ({ phone: r.phone, name: r.name, vars: r.vars }));

    // guarda la lista para poder exportar y revisar el detalle después
    try {
      await chrome.storage.local.set({
        ['list:' + cid]: recipients.map((r) => [r.phone, r.name || '', r.vars || {}]),
      });
    } catch (e) {
      /* si no cabe, seguimos: el detalle mostrará menos datos */
    }

    btn.textContent = 'Iniciando…';
    const config = {
      cid,
      name: (S.recipients[0]?.name ? 'Envío a ' + S.recipients[0].name : 'Envío') + ' · ' + new Date().toLocaleDateString('es-VE'),
      recipients,
      message: $('message').value,
      options: readOptions(),
      vcard: $('vcardOn').checked ? { name: $('vcardName').value.trim(), phone: $('vcardPhone').value.trim() } : null,
      startedAt: Date.now(),
      modo: S.origen,
    };

    await chrome.storage.local.set({ lastSig: firma }).catch(() => {});

    // guarda el texto y los adjuntos para poder reintentar más tarde
    await chrome.storage.local
      .set({ ['cfg:' + cid]: { message: config.message, options: config.options, vcard: config.vcard, files: S.files.map((f) => ({ id: f.id, name: f.name })) } })
      .catch(() => {});

    if (S.origen === 'api') {
      const files = S.files.map((f) => ({ name: f.name, type: f.type, size: f.size, blob: f.blob }));
      await chrome.storage.local.set({
        ['payload:' + cid]: {
          name: config.name,
          recipients,
          message: config.message,
          options: config.options,
          sessionId: S.cuentaId,
          startedAt: config.startedAt,
        },
      });
      const r = await apiEngine.iniciar(
        { ...config, sessionId: S.cuentaId, files },
        HOOKS()
      );
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo iniciar');
    } else {
      btn.textContent = S.files.length ? 'Subiendo adjuntos…' : 'Iniciando…';
      await transferFiles(S.files);
      const res = await tabSend({ type: 'wasend:run/start', config });
      if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo iniciar');
    }

    S.logs = [];
    $('log').innerHTML = '';
    $('tabDot').hidden = false;
    setView('activity');
    toast('Envío iniciado', 'ok');
    cleanupOldLists();
  } catch (e) {
    toast(e.message || 'No se pudo iniciar', 'error', 4200);
  } finally {
    btn.disabled = false;
    updateStartButton();
  }
}

async function cleanupOldLists() {
  try {
    const all = await chrome.storage.local.get(null);
    const lists = Object.keys(all)
      .filter((k) => k.startsWith('list:'))
      .sort();
    const keep = new Set(lists.slice(-20).map((k) => k.slice(5)));
    // todo lo que cuelga de un envío que ya no se guarda
    const drop = Object.keys(all).filter((k) => {
      const m = k.match(/^(?:list|cfg|payload|res|rerr):([^:]+)/);
      return m && !keep.has(m[1]);
    });
    if (drop.length) await chrome.storage.local.remove(drop);
  } catch (e) {
    /* noop */
  }
}

/* ───────────────────────────── actividad ───────────────────────────────── */

function renderActivity() {
  const r = S.run || {};
  const total = r.total || 0;
  const done = r.cursor || 0;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const stateEl = $('runState');
  const st = r.status || 'idle';
  const labels = {
    idle: 'Sin envío',
    running: 'En curso',
    paused: 'Pausado',
    stopped: 'Detenido',
    done: 'Terminado',
    error: 'Error',
  };
  stateEl.textContent = labels[st] || st;
  stateEl.className = 'state ' + st;
  $('runName').textContent = r.name || '—';
  $('runPct').textContent = pct + ' %';
  $('runBar').style.width = pct + '%';
  $('nSent').textContent = nf(r.sent);
  $('nFail').textContent = nf(r.failed);
  $('nInvalid').textContent = nf(r.invalid);
  $('nLeft').textContent = nf(Math.max(0, total - done));

  const note = $('runNote');
  note.hidden = !r.error;
  note.textContent = r.error || '';

  const running = st === 'running';
  const paused = st === 'paused';
  $('btnPause').hidden = !running;
  $('btnResume').hidden = !(paused || st === 'stopped' || st === 'error') || !total || done >= total;
  $('btnStop').hidden = !(running || paused);
  $('btnRetry').hidden = !(r.failed > 0) && !(r.invalid > 0);
  $('tabDot').hidden = !running;
  logEmpty();
}

function logEmpty() {
  const ul = $('log');
  if (ul.children.length === 0) {
    ul.innerHTML = '<li class="empty">Aquí irá apareciendo cada mensaje con su resultado.</li>';
  }
}

function logLine(ev) {
  const ul = $('log');
  if (ul.querySelector('.empty')) ul.innerHTML = '';
  const li = document.createElement('li');
  const map = {
    1: ['ok', 'enviado'],
    2: ['fail', 'falló'],
    3: ['invalid', 'sin WhatsApp'],
  };
  const [cls, label] = map[ev.code] || ['invalid', '—'];
  li.innerHTML = `<span class="mark ${cls}"></span>
    <span class="who" title="${escapeHtml(ev.note || '')}">${escapeHtml(ev.name || shortPhone(ev.phone))}</span>
    <span class="when">${label}</span>`;
  ul.prepend(li);
  while (ul.children.length > 400) ul.lastChild.remove();
  $('logCount').textContent = S.logs.length ? `${S.logs.length} eventos` : '';
}

/* ───────────────────────────── historial ───────────────────────────────── */

const STATE_ES = {
  running: 'en curso',
  paused: 'pausado',
  stopped: 'detenido',
  done: 'terminado',
  error: 'con fallos',
  idle: 'sin empezar',
};

async function renderHistory() {
  const { campaigns } = await chrome.storage.local.get('campaigns');
  const list = Array.isArray(campaigns) ? campaigns : [];
  const ul = $('hlist');
  if (!list.length) {
    ul.innerHTML = '<li class="empty-row">Todavía no has enviado nada.</li>';
    return;
  }
  ul.innerHTML = list
    .map(
      (c) => `<li><button class="hrow" data-cid="${c.id}">
      <span class="hmain">
        <span class="hname">${escapeHtml(c.name || 'Envío')}</span>
        <span class="hmeta">${fmtDate(c.startedAt || c.endedAt)} · ${STATE_ES[c.status] || ''}</span>
      </span>
      <span class="hcount"><b>${nf(c.sent || 0)}</b>/${nf(c.total || 0)}${
        c.failed ? ` <span style="color:var(--bad)">· ${nf(c.failed)} fall.</span>` : ''
      }</span>
    </button></li>`
    )
    .join('');
}

async function openDetail(cid) {
  const { ['list:' + cid]: list, campaigns } = await chrome.storage.local.get([
    'list:' + cid,
    'campaigns',
  ]);
  const meta = (campaigns || []).find((c) => c.id === cid) || {};
  const rows = Array.isArray(list) ? list : [];
  const keys = rows.map((_, i) => 'res:' + cid + ':' + i);
  const errKeys = rows.map((_, i) => 'rerr:' + cid + ':' + i);
  const data = rows.length ? await chrome.storage.local.get([...keys, ...errKeys]) : {};
  const label = { 1: 'Enviado', 2: 'Falló', 3: 'Sin WhatsApp', 4: 'Omitido' };

  const table = rows
    .map(([phone, name], i) => {
      const code = data['res:' + cid + ':' + i];
      const err = data['rerr:' + cid + ':' + i] || '';
      return `<tr><td class="num">${escapeHtml(phone)}</td><td>${escapeHtml(name || '')}</td>
        <td>${label[code] || '—'}</td><td style="color:var(--ink-3)">${escapeHtml(err)}</td></tr>`;
    })
    .join('');

  S.detail = { cid, meta, rows, data };
  askResolve = null;
  $('modalOk').textContent = 'Cerrar';
  $('modalExport').hidden = false;
  $('modalTitle').textContent = meta.name || 'Detalle';
  $('modalBody').innerHTML = rows.length
    ? `<table class="plain"><thead><tr><th>Número</th><th>Nombre</th><th>Estado</th><th>Nota</th></tr></thead><tbody>${table}</tbody></table>`
    : '<p class="note">No se guardó la lista de este envío (era demasiado grande o se borró).</p>';
  $('modal').showModal();
}

async function exportRun(cid) {
  let rows;
  let data = {};
  if (S.detail && S.detail.cid === cid) {
    rows = S.detail.rows;
    data = S.detail.data;
  } else {
    const got = await chrome.storage.local.get(['list:' + cid, 'campaigns']);
    rows = Array.isArray(got['list:' + cid]) ? got['list:' + cid] : [];
    if (rows.length) {
      const keys = rows.map((_, i) => 'res:' + cid + ':' + i);
      const errKeys = rows.map((_, i) => 'rerr:' + cid + ':' + i);
      data = await chrome.storage.local.get([...keys, ...errKeys]);
    }
  }
  const label = { 1: 'Enviado', 2: 'Falló', 3: 'Sin WhatsApp', 4: 'Omitido' };
  const lines = ['Telefono;Nombre;Estado;Nota'];
  rows.forEach(([phone, name], i) => {
    lines.push(
      [
        celda(`="${phone}"`, true), // Excel lo trata como texto, no como 5,84E+11
        celda(name || ''),
        celda(label[data['res:' + cid + ':' + i]] || ''),
        celda(data['rerr:' + cid + ':' + i] || ''),
      ].join(';')
    );
  });
  const csv = lines.join('\r\n');
  download(`envio-${cid}.csv`, csv);
  toast('CSV descargado', 'ok');
}

async function exportCurrent() {
  const cid = (S.run && S.run.cid) || (S.detail && S.detail.cid);
  if (!cid) return toast('No hay envío que exportar', 'error');
  exportRun(cid);
}

/* ───────────────────────────── plantillas ──────────────────────────────── */

async function renderTemplates() {
  const ul = $('tlist');
  if (!S.templates.length) {
    ul.innerHTML = '<li style="border:0;color:var(--ink-3)">Aún no tienes plantillas guardadas.</li>';
    return;
  }
  ul.innerHTML = S.templates
    .map(
      (t) => `<li data-tid="${t.id}">
      <p>${escapeHtml((t.text || '').slice(0, 180))}</p>
      <button class="btn sm ghost" data-use="${t.id}">Usar</button>
      <button class="fdel" data-del="${t.id}" title="Borrar">✕</button>
    </li>`
    )
    .join('');
}

async function saveTemplates() {
  await chrome.storage.local.set({ templates: S.templates });
}

/* ───────────────────────────── diagnóstico ─────────────────────────────── */

function renderDiag() {
  const c = S.conn || {};
  const rows = [
    ['Motor', c.version ? 'wa-js ' + c.version : 'sin cargar'],
    ['Sesión', c.auth ? 'iniciada' : 'no detectada'],
    ['Cuenta', c.name || (c.number ? shortPhone(c.number) : '—')],
    ['Pestaña', S.tabId ? 'enlazada' : 'no encontrada'],
  ];
  $('diag').innerHTML = rows
    .map(([k, v]) => `<div><span>${k}</span><span>${escapeHtml(v)}</span></div>`)
    .join('');
}

/* ───────────────────── cuentas conectadas por QR ───────────────────────── */

const HOOKS = () => ({
  onEstado: (st) => {
    S.run = st;
    renderActivity();
  },
  onResultado: (ev) => {
    S.logs.push(ev);
    logLine(ev);
  },
  onAlerta: (texto, nivel) => toast(texto, nivel === 'error' ? 'error' : 'info', 5200),
});

const ESTADO_CUENTA = {
  created: 'creada',
  initializing: 'iniciando',
  qr_ready: 'espera QR',
  authenticating: 'vinculando',
  ready: 'conectada',
  disconnected: 'desconectada',
  action_required: 'requiere acción',
  failed: 'falló',
};

function abrirOpenWA() {
  const cfg = S.settings.openwa || {};
  ow.configure(cfg);
  return !!(cfg.url && cfg.key);
}

async function cargarCuentas(silencioso) {
  if (!abrirOpenWA()) {
    S.cuentas = [];
    renderCuentas();
    return;
  }
  try {
    S.cuentas = (await ow.sesiones()) || [];
    $('owaEstado').textContent = 'conectado';
  } catch (e) {
    S.cuentas = [];
    if (!silencioso) toast('OpenWA: ' + e.message, 'error', 4200);
    $('owaEstado').textContent = 'sin respuesta';
  }
  renderCuentas();
  renderOrigen();
}

function renderCuentas() {
  const ul = $('listaCuentas');
  if (!S.cuentas.length) {
    ul.innerHTML = abrirOpenWA()
      ? '<li class="vacio">Ninguna cuenta todavía. Pulsa «Conectar una».</li>'
      : '<li class="vacio">Falta configurar el servidor en Ajustes.</li>';
    return;
  }
  ul.innerHTML = S.cuentas
    .map((c) => {
      const listo = c.status === 'ready';
      return `<li data-id="${c.id}">
        <div class="cuenta-datos">
          <span class="cuenta-nombre">${escapeHtml(c.name)}</span>
          <span class="cuenta-meta">${c.phone ? '+' + escapeHtml(c.phone) : 'sin número'}${c.pushName ? ' · ' + escapeHtml(c.pushName) : ''}</span>
        </div>
        <span class="estado-cuenta ${c.status}">${ESTADO_CUENTA[c.status] || c.status}</span>
        ${listo ? `<button class="btn sm ghost" data-qr="${c.id}">Ver</button>`
                : `<button class="btn sm" data-qr="${c.id}">Conectar</button>`}
        <button class="fdel" data-borrar="${c.id}" title="Eliminar">✕</button>
      </li>`;
    })
    .join('');
}

function renderOrigen() {
  const api = S.origen === 'api';
  $('origenCuentaWrap').hidden = !api;
  const listas = S.cuentas.filter((c) => c.status === 'ready');
  const sel = $('origenCuenta');
  sel.innerHTML = listas.length
    ? listas.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}${c.phone ? ' · +' + escapeHtml(c.phone) : ''}</option>`).join('')
    : '<option value="">(ninguna cuenta conectada)</option>';

  if (S.cuentaId && listas.some((c) => c.id === S.cuentaId)) sel.value = S.cuentaId;
  S.cuentaId = sel.value || null;

  const nota = $('origenNota');
  nota.hidden = !api;
  if (api) {
    nota.textContent = listas.length
      ? 'El envío sale por la API del servidor local. Deja el panel abierto: si lo cierras, queda en pausa.'
      : 'Conecta una cuenta en la pestaña Cuentas para poder enviar por aquí.';
  }
  $('origenEstado').textContent = api
    ? listas.length + ' cuenta(s) lista(s)'
    : S.conn && S.conn.auth
      ? 'conectado'
      : '';
  updateStartButton();
}

/** Muestra el QR de una cuenta y va mirando si ya se vinculó. */
async function abrirQR(id) {
  const nombre = (S.cuentas.find((c) => c.id === id) || {}).name || 'Cuenta';
  $('modalTitle').textContent = 'Vincular ' + nombre;
  $('modalExport').hidden = true;
  $('modalOk').textContent = 'Cerrar';
  $('modalBody').innerHTML = '<div class="qr-caja"><p>Preparando el QR…</p></div>';
  askResolve = null;
  if (!$('modal').open) $('modal').showModal();

  let vivo = true;
  let ultimoIntento = 0;

  const parar = () => {
    vivo = false;
  };
  $('modal').addEventListener('close', parar, { once: true });

  const pinta = (qr) => {
    $('modalBody').innerHTML = `<div class="qr-caja">
      ${qr ? `<img alt="Código QR de WhatsApp" src="${qr}">` : ''}
      <p>${qr ? 'Abre WhatsApp en el teléfono, entra en <strong>Dispositivos vinculados</strong> y escanea.' : 'Generando un QR nuevo…'}</p>
    </div>`;
  };

  const bucle = async () => {
    while (vivo) {
      try {
        const st = await ow.sesion(id);
        if (!vivo) return;
        if (st.status === 'ready') {
          $('modalBody').innerHTML = `<div class="qr-caja"><p><strong>Cuenta vinculada.</strong><br>${escapeHtml(st.name)}${st.phone ? ' · +' + escapeHtml(st.phone) : ''}</p></div>`;
          toast('Cuenta conectada', 'ok');
          await cargarCuentas(true);
          return;
        }
        if (Date.now() - ultimoIntento > 4000 || !ultimoIntento) {
          ultimoIntento = Date.now();
          const q = await ow.qr(id);
          if (!vivo) return;
          pinta(q && q.qrCode);
        }
      } catch (e) {
        if (!vivo) return;
        // la sesión puede no haber arrancado todavía: se arranca y se reintenta
        try {
          await ow.arrancar(id);
        } catch (e2) {
          $('modalBody').innerHTML = `<div class="qr-caja"><p>No se pudo preparar el QR: ${escapeHtml(e2.message)}</p></div>`;
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 2200));
    }
  };
  bucle();
}

async function conectarCuenta() {
  if (!abrirOpenWA()) {
    toast('Configura primero el servidor en Ajustes', 'error', 4000);
    setView('settings');
    return;
  }
  const n = S.cuentas.length + 1;
  try {
    let ses;
    try {
      ses = await ow.crear('cuenta-' + n);
    } catch (e) {
      // nombre repetido: se le añade un sufijo
      ses = await ow.crear('cuenta-' + n + '-' + Math.random().toString(36).slice(2, 5));
    }
    await ow.arrancar(ses.id).catch(() => {});
    await cargarCuentas(true);
    abrirQR(ses.id);
  } catch (e) {
    toast('No se pudo preparar la cuenta: ' + e.message, 'error', 4500);
  }
}

/* ─────────────────────────── varias cuentas ────────────────────────────── */

async function copiar(texto, aviso = 'Copiado') {
  try {
    await navigator.clipboard.writeText(texto);
    toast(aviso, 'ok');
  } catch (e) {
    toast('No se pudo copiar; selecciónalo a mano', 'error');
  }
}

function abrirPestanaCompleta() {
  chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/index.html#accounts') });
}

/** Pinta el estado de la lista de pasos guardado. */
async function renderSetup() {
  const { setup } = await chrome.storage.local.get('setup');
  const hecho = setup || {};
  document.querySelectorAll('#setupSteps > li').forEach((li) => {
    const n = li.dataset.step;
    const box = li.querySelector('input[data-check]');
    if (box) box.checked = !!hecho[n];
    li.classList.toggle('done', !!hecho[n]);
  });
}

async function marcarPaso(n, valor) {
  const { setup } = await chrome.storage.local.get('setup');
  const nuevo = { ...(setup || {}), [n]: valor };
  await chrome.storage.local.set({ setup: nuevo });
  const li = document.querySelector(`#setupSteps > li[data-step="${n}"]`);
  if (li) li.classList.toggle('done', valor);
}

/* ──────────────────────────── actualizaciones ──────────────────────────── */

function renderUpdate(info) {
  S.upd = info;
  const version = chrome.runtime.getManifest().version;
  $('verPill').textContent = 'v' + version;

  const kv = $('updInfo');
  const note = $('updNote');
  const btnDl = $('btnDownload');

  if (!info) {
    kv.innerHTML = '';
    note.hidden = true;
    btnDl.hidden = true;
    return;
  }

  if (!info.ok) {
    kv.innerHTML = `<div><span>Instalada</span><span>v${escapeHtml(info.actual || version)}</span></div>`;
    note.hidden = false;
    note.textContent = info.error || 'No se pudo consultar el repositorio.';
    btnDl.hidden = true;
    return;
  }

  const nueva = info.hayNueva;
  kv.innerHTML = `
    <div><span>Instalada</span><span>v${escapeHtml(info.actual)}</span></div>
    <div><span>Última</span><span class="${nueva ? 'upd-new' : 'upd-old'}">v${escapeHtml(info.ultima)}</span></div>
    ${info.fecha ? `<div><span>Publicada</span><span>${escapeHtml(fmtDate(info.fecha))}</span></div>` : ''}`;

  note.hidden = false;
  if (nueva) {
    const cambios = info.notas
      ? info.notas.replace(/[*_#`]/g, '').split('\n').filter((l) => l.trim()).slice(0, 6).join('\n')
      : '';
    note.innerHTML =
      `<strong class="upd-new">Hay una versión nueva.</strong>\n` +
      (cambios ? cambios + '\n\n' : '') +
      `Descarga el ZIP, descomprímelo sobre <code>~/.local/share/savenetword/extension</code> y pulsa ↻ en chrome://extensions.\n` +
      `Si instalaste con git: <code>${escapeHtml(INSTALL_CMD)}</code>`;
    btnDl.hidden = !info.descarga;
    if (info.descarga) btnDl.dataset.url = info.descarga;
  } else {
    note.textContent = 'Estás al día. La extensión consulta el repositorio cuando le das al botón.';
    btnDl.hidden = true;
  }
}

async function buscarActualizacion(silencioso) {
  const btn = $('btnCheck');
  if (!silencioso) {
    btn.disabled = true;
    btn.textContent = 'Buscando…';
  }
  try {
    const info = await checkUpdate();
    renderUpdate(info);
    if (!silencioso) {
      if (!info.ok) toast('No se pudo consultar el repositorio', 'error', 4200);
      else if (info.hayNueva) toast('Hay una versión nueva: v' + info.ultima, 'ok');
      else toast('Estás al día (v' + info.actual + ')', 'info');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Buscar actualización';
  }
}

/* ───────────────────────────── borrador ────────────────────────────────── */

const saveDraft = debounce(async () => {
  try {
    await chrome.storage.local.set({
      draft: {
        phones: $('phones').value,
        message: $('message').value,
        options: readOptions(),
        origen: S.origen,
        fileIds: S.files.map((f) => f.id),
        vcardOn: $('vcardOn').checked,
        vcardName: $('vcardName').value,
        vcardPhone: $('vcardPhone').value,
        spin: $('spinOn').checked,
      },
    });
  } catch (e) {
    /* noop */
  }
}, 600);

async function loadDraft() {
  const { draft } = await chrome.storage.local.get('draft');
  if (!draft) {
    $('message').value = '';
    return;
  }
  $('phones').value = draft.phones || '';
  $('message').value = draft.message || '';
  const o = draft.options || {};
  if (o.minDelay) $('minDelay').value = o.minDelay;
  if (o.maxDelay) $('maxDelay').value = o.maxDelay;
  if (o.longEvery != null) $('longEvery').value = o.longEvery;
  if (o.longMin != null) $('longMin').value = o.longMin;
  if (o.longMax != null) $('longMax').value = o.longMax;
  if (o.dailyCap != null) $('dailyCap').value = o.dailyCap;
  $('typing').checked = o.typing !== false;
  $('stopFails').checked = o.stopAfterFails !== 0;
  $('windowOn').checked = !!o.windowEnabled;
  $('windowFields').hidden = !o.windowEnabled;
  if (o.windowStart != null) $('windowStart').value = o.windowStart;
  if (o.windowEnd != null) $('windowEnd').value = o.windowEnd;
  $('vcardOn').checked = !!draft.vcardOn;
  $('vcardFields').hidden = !draft.vcardOn;
  $('vcardName').value = draft.vcardName || '';
  $('vcardPhone').value = draft.vcardPhone || '';
  $('spinOn').checked = !!draft.spin;
  if (draft.origen === 'api') {
    S.origen = 'api';
    document.querySelectorAll('#origen button').forEach((b) => b.classList.toggle('on', b.dataset.origen === 'api'));
  }
  if (o.mediaMode) {
    document.querySelectorAll('#mediaMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === o.mediaMode));
  }
  parseNumbers();
}

/* ───────────────────────────── arranque ────────────────────────────────── */

async function init() {
  const { settings, templates } = await chrome.storage.local.get(['settings', 'templates']);
  if (settings && settings.cc) S.settings.cc = String(settings.cc);
  $('cc').value = S.settings.cc;
  S.settings.openwa = (settings && settings.openwa) || {};
  $('owaUrl').value = S.settings.openwa.url || 'http://127.0.0.1:2785';
  $('owaKey').value = S.settings.openwa.key || '';
  S.templates = Array.isArray(templates) ? templates : [];

  await loadDraft();

  const { draft } = await chrome.storage.local.get('draft');
  for (const id of (draft && draft.fileIds) || []) {
    try {
      const rec = await assets.get(id);
      if (rec && rec.blob) S.files.push(rec);
    } catch (e) {
      /* adjunto borrado */
    }
  }
  renderFiles();
  bindUI();
  await ping();
  renderDiag();
  renderUpdate(null);

  // ¿acaba de actualizarse sola?
  const { actualizadaA } = await chrome.storage.local.get('actualizadaA');
  if (actualizadaA && actualizadaA === chrome.runtime.getManifest().version) {
    toast('Actualizado a v' + actualizadaA, 'ok', 5000);
    chrome.storage.local.remove('actualizadaA').catch(() => {});
  }

  const inicial = (location.hash || '').replace('#', '');
  if (VIEWS.includes(inicial)) setView(inicial);

  const { run } = await chrome.storage.local.get('run');
  if (run && run.cid) {
    S.run = run;
    renderActivity();
    if (run.status === 'running' || run.status === 'paused') {
      $('tabDot').hidden = run.status !== 'running';
    }
  }

  await cargarCuentas(true);
  renderOrigen();
  if (await apiEngine.retomarSiHacia(HOOKS())) {
    S.run = apiEngine.estadoActual();
    renderActivity();
    toast('Hay un envío por API a medias: reanúdalo en Actividad', 'info', 5000);
  }

  setInterval(ping, 12000);

  // consulta silenciosa como mucho una vez al día
  const { updCheckedAt } = await chrome.storage.local.get('updCheckedAt');
  if (!updCheckedAt || Date.now() - updCheckedAt > 12 * 3600 * 1000) {
    chrome.storage.local.set({ updCheckedAt: Date.now() }).catch(() => {});
    buscarActualizacion(true).catch(() => {});
  }
}

/* ───────────────────────────── eventos ─────────────────────────────────── */

function bindUI() {
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  $('phones').addEventListener('input', debounce(parseNumbers, 350));
  $('btnClearPhones').addEventListener('click', () => {
    $('phones').value = '';
    parseNumbers();
  });
  $('btnSplit').addEventListener('click', repartir);
  $('btnPreviewList').addEventListener('click', () => {
    $('rcPreview').hidden = !$('rcPreview').hidden;
    renderRecipients();
  });

  $('btnFile').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      let table;
      if (/\.xlsx$/i.test(f.name)) {
        const parsed = await parseXLSX(await f.arrayBuffer());
        table = rowsToTable(parsed.rows);
      } else {
        table = parseTable(await readTextFile(f));
      }
      if (!table.rows.length) throw new Error('El archivo no tiene filas');
      const cur = $('phones').value.trim();
      let merged = table;
      if (cur) {
        const base = parseTable(cur);
        if (base.rows.length) merged = mergeTables(base, table);
      }
      $('phones').value = tableToText(merged);
      parseNumbers();
      toast(`${nf(table.rows.length)} filas importadas de ${f.name}`, 'ok');
    } catch (err) {
      toast('No se pudo leer: ' + err.message, 'error', 4200);
    }
    e.target.value = '';
  });

  $('message').addEventListener('input', () => {
    updatePreview();
    updateStartButton();
    saveDraft();
  });
  $('spinOn').addEventListener('change', () => {
    updatePreview();
    saveDraft();
  });
  $('varChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    insertAtCursor($('message'), b.dataset.chip);
    updatePreview();
    saveDraft();
  });

  $('btnAttach').addEventListener('click', () => $('fileAttach').click());
  $('fileAttach').addEventListener('change', async (e) => {
    await addFiles([...e.target.files]);
    e.target.value = '';
    updateStartButton();
  });
  $('drop').addEventListener('click', (e) => {
    if (e.target === $('drop') || e.target.tagName === 'SPAN') $('fileAttach').click();
  });
  $('drop').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('fileAttach').click();
    }
  });
  ['dragenter', 'dragover'].forEach((ev) =>
    $('drop').addEventListener(ev, (e) => {
      e.preventDefault();
      $('drop').classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    $('drop').addEventListener(ev, (e) => {
      e.preventDefault();
      $('drop').classList.remove('over');
    })
  );
  $('drop').addEventListener('drop', async (e) => {
    if (e.dataTransfer?.files?.length) {
      await addFiles([...e.dataTransfer.files]);
      updateStartButton();
    }
  });
  $('fileList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const id = b.dataset.del;
    S.files = S.files.filter((f) => f.id !== id);
    try {
      await assets.del(id);
    } catch (err) {
      /* noop */
    }
    renderFiles();
    updateStartButton();
  });
  $('mediaMode').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    document.querySelectorAll('#mediaMode button').forEach((x) => x.classList.toggle('on', x === b));
    saveDraft();
  });

  $('vcardOn').addEventListener('change', () => {
    $('vcardFields').hidden = !$('vcardOn').checked;
    saveDraft();
  });
  ['vcardName', 'vcardPhone'].forEach((id) => $(id).addEventListener('input', saveDraft));

  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    document.querySelectorAll('#presets button').forEach((x) => x.classList.toggle('on', x === b));
    const p = PRESETS[b.dataset.preset];
    Object.entries(p).forEach(([k, v]) => ($(k).value = v));
    updateEstimate();
    saveDraft();
  });

  ['minDelay', 'maxDelay', 'longEvery', 'longMin', 'longMax', 'dailyCap'].forEach((id) =>
    $(id).addEventListener('input', () => {
      updateEstimate();
      saveDraft();
    })
  );
  $('typing').addEventListener('change', saveDraft);
  $('stopFails').addEventListener('change', saveDraft);
  $('windowOn').addEventListener('change', () => {
    $('windowFields').hidden = !$('windowOn').checked;
    saveDraft();
  });
  ['windowStart', 'windowEnd'].forEach((id) => $(id).addEventListener('input', saveDraft));

  $('btnStart').addEventListener('click', startRun);

  const esApi = () => S.run && S.run.modo === 'api';
  $('btnPause').addEventListener('click', () => {
    if (esApi()) return apiEngine.pausar(HOOKS());
    tabSend({ type: 'wasend:run/pause' }).catch((e) => toast(e.message, 'error'));
  });
  $('btnResume').addEventListener('click', () => {
    if (esApi()) return apiEngine.reanudar(HOOKS());
    tabSend({ type: 'wasend:run/resume' }).catch((e) => toast(e.message, 'error'));
  });
  $('btnStop').addEventListener('click', () => {
    if (esApi()) return apiEngine.detener(HOOKS());
    tabSend({ type: 'wasend:run/stop' }).catch((e) => toast(e.message, 'error'));
  });
  $('btnExport').addEventListener('click', exportCurrent);
  $('btnRetry').addEventListener('click', async () => {
    const r = S.run;
    if (!r) return;
    const got = await chrome.storage.local.get('list:' + r.cid);
    const list = got['list:' + r.cid] || [];
    const keys = list.map((_, i) => 'res:' + r.cid + ':' + i);
    const data = keys.length ? await chrome.storage.local.get(keys) : {};
    const retry = [];
    list.forEach(([phone, name, vars], i) => {
      const code = data['res:' + r.cid + ':' + i];
      if (code === 2 || code === 3) retry.push({ phone, name, vars: vars || {} });
    });
    if (!retry.length) return toast('No hay fallidos que reintentar', 'error');

    const got2 = await chrome.storage.local.get('cfg:' + r.cid);
    const prev = got2['cfg:' + r.cid] || {};
    const files = [];
    for (const meta of prev.files || []) {
      try {
        const rec = await assets.get(meta.id);
        if (rec && rec.blob) files.push(rec);
      } catch (e) {
        /* adjunto borrado: se reintenta solo con el texto */
      }
    }
    const cid = uid();
    await chrome.storage.local.set({
      ['list:' + cid]: retry.map((x) => [x.phone, x.name || '', x.vars || {}]),
    });
    await transferFiles(files).catch(() => {});
    const ok = await tabSend({
      type: 'wasend:run/start',
      config: {
        cid,
        name: 'Reintento · ' + new Date().toLocaleDateString('es-VE'),
        recipients: retry,
        message: prev.message != null ? prev.message : $('message').value,
        options: { ...(prev.options || readOptions()), files: files.map((f) => f.name) },
        vcard: prev.vcard || null,
        startedAt: Date.now(),
      },
    }).catch((e) => ({ ok: false, error: e.message }));
    if (ok && ok.ok) {
      toast(`Reintentando ${retry.length}`, 'ok');
      setView('activity');
    } else toast((ok && ok.error) || 'No se pudo reintentar', 'error');
  });

  $('btnReload').addEventListener('click', async () => {
    const tab = await findTab();
    if (!tab) {
      chrome.tabs.create({ url: WA_URL });
      toast('Abriendo WhatsApp Web…');
      return;
    }
    await chrome.tabs.reload(tab.id);
    toast('Recargando WhatsApp Web…');
    setTimeout(ping, 3500);
  });

  $('btnOpenActivity').addEventListener('click', () => setView('activity'));
  $('hlist').addEventListener('click', (e) => {
    const li = e.target.closest('[data-cid]');
    if (li) openDetail(li.dataset.cid);
  });

  $('btnNewTpl').addEventListener('click', async () => {
    const text = $('message').value.trim();
    if (!text) return toast('Escribe primero un mensaje', 'error');
    S.templates.unshift({ id: uid(), text, created: Date.now() });
    S.templates = S.templates.slice(0, 40);
    await saveTemplates();
    renderTemplates();
    toast('Plantilla guardada', 'ok');
  });
  $('btnSaveTpl').addEventListener('click', async () => {
    const text = $('message').value.trim();
    if (!text) return toast('Escribe primero un mensaje', 'error');
    S.templates.unshift({ id: uid(), text, created: Date.now() });
    S.templates = S.templates.slice(0, 40);
    await saveTemplates();
    toast('Plantilla guardada', 'ok');
  });
  $('tlist').addEventListener('click', async (e) => {
    const use = e.target.closest('[data-use]');
    const del = e.target.closest('[data-del]');
    if (use) {
      const t = S.templates.find((x) => x.id === use.dataset.use);
      if (t) {
        $('message').value = t.text;
        updatePreview();
        updateStartButton();
        saveDraft();
        setView('send');
      }
    }
    if (del) {
      S.templates = S.templates.filter((x) => x.id !== del.dataset.del);
      await saveTemplates();
      renderTemplates();
    }
  });

  $('owaUrl').addEventListener('change', async () => {
    S.settings.openwa = { ...(S.settings.openwa || {}), url: $('owaUrl').value.trim() };
    await chrome.storage.local.set({ settings: S.settings });
    cargarCuentas(true);
  });
  $('owaKey').addEventListener('change', async () => {
    S.settings.openwa = { ...(S.settings.openwa || {}), key: $('owaKey').value.trim() };
    await chrome.storage.local.set({ settings: S.settings });
    cargarCuentas(true);
  });
  $('btnOwaProbar').addEventListener('click', async () => {
    const url = ($('owaUrl').value || '').trim();
    const key = ($('owaKey').value || '').trim();
    if (!url || !key) return toast('Pon la dirección y la clave', 'error');
    S.settings.openwa = { url, key };
    await chrome.storage.local.set({ settings: S.settings });
    try {
      const r = await ow.probar({ url, key });
      $('owaEstado').textContent = 'conectado';
      toast('OpenWA responde · motor ' + (r.motor || '?') + ' · ' + r.sesiones.length + ' cuenta(s)', 'ok', 5000);
      await cargarCuentas(true);
    } catch (e) {
      $('owaEstado').textContent = 'sin respuesta';
      toast('No responde: ' + e.message, 'error', 5000);
    }
  });

  $('cc').addEventListener('input', async () => {
    S.settings.cc = $('cc').value.replace(/\D/g, '') || '58';
    await chrome.storage.local.set({ settings: S.settings });
    parseNumbers();
  });

  $('btnFull').addEventListener('click', abrirPestanaCompleta);

  $('origen').addEventListener('click', (e) => {
    const b = e.target.closest('[data-origen]');
    if (!b) return;
    document.querySelectorAll('#origen button').forEach((x) => x.classList.toggle('on', x === b));
    S.origen = b.dataset.origen;
    renderOrigen();
    saveDraft();
  });
  $('origenCuenta').addEventListener('change', () => {
    S.cuentaId = $('origenCuenta').value || null;
    updateStartButton();
  });
  $('btnNuevaCuenta').addEventListener('click', conectarCuenta);
  $('listaCuentas').addEventListener('click', async (e) => {
    const q = e.target.closest('[data-qr]');
    const d = e.target.closest('[data-borrar]');
    if (q) {
      const c = S.cuentas.find((x) => x.id === q.dataset.qr);
      if (c && c.status !== 'ready') await ow.arrancar(c.id).catch(() => {});
      abrirQR(q.dataset.qr);
      return;
    }
    if (d) {
      const ok = await ask('¿Eliminar esa cuenta?', 'Se borra su sesión en este equipo. El teléfono sigue vinculado hasta que lo quites desde WhatsApp.', 'Eliminar');
      if (!ok) return;
      try {
        await ow.borrar(d.dataset.borrar);
        toast('Cuenta eliminada', 'ok');
        await cargarCuentas(true);
      } catch (err) {
        toast('No se pudo eliminar: ' + err.message, 'error');
      }
    }
  });
  $('btnFull2').addEventListener('click', abrirPestanaCompleta);
  $('btnCopyPerfiles').addEventListener('click', () =>
    copiar('cd ~/savenetword && ./perfiles.sh crear 3', 'Comando copiado')
  );
  $('btnCopyPath').addEventListener('click', () => copiar($('extPath').textContent, 'Ruta copiada'));
  document.querySelector('.view[data-view="accounts"]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy]');
    if (btn) {
      copiar(btn.dataset.copy);
      return;
    }
  });
  document.querySelectorAll('#setupSteps input[data-check]').forEach((box) => {
    box.addEventListener('change', () => marcarPaso(box.dataset.check, box.checked));
  });

  $('btnCheck').addEventListener('click', () => buscarActualizacion(false));
  $('btnRepo').addEventListener('click', () => chrome.tabs.create({ url: REPO_URL }));
  $('btnDownload').addEventListener('click', (e) => {
    const url = e.currentTarget.dataset.url;
    if (url) chrome.tabs.create({ url });
  });

  $('btnOpenWa').addEventListener('click', async () => {
    const tab = await findTab();
    if (tab) chrome.tabs.update(tab.id, { active: true });
    else chrome.tabs.create({ url: WA_URL });
  });
  $('btnTest').addEventListener('click', async () => {
    try {
      const r = await tabSend({ type: 'wasend:test' });
      if (r && r.ok) toast('Revisa WhatsApp: te enviamos una prueba', 'ok');
      else toast((r && r.error) || 'No se pudo enviar la prueba', 'error');
    } catch (e) {
      toast(e.message, 'error');
    }
  });
  $('btnWipe').addEventListener('click', async () => {
    const ok = await ask(
      '¿Borrar todo?',
      'Se pierden el historial, las plantillas, los adjuntos y la lista. No se puede deshacer.',
      'Borrar todo'
    );
    if (!ok) return;
    try {
      await tabSend({ type: 'wasend:run/stop' });
    } catch (e) {
      /* el envío ya estaba parado */
    }
    await new Promise((r) => setTimeout(r, 400));
    await chrome.storage.local.clear();
    try {
      await assets.clear();
    } catch (e) {
      /* noop */
    }
    S.files = [];
    S.templates = [];
    S.recipients = [];
    S.logs = [];
    S.run = null;
    $('log').innerHTML = '';
    $('phones').value = '';
    $('message').value = '';
    renderFiles();
    parseNumbers();
    renderHistory();
    renderTemplates();
    renderActivity();
    toast('Datos borrados', 'ok');
  });

  $('modalClose').addEventListener('click', () => {
    if (!closeAsk(false)) $('modal').close();
  });
  $('modalOk').addEventListener('click', () => {
    if (!closeAsk(true)) $('modal').close();
  });
  $('modal').addEventListener('cancel', () => {
    closeAsk(false);
  });
  $('modalExport').addEventListener('click', () => {
    if (S.detail) exportRun(S.detail.cid);
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.run) {
      S.run = changes.run.newValue;
      renderActivity();
    }
    if (changes.campaigns && S.view === 'history') renderHistory();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'wasend:event') return;
    const ev = msg.event || {};
    if (ev.kind === 'result') {
      S.logs.push(ev);
      logLine(ev);
    } else if (ev.kind === 'run') {
      S.run = { ...(S.run || {}), ...ev.state };
      renderActivity();
    } else if (ev.kind === 'alert') {
      toast(ev.text, ev.level === 'error' ? 'error' : 'info', 5200);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
