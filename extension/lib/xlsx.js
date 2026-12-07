/**
 * Lector de .xlsx sin dependencias.
 * Un .xlsx es un ZIP: se lee el índice central, se descomprime con
 * DecompressionStream('deflate-raw') —API nativa— y se interpreta la hoja.
 */

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

function u16(dv, o) {
  return dv.getUint16(o, true);
}
function u32(dv, o) {
  return dv.getUint32(o, true);
}

/** @param {Uint8Array} bytes @returns {Promise<Map<string, Uint8Array>>} */
async function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // localizar el final del directorio central
  let eocd = -1;
  const min = Math.max(0, bytes.length - 66000);
  for (let i = bytes.length - 22; i >= min; i--) {
    if (u32(dv, i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('El archivo no parece un .xlsx válido');

  const entries = u16(dv, eocd + 10);
  let p = u32(dv, eocd + 16);
  const out = new Map();

  for (let n = 0; n < entries; n++) {
    if (u32(dv, p) !== SIG_CEN) break;
    const method = u16(dv, p + 10);
    const compSize = u32(dv, p + 20);
    const nameLen = u16(dv, p + 28);
    const extraLen = u16(dv, p + 30);
    const commentLen = u16(dv, p + 32);
    const localOffset = u32(dv, p + 42);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen));

    if (u32(dv, localOffset) === SIG_LOC) {
      const lNameLen = u16(dv, localOffset + 26);
      const lExtraLen = u16(dv, localOffset + 28);
      const start = localOffset + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(start, start + compSize);
      try {
        if (method === 0) out.set(name, raw.slice());
        else if (method === 8) out.set(name, await inflateRaw(raw));
      } catch (e) {
        /* entrada corrupta: se ignora */
      }
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflateRaw(raw) {
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function xmlText(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>'));
  return m ? m[1] : '';
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml) {
  const out = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) {
    let txt = '';
    const tre = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let t;
    while ((t = tre.exec(m[1]))) txt += t[1];
    out.push(decodeEntities(txt));
  }
  return out;
}

function colIndex(ref) {
  const letters = (ref.match(/^[A-Z]+/) || [''])[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  const rowRe = /<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let m;
  while ((m = rowRe.exec(xml))) {
    const rowIdx = Number(m[1]) - 1;
    const cells = [];
    const cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let c;
    while ((c = cellRe.exec(m[2]))) {
      const attrs = c[1] || c[2] || '';
      const inner = c[3] || '';
      const refM = attrs.match(/r="([A-Z]+\d+)"/);
      const col = refM ? colIndex(refM[1]) : cells.length;
      const type = (attrs.match(/t="([^"]+)"/) || [])[1] || 'n';

      let value = '';
      if (type === 's') {
        const v = xmlText(inner, 'v');
        value = shared[Number(v)] != null ? shared[Number(v)] : '';
      } else if (type === 'inlineStr') {
        value = decodeEntities(xmlText(inner, 't'));
      } else if (type === 'str') {
        value = decodeEntities(xmlText(inner, 'v'));
      } else if (type === 'b') {
        value = xmlText(inner, 'v') === '1' ? 'VERDADERO' : 'FALSO';
      } else if (type === 'e') {
        value = '';
      } else {
        const v = xmlText(inner, 'v');
        value = v === '' ? '' : String(Number(v));
        if (value === 'NaN') value = decodeEntities(v);
      }
      cells[col] = value;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    rows[rowIdx] = cells;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

/**
 * Lee la primera hoja con datos de un .xlsx.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {Promise<{sheets: {name:string, rows:string[][]}[], sheet: string, rows: string[][]}>}
 */
export async function parseXLSX(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const files = await unzip(bytes);
  const dec = new TextDecoder('utf-8');

  const shared = files.has('xl/sharedStrings.xml')
    ? parseSharedStrings(dec.decode(files.get('xl/sharedStrings.xml')))
    : [];

  const wbXml = files.has('xl/workbook.xml') ? dec.decode(files.get('xl/workbook.xml')) : '';
  const relXml = files.has('xl/_rels/workbook.xml.rels')
    ? dec.decode(files.get('xl/_rels/workbook.xml.rels'))
    : '';

  const relMap = new Map();
  const relRe = /<Relationship\b([^>]*)\/?>/g;
  let rm;
  while ((rm = relRe.exec(relXml))) {
    const attrs = rm[1];
    const id = (attrs.match(/Id="([^"]+)"/) || [])[1];
    const target = (attrs.match(/Target="([^"]+)"/) || [])[1];
    if (id && target) relMap.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }

  const sheetList = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml))) {
    const attrs = sm[1];
    const name = decodeEntities((attrs.match(/name="([^"]*)"/) || [])[1] || '');
    const rid = (attrs.match(/r:id="([^"]+)"/) || [])[1];
    const target = rid && relMap.get(rid) ? relMap.get(rid) : null;
    if (target) sheetList.push({ name, path: 'xl/' + target });
  }
  if (!sheetList.length) {
    // sin workbook: buscar cualquier hoja
    for (const k of files.keys()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/.test(k)) sheetList.push({ name: k, path: k });
    }
  }
  if (!sheetList.length) throw new Error('El libro no tiene hojas legibles');

  const sheets = [];
  for (const s of sheetList) {
    const f = files.get(s.path);
    if (!f) continue;
    sheets.push({ name: s.name || 'Hoja', rows: parseSheet(dec.decode(f), shared) });
  }
  if (!sheets.length) throw new Error('No se pudo leer ninguna hoja');

  const firstWithData = sheets.find((s) => s.rows.some((r) => r.some((c) => String(c).trim()))) || sheets[0];
  return { sheets, sheet: firstWithData.name, rows: firstWithData.rows };
}
