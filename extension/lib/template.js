/** Plantillas de mensaje: variables {{campo}} y texto aleatorio {a|b|c}. */

import { normKey } from './util.js';

/** Devuelve la lista de variables usadas: {{nombre}}, {{1}}… */
export function variablesIn(text) {
  const seen = new Set();
  const out = [];
  const re = /\{\{\s*([^{}|]+?)\s*\}\}/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const key = m[1].trim();
    const k = key.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(key);
  }
  return out;
}

/** ¿El texto tiene grupos aleatorios? */
export function hasSpintax(text) {
  return /\{[^{}]*\|[^{}]*\}/.test(String(text || ''));
}

function pick(vars, key) {
  if (!vars) return '';
  if (vars[key] !== undefined && vars[key] !== null) return String(vars[key]);
  const target = normKey(key);
  for (const k of Object.keys(vars)) {
    if (normKey(k) === target) return String(vars[k] == null ? '' : vars[k]);
  }
  return '';
}

/**
 * Rellena la plantilla para un destinatario.
 * @param {string} template
 * @param {{phone:string, name?:string, vars?:object}} r
 * @param {{fallback?: (k:string)=>string}} opts
 */
export function render(template, r, opts = {}) {
  if (!template) return '';
  const vars = (r && r.vars) || {};
  const keys = Object.keys(vars);
  let out = String(template);

  out = out.replace(/\{\{\s*([^{}|]+?)\s*\}\}/g, (match, rawKey) => {
    const key = rawKey.trim();
    const k = key.toLowerCase();
    if (k === 'telefono' || k === 'teléfono' || k === 'phone' || k === 'numero' || k === 'número') {
      return (r && r.phone) || '';
    }
    if (k === 'nombre' || k === 'name') {
      return (r && r.name) || pick(vars, 'nombre') || '';
    }
    if (/^\d+$/.test(k)) {
      const n = Number(k) - 1;
      if (n >= 0 && n < keys.length) return String(vars[keys[n]] || '');
      return match;
    }
    const v = pick(vars, key);
    if (v !== '') return v;
    if (opts.fallback) return opts.fallback(key);
    return ''; // sin columna: se envía vacío, no el literal
  });

  out = out.replace(/\{([^{}]*\|[^{}]*)\}/g, (m, group) => {
    const parts = group.split('|');
    return parts[Math.floor(Math.random() * parts.length)];
  });

  return out;
}

export const DEFAULT_TEMPLATE =
  'Hola {{nombre}}, le saluda Carlos de Kathenix.\n\n' +
  'Le escribo por si le interesa cobrar y vender con un solo sistema, sin mensualidad.\n\n' +
  '¿Le queda bien que le llame hoy a las 4?';
