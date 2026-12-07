/**
 * Prueba del service worker (background.js).
 *
 * Existe por un fallo real: background.js usaba `chrome.alarms` sin declarar el
 * permiso «alarms» en el manifest. Sin permiso la API es `undefined`, la línea
 * que registra el listener lanzaba un TypeError al arrancar y el service worker
 * entero se caía: al pulsar el icono no pasaba nada, ni panel ni nada.
 *
 *   node test/background.test.mjs
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const raiz = new URL('../extension/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', raiz), 'utf8'));
const src = await readFile(new URL('background.js', raiz), 'utf8');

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

/** Qué permiso necesita cada API de chrome que usamos. `null` = ninguno. */
const PERMISO_DE = {
  runtime: null,
  storage: 'storage',
  sidePanel: 'sidePanel',
  tabs: 'tabs',
  scripting: 'scripting',
  alarms: 'alarms',
};

console.log('\nservice worker');

t('cada API de chrome usada tiene su permiso en el manifest', () => {
  const usadas = new Set([...src.matchAll(/chrome\.([a-zA-Z]+)/g)].map((m) => m[1]));
  const faltan = [];
  for (const api of usadas) {
    if (!(api in PERMISO_DE)) {
      faltan.push(`${api} (API desconocida para esta prueba)`);
      continue;
    }
    const permiso = PERMISO_DE[api];
    if (permiso && !manifest.permissions.includes(permiso)) {
      faltan.push(`chrome.${api} necesita el permiso "${permiso}"`);
    }
  }
  assert.deepEqual(faltan, [], '\n    ' + faltan.join('\n    '));
});

/** chrome de mentira: solo existe lo que el manifest permite. */
function chromeFalso(permisos) {
  const llamadas = { panel: 0, alarmas: 0, inyectados: 0 };
  const si = (p, obj) => (permisos.includes(p) ? obj : undefined);
  const noop = { addListener() {} };

  return {
    llamadas,
    chrome: {
      runtime: {
        onInstalled: noop,
        onStartup: noop,
        onMessage: noop,
        getManifest: () => ({ version: manifest.version }),
        getURL: (p) => 'chrome-extension://fake/' + p,
        reload: () => {},
      },
      storage: si('storage', {
        local: { get: async () => ({}), set: async () => {} },
      }),
      sidePanel: si('sidePanel', {
        setPanelBehavior: () => {
          llamadas.panel++;
          return Promise.resolve();
        },
        setOptions: () => Promise.resolve(),
      }),
      tabs: si('tabs', {
        query: async () => [],
        onUpdated: noop,
      }),
      scripting: si('scripting', {
        executeScript: async () => {
          llamadas.inyectados++;
        },
      }),
      alarms: si('alarms', {
        create: () => {
          llamadas.alarmas++;
        },
        onAlarm: noop,
      }),
    },
  };
}

t('arranca sin errores con los permisos declarados', () => {
  const { chrome } = chromeFalso(manifest.permissions);
  new Function('chrome', 'fetch', src)(chrome, async () => ({ ok: false }));
});

t('deja el panel enlazado al icono y programa la revisión', () => {
  const { chrome, llamadas } = chromeFalso(manifest.permissions);
  new Function('chrome', 'fetch', src)(chrome, async () => ({ ok: false }));
  assert.equal(llamadas.panel, 1, 'no se llamó a sidePanel.setPanelBehavior');
  assert.equal(llamadas.alarmas, 1, 'no se programó la alarma de actualizaciones');
});

t('no se cae si falta un permiso (comprobación defensiva)', () => {
  // sin el permiso "alarms": la API no existe y el script debe sobrevivir
  const sinAlarmas = manifest.permissions.filter((p) => p !== 'alarms');
  const { chrome } = chromeFalso(sinAlarmas);
  assert.equal(chrome.alarms, undefined, 'el mock debería ocultar alarms');
  new Function('chrome', 'fetch', src)(chrome, async () => ({ ok: false }));
});

console.log(`\n${pass} pruebas del service worker correctas\n`);
