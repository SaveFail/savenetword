/**
 * Reparto de una lista entre varias cuentas de WhatsApp.
 *
 * El número se asigna a una cuenta por hash de su teléfono, no por posición:
 * así, si vuelves a repartir la misma lista con el mismo número de cuentas,
 * cada número cae en la misma cuenta y no se escribe dos veces.
 */

/** FNV-1a de 32 bits: rápido y bien distribuido para cadenas cortas. */
export function hashPhone(phone) {
  let h = 2166136261;
  const s = String(phone);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Cuenta (0-based) a la que toca un teléfono. */
export function bucketOf(phone, cuentas) {
  return hashPhone(phone) % cuentas;
}

/**
 * Divide la lista en `cuentas` grupos.
 * @returns {Array<Array<object>>}
 */
export function splitRecipients(recipients, cuentas) {
  const n = Math.max(1, Math.min(12, Math.floor(cuentas) || 1));
  const grupos = Array.from({ length: n }, () => []);
  for (const r of recipients) grupos[bucketOf(r.phone, n)].push(r);
  return grupos;
}

/** Columnas de variables presentes en cualquier fila, en orden estable. */
export function allVars(recipients) {
  const keys = [];
  const seen = new Set();
  for (const r of recipients.slice(0, 200)) {
    for (const k of Object.keys(r.vars || {})) {
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys;
}
