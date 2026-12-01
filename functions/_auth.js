/**
 * Sign-in helpers (no dependencies, Web Crypto only):
 *  - verifyGoogleIdToken: checks a Google "Sign in with Google" ID token (RS256 JWT) against Google's public keys
 *  - signSession / readSession: a small HMAC-signed session token kept in an HttpOnly cookie
 *  - emailAllowed: optional allow-list ("a@b.com, @upes.ac.in")
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64url = {
  enc(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
};
const jsonPart = p => JSON.parse(dec.decode(b64url.dec(p)));

/* ---------- Google ID token ---------- */
let keyCache = { keys: null, at: 0 };
export async function googleKeys(fetchFn = fetch) {
  if (keyCache.keys && Date.now() - keyCache.at < 3600_000) return keyCache.keys;
  const r = await fetchFn('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error('could not fetch Google keys');
  keyCache = { keys: (await r.json()).keys, at: Date.now() };
  return keyCache.keys;
}

export async function verifyGoogleIdToken(token, clientId, keys, nowSec = Date.now() / 1000) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [h, p, sig] = parts;
  const header = jsonPart(h), payload = jsonPart(p);
  if (header.alg !== 'RS256') throw new Error('unexpected algorithm');
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('unknown signing key');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url.dec(sig), enc.encode(h + '.' + p));
  if (!ok) throw new Error('bad signature');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) throw new Error('wrong issuer');
  if (!clientId || payload.aud !== clientId) throw new Error('token is for another app');
  if (!(payload.exp > nowSec - 60)) throw new Error('token expired');
  if (payload.iat && payload.iat > nowSec + 300) throw new Error('token from the future');
  if (!payload.sub || !payload.email || payload.email_verified === false) throw new Error('email not verified');
  return { sub: String(payload.sub), email: String(payload.email).toLowerCase(), name: payload.name || '', picture: payload.picture || '' };
}

/* ---------- session token ---------- */
async function hmacKey(secret) {
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET is not set');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function signSession(data, secret) {
  const p = b64url.enc(enc.encode(JSON.stringify(data)));
  const s = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(p));
  return p + '.' + b64url.enc(s);
}
export async function readSession(token, secret, nowSec = Date.now() / 1000) {
  const [p, s] = String(token || '').split('.');
  if (!p || !s) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64url.dec(s), enc.encode(p)); } catch (e) { return null; }
  if (!ok) return null;
  const data = jsonPart(p);
  if (!data.exp || data.exp < nowSec) return null;
  return data;
}

export function getCookie(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : '';
}

/* ---------- allow-list ---------- */
export function emailAllowed(email, list) {
  const rules = String(list || '').split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  email = String(email || '').toLowerCase();
  return rules.some(r => (r.startsWith('@') ? email.endsWith(r) : email === r));
}
