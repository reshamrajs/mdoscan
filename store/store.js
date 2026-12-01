/**
 * mdoscan-store — one SQLite-backed Durable Object that holds all users, records and usage counters.
 * Free plan: ~100k rows written / 5M rows read per day, far above 1000 scans a day.
 * The Pages Function calls these methods over RPC (env.STORE.get(id).method(...)).
 */
import { DurableObject } from 'cloudflare:workers';

const COLS = { type: 'type', subject: 'subject', courseCode: 'course_code', name: 'name', sap: 'sap', batch: 'batch', github: 'github',
  title: 'title', roll: 'roll', coverDate: 'cover_date', remarks: 'remarks', projectNo: 'project_no', groupNo: 'group_no' };
const FIELDS = Object.keys(COLS);
/** Group members are kept as JSON text: [{name, sap}] */
const membersText = list => JSON.stringify((Array.isArray(list) ? list : []).slice(0, 12)
  .map(m => ({ name: clip(m && m.name, 80), sap: clip(m && m.sap, 20) })).filter(m => m.name || m.sap));
const membersOf = t => { try { const a = JSON.parse(t || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

function rowToRecord(r) {
  const o = { id: r.id, scannedAt: r.scanned_at, scanDate: r.scan_date, scanTime: r.scan_time, duplicate: r.duplicate || '', source: r.source || '' };
  for (const [k, c] of Object.entries(COLS)) o[k] = r[c] || '';
  o.members = membersOf(r.members);
  if (r.edited_at) o.editedAt = r.edited_at;
  return o;
}
function rowToUser(u) {
  return { sub: u.sub, email: u.email, name: u.name, picture: u.picture, status: u.status, requestedAt: u.requested_at,
    approvedAt: u.approved_at, approvedBy: u.approved_by, blockedAt: u.blocked_at, lastSeen: u.last_seen, records: u.records ?? undefined };
}

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        sub TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, picture TEXT,
        status TEXT NOT NULL DEFAULT 'pending', requested_at TEXT, approved_at TEXT, approved_by TEXT, blocked_at TEXT, last_seen TEXT);
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY, sub TEXT NOT NULL, scanned_at TEXT, scan_date TEXT, scan_time TEXT,
        type TEXT, subject TEXT, course_code TEXT, name TEXT, sap TEXT, batch TEXT, github TEXT, title TEXT, roll TEXT,
        cover_date TEXT, remarks TEXT, duplicate TEXT, source TEXT, edited_at TEXT);
      CREATE INDEX IF NOT EXISTS rec_sub_time ON records(sub, scanned_at);
      CREATE INDEX IF NOT EXISTS rec_sub_sap ON records(sub, sap);
      CREATE INDEX IF NOT EXISTS rec_sub_title ON records(sub, course_code, title);
      CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, who));
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT, at TEXT);
    `);
    // columns added for group project reports (older stores lack them)
    const have = new Set(this.sql.exec('PRAGMA table_info(records)').toArray().map(c => c.name));
    for (const c of ['project_no', 'group_no', 'members']) if (!have.has(c)) this.sql.exec(`ALTER TABLE records ADD COLUMN ${c} TEXT`);
  }

  /* ---------- users ---------- */
  /** Creates the user on first sign-in; keeps admins approved; refreshes name/photo and last-seen (at most hourly). */
  ensureUser(s, { admin, autoApprove }) {
    const now = new Date().toISOString();
    const row = this.sql.exec('SELECT * FROM users WHERE sub = ?', s.sub).toArray()[0];
    if (!row) {
      const status = admin || autoApprove ? 'approved' : 'pending';
      this.sql.exec('INSERT INTO users (sub,email,name,picture,status,requested_at,approved_at,last_seen) VALUES (?,?,?,?,?,?,?,?)',
        s.sub, s.email, clip(s.name, 80), clip(s.picture, 300), status, now, status === 'approved' ? now : null, now);
      return this.getUser(s.sub);
    }
    const stale = !row.last_seen || Date.now() - new Date(row.last_seen).getTime() > 3600_000;
    const promote = admin && row.status !== 'approved';
    const changed = (s.name && row.name !== clip(s.name, 80)) || (s.picture && row.picture !== clip(s.picture, 300)) || row.email !== s.email;
    if (stale || promote || changed) {
      this.sql.exec(`UPDATE users SET email=?, name=COALESCE(NULLIF(?,''),name), picture=COALESCE(NULLIF(?,''),picture), last_seen=?,
        status=CASE WHEN ? THEN 'approved' ELSE status END, approved_at=CASE WHEN ? THEN ? ELSE approved_at END WHERE sub=?`,
        s.email, clip(s.name, 80), clip(s.picture, 300), stale ? now : row.last_seen, promote ? 1 : 0, promote ? 1 : 0, now, s.sub);
    }
    return this.getUser(s.sub);
  }
  getUser(sub) {
    const u = this.sql.exec('SELECT * FROM users WHERE sub = ?', sub).toArray()[0];
    return u ? rowToUser(u) : null;
  }
  listUsers() {
    return this.sql.exec(`SELECT u.*, (SELECT COUNT(*) FROM records r WHERE r.sub = u.sub) AS records FROM users u
      ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, requested_at DESC`).toArray().map(rowToUser);
  }
  setUserStatus(sub, action, by) {
    const now = new Date().toISOString();
    if (action === 'approve') this.sql.exec("UPDATE users SET status='approved', approved_at=?, approved_by=? WHERE sub=?", now, by, sub);
    else if (action === 'block') this.sql.exec("UPDATE users SET status='blocked', blocked_at=? WHERE sub=?", now, sub);
    else if (action === 'remove') { this.sql.exec('DELETE FROM users WHERE sub=?', sub); return null; }
    return this.getUser(sub);
  }
  approveMany(subs, by) {
    const now = new Date().toISOString();
    let n = 0;
    for (const sub of subs.slice(0, 2000)) n += this.sql.exec("UPDATE users SET status='approved', approved_at=?, approved_by=? WHERE sub=? AND status!='approved'", now, by, sub).rowsWritten;
    return n;
  }

  /* ---------- records ---------- */
  listRecords(sub) {
    return this.sql.exec('SELECT * FROM records WHERE sub = ? ORDER BY scanned_at DESC', sub).toArray().map(rowToRecord);
  }
  countRecords(sub) { return this.sql.exec('SELECT COUNT(*) AS n FROM records WHERE sub = ?', sub).one().n; }
  insertRecord(sub, r) {
    let dup = null;
    const saps = new Set([r.sap, ...(r.members || []).map(m => m.sap)].filter(Boolean));
    if (saps.size) {   // same course and title, and any student in common (also inside group member lists)
      const rows = this.sql.exec(`SELECT scan_date, scan_time, id, sap, members FROM records WHERE sub=? AND COALESCE(course_code,'')=? AND LOWER(TRIM(COALESCE(title,'')))=?
        ORDER BY scanned_at`, sub, r.courseCode || '', (r.title || '').toLowerCase().trim()).toArray();
      dup = rows.find(x => saps.has(x.sap) || membersOf(x.members).some(m => saps.has(m.sap))) || null;
    }
    r.duplicate = dup ? `Yes (${dup.scan_date} ${dup.scan_time})` : '';
    this.sql.exec(`INSERT OR REPLACE INTO records (id,sub,scanned_at,scan_date,scan_time,${Object.values(COLS).join(',')},duplicate,source,members)
      VALUES (?,?,?,?,?,${Object.keys(COLS).map(() => '?').join(',')},?,?,?)`,
      r.id, sub, r.scannedAt, r.scanDate, r.scanTime, ...Object.keys(COLS).map(k => clip(r[k], 300)), r.duplicate, clip(r.source, 20), membersText(r.members));
    return { record: r, duplicateOf: dup ? dup.id : null };
  }
  updateRecord(sub, id, fields) {
    const sets = [], vals = [];
    for (const k of FIELDS) if (k in fields) { sets.push(COLS[k] + '=?'); vals.push(clip(fields[k], 300)); }
    if ('members' in fields) { sets.push('members=?'); vals.push(membersText(fields.members)); }
    if (!sets.length) return null;
    const res = this.sql.exec(`UPDATE records SET ${sets.join(',')}, edited_at=? WHERE sub=? AND id=?`, ...vals, new Date().toISOString(), sub, id);
    if (!res.rowsWritten) return null;
    return rowToRecord(this.sql.exec('SELECT * FROM records WHERE sub=? AND id=?', sub, id).one());
  }
  deleteRecord(sub, id) { return this.sql.exec('DELETE FROM records WHERE sub=? AND id=?', sub, id).rowsWritten > 0; }
  importRecords(sub, list) {
    let n = 0;
    for (const x of list.slice(0, 5000)) {
      if (!x || !/^[\w-]{4,40}$/.test(x.id || '')) continue;
      this.sql.exec(`INSERT OR REPLACE INTO records (id,sub,scanned_at,scan_date,scan_time,${Object.values(COLS).join(',')},duplicate,source,members)
        VALUES (?,?,?,?,?,${Object.keys(COLS).map(() => '?').join(',')},?,?,?)`,
        x.id, sub, clip(x.scannedAt, 40), clip(x.scanDate, 12), clip(x.scanTime, 10), ...Object.keys(COLS).map(k => clip(x[k], 300)), clip(x.duplicate, 60), clip(x.source, 20), membersText(x.members));
      n++;
    }
    return n;
  }

  /* ---------- usage counters (AI budget) ---------- */
  usage(day, who) { return this.sql.exec('SELECT n FROM usage WHERE day=? AND who=?', day, who).toArray()[0]?.n || 0; }
  /** Counts one AI read if both the user's and everyone's daily budget allow it. */
  takeAiBudget(day, sub, perUser, global, n = 1) {
    const mine = this.usage(day, sub), all = this.usage(day, '*');
    if (mine + n > perUser) return { ok: false, reason: 'user', mine, all };
    if (all + n > global) return { ok: false, reason: 'global', mine, all };
    this.sql.exec('INSERT INTO usage (day,who,n) VALUES (?,?,?) ON CONFLICT(day,who) DO UPDATE SET n=n+?', day, sub, n, n);
    this.sql.exec("INSERT INTO usage (day,who,n) VALUES (?,'*',?) ON CONFLICT(day,who) DO UPDATE SET n=n+?", day, n, n);
    this.sql.exec('DELETE FROM usage WHERE day < ?', new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10));
    return { ok: true, mine: mine + n, all: all + n };
  }
  /** Logs AI reads for one user only (admins), without touching the shared daily budget. */
  logAiUse(day, sub, n = 1) {
    this.sql.exec('INSERT INTO usage (day,who,n) VALUES (?,?,?) ON CONFLICT(day,who) DO UPDATE SET n=n+?', day, sub, n, n);
  }
  /** Small settings, e.g. the Mac reader's current tunnel address. */
  setMeta(k, v) { this.sql.exec('INSERT INTO meta (k,v,at) VALUES (?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, at=excluded.at', k, String(v), new Date().toISOString()); }
  getMeta(k) { const r = this.sql.exec('SELECT v, at FROM meta WHERE k=?', k).toArray()[0]; return r ? { v: r.v, at: r.at } : null; }
  stats(day) {
    return {
      users: this.sql.exec('SELECT status, COUNT(*) AS n FROM users GROUP BY status').toArray(),
      records: this.sql.exec('SELECT COUNT(*) AS n FROM records').one().n,
      scansToday: this.sql.exec('SELECT COUNT(*) AS n FROM records WHERE substr(scanned_at,1,10)=?', day).one().n,
      aiToday: this.usage(day, '*')
    };
  }
}

export default {
  fetch() { return new Response('mdoscan-store: storage for mdoscan.pages.dev', { status: 404 }); }
};
