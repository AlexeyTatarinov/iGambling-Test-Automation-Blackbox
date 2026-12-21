/** Reading game and site messages: JSON, form-encoded text ("tw=5.00&fs=3") and socket.io style frames ("42[...]"). */

export function decodePayload(raw: string): unknown {
  const s = raw.trim();
  if (!s) return undefined;
  const json = /^\d*\s*([[{].*)$/s.exec(s)?.[1];
  if (json) {
    try {
      return JSON.parse(json);
    } catch {
      // Not JSON after all.
    }
  }
  if (/^[\w.[\]-]+=[^&\n]*(&[\w.[\]-]+=[^&\n]*)*&?$/.test(s)) return Object.fromEntries(new URLSearchParams(s));
  return undefined;
}

/** "data.items[0].left" → value; undefined when any part is missing. */
export function getPath(value: unknown, path: string): unknown {
  let v: any = value;
  for (const key of path.split(/\.|\[(\d+)\]/).filter(Boolean)) {
    if (v === null || v === undefined) return undefined;
    v = v[key];
  }
  return v;
}

/** Number at a path, or a product: "coin*lines", "win*0.01". Games send numbers as strings, sometimes "1,250.00". */
export function readNumber(value: unknown, expr: string): number | undefined {
  let out = 1;
  for (const part of expr.split('*').map((p) => p.trim())) {
    const raw = /^\d+(\.\d+)?$/.test(part) ? part : getPath(value, part);
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'object') return undefined;
    const n = Number(String(raw).replace(/,(?=\d{3}\b)/g, ''));
    if (Number.isNaN(n)) return undefined;
    out *= n;
  }
  return out;
}

export function readText(value: unknown, path: string): string | undefined {
  const v = getPath(value, path);
  return v === undefined || v === null || typeof v === 'object' ? undefined : String(v);
}

const SECRET_KEY = /token|secret|passw|session|auth|cookie|jwt|sig(nature)?$|api.?key|e-?mail|phone|cpf|document|user.?(id|name)|player.?(id|name)|customer.?id|first.?name|last.?name|address|birth|mgckey|^ip$/i;
const SECRET_VALUE = /^eyJ[\w-]+\.[\w-]+|^[\w+/=-]{40,}$|^[^@\s]+@[^@\s]+\.\w+$/;

/** Copy without tokens and personal data; the shape stays, so it can serve as a test fixture. */
export function sanitize(value: unknown, key = ''): unknown {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) return value.map((v) => sanitize(v, key));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, k)]));
  }
  if (value === null || typeof value === 'boolean' || value === undefined) return value;
  if (SECRET_KEY.test(key)) return '<removed>';
  if (typeof value === 'string') {
    if (SECRET_VALUE.test(value)) return '<removed>';
    if (/^https?:\/\//.test(value)) return cleanUrl(value);
  }
  return value;
}

/** Address without the query, where launch tokens live, and with ids replaced: /bonus/123 → /bonus/{id}. */
export function cleanUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname
      .split('/')
      .map((p) => (/^\d{3,}$|^[0-9a-f-]{16,}$/i.test(p) || p.length > 40 ? '{id}' : p))
      .join('/');
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return url.slice(0, 80);
  }
}
