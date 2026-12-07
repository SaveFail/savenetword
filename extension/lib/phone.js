/** Limpieza y validación de números de teléfono. */

const HEADER_PHONE = /(tel[eé]fonos?|tlf|phone|n[uú]meros?|celular|m[oó]vil|whatsapp|^wa$|^tel$)/i;
const HEADER_NAME = /(nombre|name|cliente|contacto|raz[oó]n social|empresa)/i;

/**
 * Deja el número en formato internacional sin "+" (584121234567).
 * Acepta 0412-1234567, +58 412 1234567, 4.123571807E9 (Excel), 584121234567.
 */
export function normalizePhone(raw, cc = '58') {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) s = n.toFixed(0);
  }
  let d = s.replace(/[^\d+]/g, '');
  if (!d) return null;
  d = d.replace(/^\+/, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 11) d = cc + d.slice(1);
  else if (d.length === 10 && /^4/.test(d)) d = cc + d;
  if (d.length < 8 || d.length > 15) return null;
  return d;
}

export function looksLikePhone(v) {
  const s = String(v == null ? '' : v);
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 16;
}

/** Divide una línea respetando comillas. */
function splitLine(line, delim) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

function detectDelim(line) {
  const counts = [['\t', 0], [';', 0], [',', 0], ['|', 0]];
  for (const ch of line) {
    for (const c of counts) if (ch === c[0]) c[1]++;
  }
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

/**
 * Convierte texto pegado (una línea por contacto, columnas separadas por
 * tabulación, coma, punto y coma o barra) en filas con encabezados.
 * @returns {{headers: string[], rows: string[][], hasHeader: boolean}}
 */
export function parseTable(text, forcedDelim) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim() !== '');
  if (!lines.length) return { headers: [], rows: [], hasHeader: false };

  const delim = forcedDelim || detectDelim(lines[0]);
  const table = lines.map((l) => splitLine(l, delim));

  // algunas listas mezclan separadores (una línea con tab, otra con coma):
  // si una fila quedó en una sola celda, se reintenta con los otros.
  const width = Math.max(...table.map((r) => r.length));
  if (width > 1) {
    for (let i = 0; i < table.length; i++) {
      if (table[i].length !== 1) continue;
      for (const d of ['\t', ';', '|', ',']) {
        if (d === delim) continue;
        const parts = splitLine(String(table[i][0]), d);
        if (parts.length > 1) {
          table[i] = parts;
          break;
        }
      }
    }
  }

  const first = table[0];
  const hasHeader =
    first.some((c) => HEADER_PHONE.test(c) || HEADER_NAME.test(c)) ||
    (!first.some((c) => looksLikePhone(c)) && table.length > 1);

  let headers;
  let rows;
  if (hasHeader) {
    headers = first.map((h, i) => h || 'col' + (i + 1));
    rows = table.slice(1);
  } else {
    const width = Math.max(...table.map((r) => r.length));
    headers = Array.from({ length: width }, (_, i) => 'col' + (i + 1));
    rows = table;
  }
  return { headers, rows, hasHeader };
}

/**
 * Construye la lista de destinatarios.
 * @param {{headers:string[], rows:string[][]}} table
 * @param {{cc?:string, phoneCol?:number, nameCol?:number}} opts
 */
export function buildRecipients(table, opts = {}) {
  const cc = opts.cc || '58';
  const headers = table.headers || [];
  const rows = table.rows || [];

  let phoneCol = opts.phoneCol;
  let nameCol = opts.nameCol;

  if (phoneCol == null) {
    phoneCol = headers.findIndex((h) => HEADER_PHONE.test(h));
    if (phoneCol < 0) {
      // primera columna con pinta de teléfono en la mayoría de filas
      for (let c = 0; c < headers.length; c++) {
        const hit = rows.slice(0, 25).filter((r) => looksLikePhone(r[c])).length;
        if (hit >= Math.min(3, rows.length)) {
          phoneCol = c;
          break;
        }
      }
    }
    if (phoneCol == null || phoneCol < 0) phoneCol = 0;
  }
  if (nameCol == null) {
    nameCol = headers.findIndex((h) => HEADER_NAME.test(h));
    if (nameCol === phoneCol) nameCol = -1;
    // sin encabezado reconocible: la primera columna de texto que no sea el teléfono
    if (nameCol < 0) {
      for (let c = 0; c < headers.length; c++) {
        if (c === phoneCol) continue;
        const sample = rows.slice(0, 25).map((r) => String(r[c] == null ? '' : r[c]).trim()).filter(Boolean);
        if (!sample.length) continue;
        const textCount = sample.filter((v) => !looksLikePhone(v)).length;
        if (textCount >= Math.ceil(sample.length * 0.7)) {
          nameCol = c;
          break;
        }
      }
    }
  }

  const out = [];
  const seen = new Map();
  let duplicated = 0;
  let invalid = 0;

  rows.forEach((cells) => {
    const raw = cells[phoneCol];
    const phone = normalizePhone(raw, cc);
    if (!phone) {
      if (raw && String(raw).trim()) invalid++;
      return;
    }
    const vars = {};
    headers.forEach((h, i) => {
      if (i === phoneCol) return;
      // la columna que ya se usa como nombre no se repite como variable
      if (i === nameCol && /^col\d+$/i.test(h)) return;
      vars[h] = cells[i] != null ? cells[i] : '';
    });
    const name = nameCol >= 0 ? String(cells[nameCol] == null ? '' : cells[nameCol]).trim() : '';
    if (seen.has(phone)) {
      duplicated++;
      return;
    }
    seen.set(phone, true);
    out.push({ id: phone, phone, name, vars, raw: raw || '' });
  });

  return { recipients: out, invalid, duplicated };
}

/** Peor caso: números pegados sueltos, uno por línea. */
export function parsePasted(text, cc) {
  return buildRecipients(parseTable(text), { cc });
}
