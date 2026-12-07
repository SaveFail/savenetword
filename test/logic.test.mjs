/**
 * Pruebas de la lógica pura (sin navegador).
 * Se ejecuta con: node test/logic.test.mjs
 */
import assert from 'node:assert/strict';
import { normalizePhone, parseTable, buildRecipients, looksLikePhone } from '../extension/lib/phone.js';
import { render, variablesIn, hasSpintax } from '../extension/lib/template.js';
import { toCSV } from '../extension/lib/csv.js';
import { parseXLSX } from '../extension/lib/xlsx.js';
import { readFile } from 'node:fs/promises';
import { splitRecipients, bucketOf, allVars } from '../extension/lib/split.js';

let pass = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.error('  ✗ ' + name + '\n    ' + e.message);
    process.exitCode = 1;
  }
};
const ta = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.error('  ✗ ' + name + '\n    ' + e.message);
    process.exitCode = 1;
  }
};

console.log('\nnúmeros');

t('0412-1234567 → 584121234567', () => assert.equal(normalizePhone('0412-1234567'), '584121234567'));
t('+58 412 1234567 → 584121234567', () => assert.equal(normalizePhone('+58 412 1234567'), '584121234567'));
t('4121234567 → 584121234567', () => assert.equal(normalizePhone('4121234567'), '584121234567'));
t('00584121234567 → 584121234567', () => assert.equal(normalizePhone('00584121234567'), '584121234567'));
t('notación científica de Excel', () => assert.equal(normalizePhone('4.123571807E9'), '584123571807'));
t('número con país ajeno se respeta', () => assert.equal(normalizePhone('+1 555 633 2058'), '15556332058'));
t('basura devuelve null', () => assert.equal(normalizePhone('sin número'), null));
t('vacío devuelve null', () => assert.equal(normalizePhone('   '), null));
t('looksLikePhone', () => {
  assert.equal(looksLikePhone('4121234567'), true);
  assert.equal(looksLikePhone('Ana'), false);
});

console.log('\nlectura de listas');

t('una por línea', () => {
  const r = buildRecipients(parseTable('4121234567\n4245551122\n04141234567'), { cc: '58' });
  assert.equal(r.recipients.length, 3);
  assert.deepEqual(r.recipients.map((x) => x.phone), ['584121234567', '584245551122', '584141234567']);
});

t('teléfono, nombre separados por coma', () => {
  const r = buildRecipients(parseTable('4121234567, Ana Pérez\n4245551122; Luis'), { cc: '58' });
  assert.equal(r.recipients.length, 2);
  assert.equal(r.recipients[0].name, 'Ana Pérez');
  assert.equal(r.recipients[1].name, 'Luis');
});

t('con encabezados reales', () => {
  const txt = 'Telefono\tNombre\tCiudad\n4121234567\tAna\tCaracas\n4245551122\tLuis\tMaracaibo';
  const r = buildRecipients(parseTable(txt), { cc: '58' });
  assert.equal(r.recipients.length, 2);
  assert.equal(r.recipients[0].vars['Ciudad'], 'Caracas');
  assert.equal(r.recipients[1].name, 'Luis');
});

t('quita duplicados y cuenta inválidos', () => {
  const txt = '4121234567\n+58 412 1234567\nno es un numero\n42';
  const r = buildRecipients(parseTable(txt), { cc: '58' });
  assert.equal(r.recipients.length, 1);
  assert.equal(r.duplicated, 1);
  assert.equal(r.invalid, 2);
});

t('respeta comillas con comas dentro', () => {
  const txt = '4121234567,"Pérez, Ana"\n4245551122,Luis';
  const r = buildRecipients(parseTable(txt), { cc: '58' });
  assert.equal(r.recipients[0].name, 'Pérez, Ana');
});

console.log('\nplantillas');

const persona = { phone: '584121234567', name: 'Ana', vars: { Nombre: 'Ana', Ciudad: 'Caracas' } };

t('variable de nombre', () => assert.equal(render('Hola {{nombre}}', persona), 'Hola Ana'));
t('variable por columna', () => assert.equal(render('Vives en {{ciudad}}', persona), 'Vives en Caracas'));
t('sin tildes también encuentra la columna', () => assert.equal(render('{{Nombre}}', persona), 'Ana'));
t('teléfono', () => assert.equal(render('{{telefono}}', persona), '584121234567'));
t('variable sin columna se envía vacía', () => assert.equal(render('a{{nada}}b', persona), 'ab'));
t('variantes aleatorias', () => {
  const out = render('{hola|buenas|qué tal}', persona);
  assert.match(out, /^(hola|buenas|qué tal)$/);
});
t('variablesIn', () => assert.deepEqual(variablesIn('{{nombre}} y {{Ciudad}} y {{nombre}}'), ['nombre', 'Ciudad']));
t('hasSpintax', () => {
  assert.equal(hasSpintax('{a|b}'), true);
  assert.equal(hasSpintax('hola {nombre}'), false);
});

console.log('\ncsv');

t('escapa separadores y comillas', () => {
  const out = toCSV(['a', 'b'], [['x;y', 'dijo "hola"']]);
  assert.equal(out, 'a;b\r\n"x;y";"dijo ""hola"""');
});

console.log('\nexcel');

await ta('lee un .xlsx generado con las columnas reales', async () => {
  const buf = await readFile(new URL('./muestra.xlsx', import.meta.url));
  const { rows, sheets } = await parseXLSX(buf);
  assert.ok(sheets.length >= 1);
  assert.equal(rows[0][0], 'Telefono');
  assert.equal(rows[1][0], '4121234567');
  assert.equal(rows[1][1], 'Ana Pérez');
  assert.equal(rows[2][2], 'Maracaibo');

  const rec = buildRecipients({ headers: rows[0], rows: rows.slice(1) }, { cc: '58' });
  assert.equal(rec.recipients.length, 3);
  assert.equal(rec.recipients[1].name, 'Luis Rodríguez');
});

// El motor del content script tiene su propia copia del renderizador (no puede
// importar módulos). Se extrae su código y se prueba igual que la librería,
// porque ya hubo una divergencia: {{Ciudad}} funcionaba en la vista previa y
// salía literal en el envío real.
console.log('\nmotor de envío (content.js)');

await ta('usa el mismo renderizador y resuelve {{Ciudad}}, {{ciudad}} y {{1}}', async () => {
  const src = await readFile(new URL('../extension/content.js', import.meta.url), 'utf8');
  const from = src.indexOf('const keyOf =');
  const to = src.indexOf('const listeners = new Set();');
  assert.ok(from > 0 && to > from, 'no se encontró el bloque de plantillas en content.js');
  const { render: engineRender } = new Function(src.slice(from, to) + '\nreturn { render };')();

  const r = { phone: '584121234567', name: 'Ana', vars: { Nombre: 'Ana', Ciudad: 'Caracas', 'First Name': 'Ana' } };
  assert.equal(engineRender('Hola {{nombre}} de {{Ciudad}}', r), 'Hola Ana de Caracas');
  assert.equal(engineRender('{{ciudad}}', r), 'Caracas');
  assert.equal(engineRender('{{1}}', r), 'Ana');
  assert.equal(engineRender('{{First Name}}', r), 'Ana');
  assert.equal(engineRender('x{{nada}}y', r), 'xy');
  assert.match(engineRender('{a|b}', r), /^(a|b)$/);
});

console.log('\nreparto entre cuentas');

t('reparte sin perder ni repetir a nadie', () => {
  const lista = Array.from({ length: 500 }, (_, i) => ({
    phone: '58' + String(412000000 + i),
    name: 'P' + i,
    vars: {},
  }));
  const grupos = splitRecipients(lista, 3);
  const todos = grupos.flat();
  assert.equal(todos.length, 500);
  assert.equal(new Set(todos.map((r) => r.phone)).size, 500);
  assert.equal(grupos.length, 3);
});

t('el reparto es estable: la misma lista da el mismo resultado', () => {
  const lista = Array.from({ length: 200 }, (_, i) => ({ phone: '5841412' + String(10000 + i), vars: {} }));
  const a = splitRecipients(lista, 4).map((g) => g.map((r) => r.phone).join(','));
  const b = splitRecipients(lista, 4).map((g) => g.map((r) => r.phone).join(','));
  assert.deepEqual(a, b);
  assert.equal(bucketOf('584121234567', 4), bucketOf('584121234567', 4));
});

t('el reparto queda equilibrado', () => {
  const lista = Array.from({ length: 3000 }, (_, i) => ({ phone: '58414' + String(100000 + i), vars: {} }));
  const grupos = splitRecipients(lista, 3);
  const media = 3000 / 3;
  for (const g of grupos) {
    assert.ok(Math.abs(g.length - media) < media * 0.08, 'grupo desequilibrado: ' + g.length);
  }
});

t('allVars reúne las columnas de todas las filas', () => {
  const cols = allVars([
    { vars: { Nombre: 'a', Ciudad: 'b' } },
    { vars: { Nombre: 'c', Telefono: 'd' } },
  ]);
  assert.deepEqual(cols, ['Nombre', 'Ciudad', 'Telefono']);
});

console.log('\nritmo de espera');

await ta('la pausa larga entra cada N mensajes y respeta el tope pedido', async () => {
  const src = await readFile(new URL('../extension/content.js', import.meta.url), 'utf8');
  const from = src.indexOf('  function nextDelay(o) {');
  const to = src.indexOf('  async function markResult(');
  assert.ok(from > 0 && to > from, 'no se encontró nextDelay en content.js');
  const bloque = src.slice(from, to);
  const conEnvio = (n) => new Function('envoyes', bloque + '\nreturn nextDelay;')(n);

  const base = { minDelay: 20, maxDelay: 45, longEvery: 10, longMin: 3, longMax: 5 };

  // antes de llegar a 10 mensajes: solo la espera normal
  for (let i = 0; i < 5; i++) {
    const ms = conEnvio(9)(base);
    assert.ok(ms >= 20000 && ms <= 45000, 'sin pausa debe quedarse en 20–45 s, salió ' + ms);
  }

  // en el mensaje 10 (y 20, 30…) entra la pausa de 3 a 5 minutos
  for (const n of [10, 20, 30]) {
    const ms = conEnvio(n)(base);
    const min = 20000 + 3 * 60000;
    const max = 45000 + 5 * 60000 + 1;
    assert.ok(ms >= min && ms <= max, `en el mensaje ${n} esperaba ${min}–${max} ms y salió ${ms}`);
  }

  // sin pausa configurada nunca la añade
  const sinPausa = conEnvio(10)({ ...base, longEvery: 0 });
  assert.ok(sinPausa < 46000);
});

console.log(`\n${pass} pruebas correctas\n`);
