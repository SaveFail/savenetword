/**
 * Comprobación de actualizaciones contra el repositorio.
 *
 * No hay servidor propio: se consulta la última release de GitHub y, si no hay
 * releases, un `version.json` en la rama principal. El panel solo informa y
 * ofrece el enlace; descargar e instalar es un paso manual porque una extensión
 * cargada sin empaquetar no puede escribir en su propia carpeta.
 */

const REPO = 'SaveFail/savenetword';

export const REPO_URL = `https://github.com/${REPO}`;
export const INSTALL_CMD = 'cd ~/savenetword && git pull && ./instalar.sh';

export function toParts(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

/** >0 si a es más nueva que b. */
export function compareVersions(a, b) {
  const pa = toParts(a);
  const pb = toParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function fromReleases() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (r.status === 404) return null; // todavía no hay releases
  if (!r.ok) throw new Error('GitHub respondió ' + r.status);
  const d = await r.json();
  const zip = (d.assets || []).find((a) => /\.zip$/i.test(a.name));
  return {
    version: String(d.tag_name || '').replace(/^v/i, ''),
    notas: d.body || '',
    url: d.html_url,
    descarga: zip ? zip.browser_download_url : null,
    fecha: d.published_at || null,
  };
}

async function fromFile() {
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/version.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error('sin versión publicada');
  const d = await r.json();
  return {
    version: String(d.version || ''),
    notas: d.notas || '',
    url: d.url || REPO_URL,
    descarga: d.descarga || `${REPO_URL}/archive/refs/heads/main.zip`,
    fecha: d.fecha || null,
  };
}

/**
 * @returns {Promise<{ok:boolean, actual:string, ultima?:string, hayNueva?:boolean,
 *   notas?:string, url?:string, descarga?:string, fecha?:string, error?:string}>}
 */
export async function checkUpdate() {
  const actual = chrome.runtime.getManifest().version;
  let info = null;
  let error = null;

  try {
    info = await fromReleases();
  } catch (e) {
    error = e.message;
  }
  if (!info) {
    try {
      info = await fromFile();
      error = null;
    } catch (e) {
      error = error || e.message;
    }
  }
  if (!info) {
    return { ok: false, actual, error: 'No se pudo consultar el repositorio (' + error + ').' };
  }
  return {
    ok: true,
    actual,
    ultima: info.version,
    hayNueva: compareVersions(info.version, actual) > 0,
    notas: (info.notas || '').slice(0, 1200),
    url: info.url,
    descarga: info.descarga,
    fecha: info.fecha,
  };
}
