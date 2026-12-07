/**
 * background.js — arranque, panel lateral y autoactualización.
 *
 * La actualización automática funciona así:
 *   1. Un temporizador de systemd (autoactualizar.sh) baja la release nueva a
 *      la carpeta de la extensión y deja `_update.json` con la versión.
 *   2. Una alarma de aquí, cada 5 minutos, compara esa versión con la que está
 *      corriendo y, si difieren y no hay un envío en marcha, llama a
 *      chrome.runtime.reload(). Chrome vuelve a leer la carpeta y queda la
 *      versión nueva sin tocar chrome://extensions.
 */

const ALARM = 'wasend:update-check';

// Nunca dar por hecho que una API está disponible: si falta su permiso en el
// manifest, el service worker se cae al arrancar y la extensión entera deja de
// responder (ni panel, ni icono). Costó un rato descubrirlo.
const hayAlarmas = () => !!(chrome.alarms && chrome.alarms.create);

function setupPanel() {
  try {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  } catch (e) {
    /* Chrome antiguo sin sidePanel */
  }
}

/** Tras recargar la extensión, la pestaña de WhatsApp se queda sin content
 *  script vivo: se vuelve a inyectar para no tener que refrescar la página. */
async function reinjectar() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    for (const t of tabs) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content.js'] });
      } catch (e) {
        /* pestaña cerrada o sin permisos */
      }
    }
  } catch (e) {
    /* noop */
  }
}

function programar() {
  if (!hayAlarmas()) return;
  try {
    chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 5 });
  } catch (e) {
    /* noop */
  }
}

async function comprobarActualizacion() {
  try {
    // nunca a mitad de un envío: se reintenta en la siguiente pasada
    const { run } = await chrome.storage.local.get('run');
    if (run && (run.status === 'running' || run.status === 'paused')) return;

    const res = await fetch(chrome.runtime.getURL('_update.json'), { cache: 'no-store' });
    if (!res.ok) return;

    const info = await res.json();
    const actual = chrome.runtime.getManifest().version;
    if (!info || !info.version || info.version === actual) return;

    await chrome.storage.local.set({ actualizadaA: info.version, actualizadaEl: Date.now() });
    chrome.runtime.reload();
  } catch (e) {
    /* sin _update.json: la extensión no se instaló por esta vía */
  }
}

chrome.runtime.onInstalled.addListener(async (detalle) => {
  setupPanel();
  programar();
  await reinjectar();
  if (detalle && detalle.reason === 'update') {
    const version = chrome.runtime.getManifest().version;
    await chrome.storage.local.set({ actualizadaA: version, actualizadaEl: Date.now() }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(async () => {
  setupPanel();
  programar();
  await reinjectar();
});

if (hayAlarmas() && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) comprobarActualizacion();
  });
}

setupPanel();
programar();

// Si se abre el panel desde el menú contextual del icono, que apunte a la
// pestaña de WhatsApp Web cuando exista.
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  if (!tab.url || !tab.url.startsWith('https://web.whatsapp.com')) return;
  try {
    await chrome.sidePanel.setOptions({ tabId, path: 'sidepanel/index.html', enabled: true });
  } catch (e) {
    /* noop */
  }
});

// Respaldo: si la página bloquea <script src=chrome-extension://…>, se inyecta
// en el mundo MAIN desde aquí (no sufre la CSP de WhatsApp).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'wasend:injectFallback' || !sender.tab) return;
  (async () => {
    try {
      const target = { tabId: sender.tab.id };
      await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['vendor/wppconnect-wa.js'] });
      await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['inject.js'] });
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
    }
  })();
  return true;
});
