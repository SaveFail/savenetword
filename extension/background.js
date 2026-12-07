/**
 * background.js — arranque mínimo.
 * El panel lateral se abre con el clic en el icono; el trabajo pesado vive en
 * content.js (dentro de WhatsApp Web) y en el propio panel.
 */

function setupPanel() {
  try {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  } catch (e) {
    /* Chrome antiguo sin sidePanel */
  }
}

chrome.runtime.onInstalled.addListener(setupPanel);
chrome.runtime.onStartup.addListener(setupPanel);
setupPanel();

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
