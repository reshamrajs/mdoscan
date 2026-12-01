import { googleKeys, verifyGoogleIdToken, signSession, readSession, getCookie, emailAllowed } from '../_auth.js';

/**
 * MDoScan API — Cloudflare Pages Function.
 * Users sign in with Google; each user only ever sees and changes their own records.
 *   GET    /api/config                             -> {clientId}            (public)
 *   POST   /api/login            {credential}      -> sets session cookie   (Google ID token)
 *   POST   /api/logout
 *   GET    /api/me
 *   POST   /api/extract          {image: dataURL}  -> fields read from the cover (Workers AI vision)
 *   GET    /api/records                            -> {records:[...]}
 *   POST   /api/records          {record}          -> saved record (adds id, scan date & time, duplicate flag)
 *   PUT    /api/records/:id      {record}          -> updated record
 *   DELETE /api/records/:id
 *   GET    /api/export?format=json|csv             -> file download
 *   GET    /api/admin/users                        -> all users with status            (admin only)
 *   POST   /api/admin/users/:sub {action}          -> approve | block | remove          (admin only)
 * New users start as "pending" until an admin approves them. Admins (ADMIN_EMAILS) are always approved.
 * If ADMIN_EMAILS is empty, everyone who signs in is approved automatically.
 * Config: GOOGLE_CLIENT_ID, SESSION_SECRET, ADMIN_EMAILS (secrets), optional ALLOWED_EMAILS ("a@x.com, @upes.ac.in"),
 *         optional DAILY_SCAN_LIMIT (default 300 AI reads per user per day).
 * Bindings: AI (Workers AI), DATA (KV namespace).
 * KV keys: u:<google-sub>:r:<record-id> (records), user:<sub> (profile + status), q:<sub>:<date> (daily AI count).
 */

const MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/mistralai/mistral-small-3.1-24b-instruct'];
const TZ = 'Asia/Kolkata';
const FIELDS = ['type', 'subject', 'courseCode', 'name', 'sap', 'batch', 'github', 'title', 'roll', 'coverDate', 'remarks'];
const CSV_COLS = [
  ['Scan date', 'scanDate'], ['Scan time', 'scanTime'], ['Type', 'type'], ['Subject', 'subject'], ['Course code', 'courseCode'],
  ['Student name', 'name'], ['SAP ID', 'sap'], ['Batch', 'batch'], ['GitHub repo', 'github'], ['Title', 'title'],
  ['Roll No', 'roll'], ['Date on cover', 'coverDate'], ['Remarks', 'remarks'], ['Duplicate?', 'duplicate'], ['Record ID', 'id']
];
const KNOWN_COURSES = {
  CSEG2060: 'Operating Systems',
  CSAI4014: 'Algorithms for Intelligent Systems and Robotics'
};

const PROMPT = `You are reading the COVER PAGE of a student's printed assignment or lab file (an Indian university, e.g. UPES Dehradun).
The photo may be rotated, tilted or taken at an angle. Read it carefully and return ONLY a JSON object with exactly these keys:
{
 "type": "Assignment" | "Lab file" | "Project report" | "Document",   // "Laboratory report", "Lab record", "Practical file" => "Lab file"
 "name": "student's full name (the person who SUBMITTED it, never the teacher)",
 "sap": "SAP ID, 9 digits, usually starting with 5",
 "roll": "roll number like R2142230226, or empty",
 "batch": "batch / cohort / section exactly as written, or empty",
 "courseCode": "course code like CSEG2060, or empty",
 "subject": "course / subject name, e.g. Operating Systems",
 "title": "assignment title or topic, e.g. 'Unit VI: File Systems and Disk Management' or 'Experiments 1 to 8'",
 "github": "full GitHub repository URL if printed, else empty",
 "coverDate": "date of submission as YYYY-MM-DD, or empty"
}
Use "" for anything not visible. Do not guess digits you cannot read. No explanation, JSON only.`;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

function nowIST() {
  const d = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d).map(p => [p.type, p.value]));
  return { iso: d.toISOString(), scanDate: `${parts.day}/${parts.month}/${parts.year}`, scanTime: `${parts.hour}:${parts.minute}:${parts.second}` };
}

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

/* ---------- field clean-up after the model ---------- */
function titleCase(s) {
  return s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, (m, a, b) => a.toUpperCase() + b)
    .replace(/\b(I{1,3}|Iv|Vi{0,3}|Ix|Xi{0,2})\b/g, m => m.toUpperCase())
    .replace(/(\S) (And|Of|The|For|On|In|To|With)\b/g, (m, a, w) => a + ' ' + w.toLowerCase());
}
function cleanFields(raw) {
  const f = {};
  FIELDS.forEach(k => { f[k] = clip(raw && raw[k], 200); });
  const t = f.type.toLowerCase();
  f.type = /lab|practical|experiment/.test(t) ? 'Lab file' : /assign/.test(t) ? 'Assignment' : /project/.test(t) ? 'Project report' : (f.type ? 'Document' : '');
  const sap = f.sap.replace(/\D/g, '');
  f.sap = /^\d{8,10}$/.test(sap) ? sap : f.sap;
  const roll = f.roll.toUpperCase().replace(/\s/g, '');
  f.roll = /^R?\d{9,11}$/.test(roll) ? (roll[0] === 'R' ? roll : 'R' + roll) : f.roll;
  f.courseCode = f.courseCode.toUpperCase().replace(/\s/g, '');
  if (/^[A-Z0-9]{4}[0-9OISB]{4}$/.test(f.courseCode)) {   // OCR confusions: CSA14014 -> CSAI4014
    const L = { '1': 'I', '0': 'O', '5': 'S', '8': 'B' }, D = { O: '0', I: '1', S: '5', B: '8' };
    const fixed = f.courseCode.slice(0, 4).replace(/[1058]/g, c => L[c]) + f.courseCode.slice(4).replace(/[OISB]/g, c => D[c]);
    if (KNOWN_COURSES[fixed] || !KNOWN_COURSES[f.courseCode]) f.courseCode = fixed;
  }
  if (KNOWN_COURSES[f.courseCode]) f.subject = KNOWN_COURSES[f.courseCode];
  if (!f.courseCode) for (const [c, n] of Object.entries(KNOWN_COURSES)) if (f.subject.toLowerCase() === n.toLowerCase()) f.courseCode = c;
  if (f.name && f.name === f.name.toUpperCase()) f.name = titleCase(f.name);
  if (f.title && f.title === f.title.toUpperCase()) f.title = titleCase(f.title);
  if (/resham|shivwanshi/i.test(f.name)) f.name = '';           // never the teacher
  if (f.github && !/github\.com\//i.test(f.github)) f.github = '';
  if (f.github) f.github = 'https://' + f.github.replace(/^https?:\/\//i, '').replace(/\s+/g, '');
  if (f.coverDate && !/^\d{4}-\d{2}-\d{2}$/.test(f.coverDate)) f.coverDate = '';
  return f;
}

function parseModelJSON(out) {
  let text = out && (out.response ?? out.result?.response ?? out.choices?.[0]?.message?.content);
  if (text && typeof text === 'object') return text;
  text = String(text || '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('model returned no JSON');
  return JSON.parse(m[0].replace(/\/\/[^\n"]*\n/g, '\n'));
}

/** How believable a reading is; used to pick the right orientation of a sideways photo. */
function score(f) {
  let s = 0;
  const year = new Date().getFullYear();
  if (/^5\d{8}$/.test(f.sap)) s += 3;
  if (f.sap && f.github.includes(f.sap)) s += 2;
  if (KNOWN_COURSES[f.courseCode]) s += 2; else if (/^[A-Z]{4}\d{4}$/.test(f.courseCode)) s += 1;
  if (/^R\d{10}$/.test(f.roll)) s += 1;
  if (f.coverDate && Math.abs(+f.coverDate.slice(0, 4) - year) <= 1) s += 1;
  if (/^[A-Za-z][A-Za-z .']{2,40}$/.test(f.name) && f.name.split(' ').length <= 4) s += 1;
  if (f.batch && f.batch.length <= 30 && !/sap|id/i.test(f.batch)) s += 1;
  if (f.type) s += 1;
  return s;
}

/** images: one photo, or several orientations of the same photo; the most believable reading wins. */
async function extract(env, images) {
  images = (Array.isArray(images) ? images : [images]).slice(0, 4);
  const results = await Promise.all(images.map(img => extractOne(env, img).then(r => r, e => ({ error: e }))));
  let best = -1;
  results.forEach((r, i) => { if (!r.error) { r.score = score(r.fields); r.index = i; if (best < 0 || r.score > results[best].score) best = i; } });
  if (best < 0) throw results[0].error;
  return results[best];
}

async function extractOne(env, image) {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image || '')) throw new Error('send {image: "data:image/jpeg;base64,..."}');
  if (image.length > 4_500_000) throw new Error('image too large, resize to about 1600 px');
  let lastErr;
  for (const model of MODELS) {
    try {
      const out = await env.AI.run(model, {
        messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: image } }] }],
        max_tokens: 400, temperature: 0
      });
      return { fields: cleanFields(parseModelJSON(out)), model };
    } catch (e) { lastErr = e; }
  }
  throw new Error('could not read the cover: ' + (lastErr && lastErr.message));
}

/* ---------- records in KV: one key per record under the user's prefix; a short copy in metadata so one list() returns everything ---------- */
const userPrefix = sub => `u:${sub}:r:`;

async function listRecords(env, sub) {
  const out = [];
  let cursor;
  do {
    const page = await env.DATA.list({ prefix: userPrefix(sub), cursor });
    for (const k of page.keys) {
      if (k.metadata && k.metadata.id) out.push(k.metadata);
      else { const v = await env.DATA.get(k.name, 'json'); if (v) out.push(v); }
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  out.sort((a, b) => String(b.scannedAt).localeCompare(String(a.scannedAt)));
  return out;
}

function metaOf(r) {
  // KV metadata is capped at 1024 bytes; trim long fields in the metadata copy only
  const m = { ...r };
  for (const lim of [200, 120, 80, 50]) {
    if (JSON.stringify(m).length <= 1000) break;
    for (const k of ['subject', 'title', 'github', 'remarks', 'batch', 'name']) m[k] = clip(r[k], lim);
  }
  return m;
}

async function putRecord(env, sub, r) {
  await env.DATA.put(userPrefix(sub) + r.id, JSON.stringify(r), { metadata: metaOf(r) });
  return r;
}

function findDuplicate(records, r) {
  if (!r.sap) return null;
  const t = (r.title || '').toLowerCase().trim();
  return records.find(x => x.id !== r.id && x.sap === r.sap && (x.courseCode || '') === (r.courseCode || '') &&
    (x.title || '').toLowerCase().trim() === t) || null;
}

const csvCell = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? '"' + (/^[=+\-@]/.test(v) ? "'" : '') + v.replace(/"/g, '""') + '"' : v; };

/* ---------- sessions ---------- */
const COOKIE = 'mds';
const SESSION_DAYS = 30;
function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
async function startSession(env, user) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = await signSession({ sub: user.sub, email: user.email, name: user.name, picture: user.picture, exp }, env.SESSION_SECRET);
  return json({ user: { email: user.email, name: user.name, picture: user.picture } }, 200, { 'set-cookie': cookieHeader(token, SESSION_DAYS * 86400) });
}
const isLocal = url => ['localhost', '127.0.0.1'].includes(url.hostname);

async function underDailyLimit(env, sub) {
  const limit = +(env.DAILY_SCAN_LIMIT || 300);
  const key = `q:${sub}:${new Date().toISOString().slice(0, 10)}`;
  const n = +(await env.DATA.get(key) || 0);
  if (n >= limit) return false;
  await env.DATA.put(key, String(n + 1), { expirationTtl: 172800 });
  return true;
}

/* ---------- users and approval ---------- */
const isAdminEmail = (env, email) => !!String(env.ADMIN_EMAILS || '').trim() && emailAllowed(email, env.ADMIN_EMAILS);

async function getProfile(env, sub) { return env.DATA.get('user:' + sub, 'json'); }
async function saveProfile(env, p) {
  await env.DATA.put('user:' + p.sub, JSON.stringify(p), { metadata: p });
  return p;
}
/** Creates the profile on first sign-in, keeps admin approved, refreshes name/photo and last-seen (at most hourly). */
async function ensureProfile(env, s) {
  const admin = isAdminEmail(env, s.email);
  const autoApprove = !String(env.ADMIN_EMAILS || '').trim();
  const now = new Date().toISOString();
  let p = await getProfile(env, s.sub);
  if (!p) {
    p = { sub: s.sub, email: s.email, name: clip(s.name, 80), picture: clip(s.picture, 300), status: admin || autoApprove ? 'approved' : 'pending', requestedAt: now, lastSeen: now };
    if (p.status === 'approved') p.approvedAt = now;
    return saveProfile(env, p);
  }
  let dirty = false;
  if (admin && p.status !== 'approved') { p.status = 'approved'; p.approvedAt = now; dirty = true; }
  if (s.name && p.name !== clip(s.name, 80)) { p.name = clip(s.name, 80); dirty = true; }
  if (s.picture && p.picture !== clip(s.picture, 300)) { p.picture = clip(s.picture, 300); dirty = true; }
  if (!p.lastSeen || Date.now() - new Date(p.lastSeen).getTime() > 3600_000) { p.lastSeen = now; dirty = true; }
  return dirty ? saveProfile(env, p) : p;
}
async function listProfiles(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.DATA.list({ prefix: 'user:', cursor });
    for (const k of page.keys) out.push(k.metadata && k.metadata.sub ? k.metadata : await env.DATA.get(k.name, 'json'));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const order = { pending: 0, approved: 1, blocked: 2 };
  return out.filter(Boolean).sort((a, b) => (order[a.status] - order[b.status]) || String(b.requestedAt).localeCompare(String(a.requestedAt)));
}

/* ---------- router ---------- */
export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  const method = request.method;
  const url = new URL(request.url);

  // writes must come from this site (blocks cross-site form posts)
  if (method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) return json({ error: 'cross-site request refused' }, 403);
  }

  try {
    if (path === 'config') return json({ clientId: env.GOOGLE_CLIENT_ID || '', devLogin: env.DEV_LOGIN === '1' && isLocal(url) });

    if (path === 'login' && method === 'POST') {
      const { credential } = await request.json();
      let user;
      try { user = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID, await googleKeys()); }
      catch (e) { return json({ error: 'Google sign-in failed: ' + e.message }, 401); }
      if (!emailAllowed(user.email, env.ALLOWED_EMAILS)) return json({ error: `${user.email} is not allowed to use this scanner` }, 403);
      return startSession(env, user);
    }

    // local testing only: sign in as any email without Google (needs DEV_LOGIN=1 in .dev.vars AND a localhost URL)
    if (path === 'dev-login' && method === 'POST' && env.DEV_LOGIN === '1' && isLocal(url)) {
      const { email } = await request.json();
      const e = String(email || '').toLowerCase();
      return startSession(env, { sub: 'dev-' + e.replace(/[^a-z0-9]/g, '_'), email: e, name: e.split('@')[0], picture: '' });
    }

    if (path === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) });

    // everything below needs a signed-in user
    const session = await readSession(getCookie(request, COOKIE), env.SESSION_SECRET);
    if (!session) return json({ error: 'Please sign in' }, 401);
    if (!emailAllowed(session.email, env.ALLOWED_EMAILS)) return json({ error: 'Not allowed' }, 403);
    const sub = session.sub;

    const profile = await ensureProfile(env, session);
    const admin = isAdminEmail(env, session.email);

    if (path === 'me') return json({ user: { email: session.email, name: session.name, picture: session.picture }, status: profile.status, isAdmin: admin });

    if (path.startsWith('admin/')) {
      if (!admin) return json({ error: 'Admins only' }, 403);
      if (path === 'admin/users' && method === 'GET') return json({ users: await listProfiles(env), me: sub });
      const am = path.match(/^admin\/users\/([\w.-]{1,80})$/);
      if (am && method === 'POST') {
        const { action } = await request.json();
        if (am[1] === sub) return json({ error: 'You cannot change your own access' }, 400);
        const p = await getProfile(env, am[1]);
        if (!p) return json({ error: 'User not found' }, 404);
        if (isAdminEmail(env, p.email)) return json({ error: 'Admins are always approved' }, 400);
        const now = new Date().toISOString();
        if (action === 'approve') { p.status = 'approved'; p.approvedAt = now; p.approvedBy = session.email; }
        else if (action === 'block') { p.status = 'blocked'; p.blockedAt = now; }
        else if (action === 'remove') { await env.DATA.delete('user:' + p.sub); return json({ ok: true, removed: p.sub }); }
        else return json({ error: 'action must be approve, block or remove' }, 400);
        return json({ user: await saveProfile(env, p) });
      }
      return json({ error: 'not found' }, 404);
    }

    // only approved users can scan and use records
    if (profile.status !== 'approved')
      return json({ error: profile.status === 'blocked' ? 'Your access has been removed by the admin' : 'Waiting for admin approval', status: profile.status }, 403);

    if (path === 'extract' && method === 'POST') {
      if (!(await underDailyLimit(env, sub))) return json({ error: 'Daily scan limit reached, try again tomorrow' }, 429);
      const { image, images } = await request.json();
      return json(await extract(env, images || image));
    }

    if (path === 'records' && method === 'GET') return json({ records: await listRecords(env, sub) });

    if (path === 'records' && method === 'POST') {
      const body = await request.json();
      const t = nowIST();
      const r = { id: crypto.randomUUID().slice(0, 12), scannedAt: t.iso, scanDate: t.scanDate, scanTime: t.scanTime };
      FIELDS.forEach(k => { r[k] = clip(body.record && body.record[k], 300); });
      if (!r.name && !r.sap) return json({ error: 'Need at least a name or SAP ID' }, 400);
      const dup = findDuplicate(await listRecords(env, sub), r);
      r.duplicate = dup ? `Yes (${dup.scanDate} ${dup.scanTime})` : '';
      await putRecord(env, sub, r);
      return json({ record: r, duplicateOf: dup ? dup.id : null });
    }

    const m = path.match(/^records\/([\w-]{4,40})$/);
    if (m && method === 'PUT') {
      const old = await env.DATA.get(userPrefix(sub) + m[1], 'json');
      if (!old) return json({ error: 'not found' }, 404);
      const body = await request.json();
      FIELDS.forEach(k => { if (body.record && k in body.record) old[k] = clip(body.record[k], 300); });
      old.editedAt = new Date().toISOString();
      return json({ record: await putRecord(env, sub, old) });
    }
    if (m && method === 'DELETE') {
      await env.DATA.delete(userPrefix(sub) + m[1]);
      return json({ ok: true });
    }

    if (path === 'export' && method === 'GET') {
      const fmt = url.searchParams.get('format') || 'json';
      const recs = await listRecords(env, sub);
      const stamp = nowIST().scanDate.split('/').reverse().join('-');
      if (fmt === 'csv') {
        const rows = [CSV_COLS.map(c => c[0])].concat(recs.slice().reverse().map(r => CSV_COLS.map(c => r[c[1]])));
        const body = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
        return new Response(body, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="mdoscan_${stamp}.csv"`, 'cache-control': 'no-store' } });
      }
      return json({ app: 'MDoScan', account: session.email, exportedAt: new Date().toISOString(), count: recs.length, records: recs }, 200,
        { 'content-disposition': `attachment; filename="mdoscan_backup_${stamp}.json"` });
    }

    if (path === 'import' && method === 'POST') {
      const body = await request.json();
      const list = Array.isArray(body.records) ? body.records : [];
      let n = 0;
      for (const x of list.slice(0, 2000)) {
        if (!x || !x.id || !/^[\w-]{4,40}$/.test(x.id)) continue;
        const r = { id: x.id, scannedAt: clip(x.scannedAt, 40), scanDate: clip(x.scanDate, 12), scanTime: clip(x.scanTime, 10), duplicate: clip(x.duplicate, 60) };
        FIELDS.forEach(k => { r[k] = clip(x[k], 300); });
        await putRecord(env, sub, r); n++;
      }
      return json({ imported: n });
    }

    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
