/** Lectura y escritura de CSV. */

import { parseTable } from './phone.js';

export { parseTable };

export function escapeCell(v) {
  const s = v == null ? '' : String(v);
  if (/[";\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** @param {string[]} headers @param {Array<Array<any>>} rows @param {string} sep */
export function toCSV(headers, rows, sep = ';') {
  const lines = [headers.map(escapeCell).join(sep)];
  for (const r of rows) lines.push(r.map(escapeCell).join(sep));
  return lines.join('\r\n');
}

/** Lee un archivo de texto respetando BOM y codificación. */
export async function readTextFile(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  // CSV guardado por Excel en Windows suele venir en windows-1252 con acentos rotos
  if (/\uFFFD/.test(text)) {
    try {
      text = new TextDecoder('windows-1252').decode(buf);
    } catch (e) {
      /* noop */
    }
  }
  return text.replace(/^\uFEFF/, '');
}
