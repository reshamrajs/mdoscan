import { googleKeys, verifyGoogleIdToken, signSession, readSession, getCookie, emailAllowed } from '../_auth.js';
import { FIELDS, cleanFields, cleanMembers, score } from '../../public/fields.js';

/**
 * MDoScan API — Cloudflare Pages Function (free plan friendly).
 * Covers are normally read ON THE PHONE (Tesseract OCR, free). The AI below is only a fallback for hard photos,
 * limited by a daily budget so the account stays inside Workers AI's free allowance.
 *
 *   GET    /api/config                             -> {clientId}            (public)
 *   POST   /api/login            {credential}      -> sets session cookie   (Google ID token)
 *   POST   /api/logout
 *   GET    /api/me                                 -> user, status, isAdmin, AI budget left today
 *   POST   /api/extract          {images:[...]}    -> fields read by the AI fallback
 *   GET    /api/records | POST /api/records {record} | PUT/DELETE /api/records/:id
 *   GET    /api/export?format=json|csv | POST /api/import {records}
 *   GET    /api/admin/users | POST /api/admin/users/:sub {action} | POST /api/admin/approve-all | GET /api/admin/stats
 *
 * New users wait for an admin (ADMIN_EMAILS) to approve them, unless their email matches AUTO_APPROVE (e.g. "@upes.ac.in").
 * Config (secrets/vars): GOOGLE_CLIENT_ID, SESSION_SECRET, ADMIN_EMAILS, optional AUTO_APPROVE, ALLOWED_EMAILS,
 *   AI_DAILY_BUDGET (all users together, default 80), AI_USER_DAILY (per user, default 20),
 *   GEMINI_API_KEY (optional, free key from Google AI Studio: admins read with Gemini first, so they can scan hundreds a day),
 *   GEMINI_MODEL (default gemini-flash-lite-latest), GEMINI_FOR ("admin" default, or "all" to use it for everyone first).
 * Bindings: AI (Workers AI), STORE (Durable Object "Store" in worker mdoscan-store, SQLite), DATA (old KV, read once for migration).
 */

const MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/mistralai/mistral-small-3.1-24b-instruct'];
const TZ = 'Asia/Kolkata';
// One CSV row per student: a group project report with 5 students gives 5 rows sharing the same Record ID.
const CSV_COLS = [
  ['Scan date', 'scanDate'], ['Scan time', 'scanTime'], ['Type', 'type'], ['Subject', 'subject'], ['Course code', 'courseCode'],
  ['Student name', 'name'], ['SAP ID', 'sap'], ['Batch', 'batch'], ['Project No', 'projectNo'], ['Group No', 'groupNo'],
  ['Student no. in group', 'memberNo'], ['Group size', 'groupSize'], ['GitHub repo', 'github'], ['Title', 'title'],
  ['Roll No', 'roll'], ['Date on cover', 'coverDate'], ['Remarks', 'remarks'], ['Duplicate?', 'duplicate'], ['Read by', 'source'], ['Record ID', 'id']
];
const csvRows = r => (r.members && r.members.length ? r.members : [{ name: r.name, sap: r.sap }])
  .map((m, i, all) => ({ ...r, name: m.name, sap: m.sap, memberNo: all.length > 1 ? i + 1 : '', groupSize: all.length > 1 ? all.length : '' }));

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

function nowIST() {
  const d = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d).map(p => [p.type, p.value]));
  return { iso: d.toISOString(), day: `${parts.year}-${parts.month}-${parts.day}`, scanDate: `${parts.day}/${parts.month}/${parts.year}`, scanTime: `${parts.hour}:${parts.minute}:${parts.second}` };
}

const PROMPT = `You are reading the COVER PAGE of a student's (or a student group's) printed assignment, lab file or project report (an Indian university, e.g. UPES Dehradun).
The photo may be rotated, tilted or taken at an angle. Read it carefully and return ONLY a JSON object with exactly these keys:
{
 "type": "Assignment" | "Lab file" | "Project report" | "Document",   // "Laboratory report", "Lab record", "Practical file" => "Lab file"
 "name": "student's full name (the person who SUBMITTED it, never the teacher)",
 "sap": "SAP ID, 9 digits, usually starting with 5",
 "roll": "roll number like R2142230226, or empty",
 "batch": "batch / cohort / section exactly as written, or empty",
 "courseCode": "course code like CSEG2060, or empty",
 "subject": "course / subject name, e.g. Operating Systems",
 "title": "assignment / project title or topic, e.g. 'Unit VI: File Systems and Disk Management' or 'Experiments 1 to 8' (join a title printed over two lines)",
 "projectNo": "project number like P06, or empty",
 "groupNo": "group number, or empty",
 "members": [{"name": "", "sap": ""}],   // EVERY student listed (group projects often have a table of names and SAP IDs), in printed order; [] for a single student
 "github": "full GitHub repository URL if printed, else empty",
 "coverDate": "date of submission as YYYY-MM-DD, or empty"
}
Use "" for anything not visible. Do not guess digits you cannot read. No explanation, JSON only.`;


function parseModelJSON(out) {
  let text = out && (out.response ?? out.result?.response ?? out.choices?.[0]?.message?.content);
  if (text && typeof text === 'object') return text;
  text = String(text || '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('model returned no JSON');
  return JSON.parse(m[0].replace(/\/\/[^\n"]*\n/g, '\n'));
}

/** images: one photo, or several orientations of the same photo; the most believable reading wins.
 *  useGemini: read with the Gemini API first (free key), Workers AI only if Gemini fails or is out of free requests. */
async function extract(env, images, useGemini = false) {
  images = (Array.isArray(images) ? images : [images]).slice(0, 4);
  const one = img => useGemini ? geminiOne(env, img).catch(e => { console.log('Gemini', String(e.message).slice(0, 160)); return extractOne(env, img); }) : extractOne(env, img);
  const results = await Promise.all(images.map(img => one(img).then(r => r, e => ({ error: e }))));
  let best = -1;
  results.forEach((r, i) => { if (!r.error) { r.score = score(r.fields); r.index = i; if (best < 0 || r.score > results[best].score) best = i; } });
  if (best < 0) throw results[0].error;
  return results[best];
}

async function extractOne(env, image) {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image || '')) throw new Error('send {image: "data:image/jpeg;base64,..."}');
  if (image.length > 4_500_000) throw new Error('image too large, resize to about 1600 px');
  let lastErr;
  // Workers AI sometimes answers "internal error" for a moment: wait a little and try again, then try the second model
  const tries = [[MODELS[0], 0], [MODELS[0], 800], [MODELS[1], 0]];
  for (const [model, wait] of tries) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    try {
      const out = await env.AI.run(model, {
        messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: image } }] }],
        max_tokens: 700, temperature: 0
      });
      return { fields: cleanFields(parseModelJSON(out)), model };
    } catch (e) { lastErr = e; console.log('AI', model, String(e && e.message).split('\n')[0]); }
  }
  const msg = String(lastErr && lastErr.message || '').split('\n')[0];
  const err = new Error(/daily|allocation|quota|4006/i.test(msg) ? 'The free AI is used up for today. Please type the details.'
    : 'The AI is busy right now. Check the details, or tap ✨ AI again in a minute.');
  err.status = 503;
  throw err;
}

/** Google Gemini API (generativelanguage.googleapis.com), used with a free AI Studio key. */
async function geminiOne(env, image) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image || '');
  if (!m) throw new Error('bad image');
  const model = env.GEMINI_MODEL || 'gemini-flash-lite-latest';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: PROMPT }, { inline_data: { mime_type: m[1], data: m[2] } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json' }
      })
    });
    if (r.status === 503 && attempt === 0) { await new Promise(res => setTimeout(res, 800)); continue; }   // overloaded: one retry
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${d.error && d.error.message || ''}`);
    const text = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    return { fields: cleanFields(parseModelJSON({ response: text })), model: 'gemini:' + model };
  }
  throw new Error('Gemini busy');
}

const csvCell = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? '"' + (/^[=+\-@]/.test(v) ? "'" : '') + v.replace(/"/g, '""') + '"' : v; };

/* ---------- sessions ---------- */
const COOKIE = 'mds';
const SESSION_DAYS = 30;
const cookieHeader = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
async function startSession(env, user) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = await signSession({ sub: user.sub, email: user.email, name: user.name, picture: user.picture, exp }, env.SESSION_SECRET);
  return json({ user: { email: user.email, name: user.name, picture: user.picture } }, 200, { 'set-cookie': cookieHeader(token, SESSION_DAYS * 86400) });
}
const isLocal = url => ['localhost', '127.0.0.1'].includes(url.hostname);
const hasList = v => !!String(v || '').trim();
const isAdminEmail = (env, email) => hasList(env.ADMIN_EMAILS) && emailAllowed(email, env.ADMIN_EMAILS);
const store = env => env.STORE.get(env.STORE.idFromName('main'));

/** One-time move of a user's old KV records into the SQLite store. */
async function migrateFromKV(env, st, sub) {
  if (!env.DATA) return;
  const flag = await env.DATA.get(`migrated:${sub}`);
  if (flag) return;
  const list = [];
  let cursor;
  do {
    const page = await env.DATA.list({ prefix: `u:${sub}:r:`, cursor });
    for (const k of page.keys) { const v = await env.DATA.get(k.name, 'json'); if (v) list.push(v); }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (list.length) await st.importRecords(sub, list.map(r => ({ ...r, source: r.source || 'ai' })));
  await env.DATA.put(`migrated:${sub}`, String(list.length));
}

/* ---------- router ---------- */
export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  const method = request.method;
  const url = new URL(request.url);

  if (method !== 'GET') {   // writes must come from this site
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
    if (path === 'dev-login' && method === 'POST' && env.DEV_LOGIN === '1' && isLocal(url)) {
      const e = String((await request.json()).email || '').toLowerCase();
      return startSession(env, { sub: 'dev-' + e.replace(/[^a-z0-9]/g, '_'), email: e, name: e.split('@')[0], picture: '' });
    }
    if (path === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) });

    // ---- signed-in users only ----
    const session = await readSession(getCookie(request, COOKIE), env.SESSION_SECRET);
    if (!session) return json({ error: 'Please sign in' }, 401);
    if (!emailAllowed(session.email, env.ALLOWED_EMAILS)) return json({ error: 'Not allowed' }, 403);
    const sub = session.sub, st = store(env), t = nowIST();
    const admin = isAdminEmail(env, session.email);
    const autoApprove = !hasList(env.ADMIN_EMAILS) || (hasList(env.AUTO_APPROVE) && emailAllowed(session.email, env.AUTO_APPROVE));
    const profile = await st.ensureUser(session, { admin, autoApprove });
    const aiGlobal = +(env.AI_DAILY_BUDGET || 80), aiUser = +(env.AI_USER_DAILY || 20);

    if (path === 'me') {
      const [mine, all] = await Promise.all([st.usage(t.day, sub), st.usage(t.day, '*')]);
      return json({ user: { email: session.email, name: session.name, picture: session.picture }, status: profile.status, isAdmin: admin,
        ai: admin ? { left: 'unlimited', used: mine } : { left: Math.max(0, Math.min(aiUser - mine, aiGlobal - all)) } });
    }

    if (path.startsWith('admin/')) {
      if (!admin) return json({ error: 'Admins only' }, 403);
      if (path === 'admin/users' && method === 'GET') return json({ users: await st.listUsers(), me: sub });
      if (path === 'admin/stats' && method === 'GET') return json({ ...(await st.stats(t.day)), aiBudget: aiGlobal });
      if (path === 'admin/approve-all' && method === 'POST') {
        const pending = (await st.listUsers()).filter(u => u.status === 'pending').map(u => u.sub);
        return json({ approved: await st.approveMany(pending, session.email) });
      }
      const am = path.match(/^admin\/users\/([\w.-]{1,80})$/);
      if (am && method === 'POST') {
        const { action } = await request.json();
        if (am[1] === sub) return json({ error: 'You cannot change your own access' }, 400);
        const p = await st.getUser(am[1]);
        if (!p) return json({ error: 'User not found' }, 404);
        if (isAdminEmail(env, p.email)) return json({ error: 'Admins are always approved' }, 400);
        if (!['approve', 'block', 'remove'].includes(action)) return json({ error: 'action must be approve, block or remove' }, 400);
        const u = await st.setUserStatus(p.sub, action, session.email);
        return json(u ? { user: u } : { ok: true, removed: p.sub });
      }
      return json({ error: 'not found' }, 404);
    }

    if (profile.status !== 'approved')
      return json({ error: profile.status === 'blocked' ? 'Your access has been removed by the admin' : 'Waiting for admin approval', status: profile.status }, 403);

    if (path === 'extract' && method === 'POST') {
      const { image, images } = await request.json();
      const imgs = (Array.isArray(images) ? images : [image]).filter(Boolean).slice(0, 2);   // each photo turn is one AI read
      if (!imgs.length || imgs.some(i => !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]{1000,}$/.test(i) || i.length > 4_500_000))
        return json({ error: 'Send 1–2 photos as JPEG/PNG data URLs (up to about 1600 px)' }, 400);
      if (admin) {   // admins have no AI limit; their reads are logged but don't use up everyone's daily budget
        const r = await extract(env, imgs, !!env.GEMINI_API_KEY).catch(e => e);
        if (r instanceof Error) return json({ error: r.message, aiLeft: 'unlimited' }, r.status || 500);
        await st.logAiUse(t.day, sub, imgs.length);
        return json({ ...r, aiLeft: 'unlimited' });
      }
      const budget = await st.takeAiBudget(t.day, sub, aiUser, aiGlobal, imgs.length);
      if (!budget.ok) return json({ error: budget.reason === 'user' ? `You have used today's ${aiUser} AI reads. Fill in the fields by hand, or try again tomorrow.`
        : "Today's free AI reads are used up for everyone. Fill in the fields by hand, or try again tomorrow.", budget: 0 }, 429);
      let r;
      try { r = await extract(env, imgs, !!env.GEMINI_API_KEY && env.GEMINI_FOR === 'all'); }
      catch (e) {   // a failed read does not count against the budget
        await st.takeAiBudget(t.day, sub, Infinity, Infinity, -imgs.length);
        return json({ error: e.message, aiLeft: Math.max(0, Math.min(aiUser - budget.mine, aiGlobal - budget.all)) + imgs.length }, e.status || 500);
      }
      return json({ ...r, aiLeft: Math.max(0, Math.min(aiUser - budget.mine, aiGlobal - budget.all)) });
    }

    if (path === 'records' && method === 'GET') {
      await migrateFromKV(env, st, sub);
      return json({ records: await st.listRecords(sub) });
    }
    if (path === 'records' && method === 'POST') {
      const body = await request.json();
      const r = { id: crypto.randomUUID().slice(0, 12), scannedAt: t.iso, scanDate: t.scanDate, scanTime: t.scanTime,
        source: ['phone', 'ai', 'manual'].includes(body.source) ? body.source : 'manual' };
      FIELDS.forEach(k => { r[k] = clip(body.record && body.record[k], 300); });
      r.members = cleanMembers(body.record && body.record.members);
      if (r.members.length) { r.name = r.name || r.members[0].name; r.sap = r.sap || r.members[0].sap; }
      if (!r.name && !r.sap) return json({ error: 'Need at least a name or SAP ID' }, 400);
      return json(await st.insertRecord(sub, r));
    }
    const m = path.match(/^records\/([\w-]{4,40})$/);
    if (m && method === 'PUT') {
      const body = await request.json();
      const rec = await st.updateRecord(sub, m[1], body.record || {});
      return rec ? json({ record: rec }) : json({ error: 'not found' }, 404);
    }
    if (m && method === 'DELETE') return json({ ok: await st.deleteRecord(sub, m[1]) });

    if (path === 'export' && method === 'GET') {
      const fmt = url.searchParams.get('format') || 'json';
      const recs = await st.listRecords(sub);
      const stamp = t.day;
      if (fmt === 'csv') {
        const rows = [CSV_COLS.map(c => c[0])].concat(recs.slice().reverse().flatMap(csvRows).map(r => CSV_COLS.map(c => r[c[1]])));
        return new Response('﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), { headers: {
          'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="mdoscan_${stamp}.csv"`, 'cache-control': 'no-store' } });
      }
      return json({ app: 'MDoScan', account: session.email, exportedAt: t.iso, count: recs.length, records: recs }, 200,
        { 'content-disposition': `attachment; filename="mdoscan_backup_${stamp}.json"` });
    }
    if (path === 'import' && method === 'POST') {
      const body = await request.json();
      return json({ imported: await st.importRecords(sub, Array.isArray(body.records) ? body.records : []) });
    }

    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
