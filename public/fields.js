/**
 * MDoScan field rules, shared by the phone (browser) and the server.
 *  - parseCover(text): pulls the fields out of OCR text read on the phone (Tesseract)
 *  - cleanFields(raw): normalises fields from either the phone OCR or the AI
 *  - score(f) / goodEnough(f): how believable a reading is (picks photo orientation, decides whether AI is needed)
 * Add your own course codes to KNOWN_COURSES so the subject is always spelled the same way.
 */
export const KNOWN_COURSES = {
  CSEG2060: 'Operating Systems',
  CSAI4014: 'Algorithms for Intelligent Systems and Robotics'
};
export const FIELDS = ['type', 'subject', 'courseCode', 'name', 'sap', 'batch', 'github', 'title', 'roll', 'coverDate', 'remarks', 'projectNo', 'groupNo'];
export const MAX_MEMBERS = 12;
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

export function titleCase(s) {
  return String(s).toLowerCase().replace(/\b([a-z])([a-z']*)/g, (m, a, b) => a.toUpperCase() + b)
    .replace(/\b(I{1,3}|Iv|Vi{0,3}|Ix|Xi{0,2})\b/g, m => m.toUpperCase())
    .replace(/\b(Ntfs|Ext4|Cpu|Os|Ai|Ml)\b/g, m => (m === 'Ext4' ? 'ext4' : m.toUpperCase()))
    .replace(/(\S) (And|Of|The|For|On|In|To|With)\b/g, (m, a, w) => a + ' ' + w.toLowerCase());
}

/** Group members of a project report: [{name, sap}], cleaned, teacher removed, at most MAX_MEMBERS. */
export function cleanMembers(list) {
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch (e) { list = []; } }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list.slice(0, MAX_MEMBERS * 2)) {
    if (!m || typeof m !== 'object') continue;
    let name = clip(m.name, 80).replace(/\s+/g, ' ').replace(/\s*\.$/, '');
    const d = clip(m.sap, 20).replace(/\D/g, '');
    const sap = /^\d{8,10}$/.test(d) ? d : clip(m.sap, 20);
    if (/resham|shiv?wanshi/i.test(name)) continue;
    if (name && name === name.toUpperCase()) name = titleCase(name);
    if (name || sap) out.push({ name, sap });
    if (out.length >= MAX_MEMBERS) break;
  }
  return out;
}

export function cleanFields(raw) {
  const f = {};
  FIELDS.forEach(k => { f[k] = clip(raw && raw[k], 200); });
  f.members = cleanMembers(raw && raw.members);
  f.projectNo = f.projectNo.replace(/^(project\s*no\.?\s*[:\-]?\s*)/i, '');
  f.groupNo = f.groupNo.replace(/^(group\s*no\.?\s*[:\-]?\s*)/i, '');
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
  // a group report: the first student is also the record's main name / SAP ID
  if (f.members.length === 1 && !f.projectNo && !f.groupNo && f.type !== 'Project report') {
    if (!f.name) f.name = f.members[0].name;
    if (!f.sap) f.sap = f.members[0].sap;
    f.members = [];
  }
  if (f.members.length) {
    f.name = f.members[0].name || f.name;
    f.sap = f.members[0].sap || f.sap;
    if (f.type === 'Document' || !f.type) f.type = 'Project report';
  }
  return f;
}

/** How believable a reading is. */
export function score(f) {
  let s = 0;
  const year = new Date().getFullYear();
  if (/^5\d{8}$/.test(f.sap)) s += 3;
  if (f.sap && f.github.includes(f.sap)) s += 2;
  if (KNOWN_COURSES[f.courseCode]) s += 2; else if (/^[A-Z]{4}\d{4}$/.test(f.courseCode)) s += 1;
  if (/^R\d{10}$/.test(f.roll)) s += 1;
  if (f.coverDate && Math.abs(+f.coverDate.slice(0, 4) - year) <= 1) s += 1;
  if (/^[A-Za-z][A-Za-z .']{2,40}$/.test(f.name) && f.name.split(' ').length <= 4) s += 1;
  if (f.batch && f.batch.length <= 30 && !/sap|id/i.test(f.batch)) s += 1;
  if (f.type && f.type !== 'Document') s += 1;
  if (f.members && f.members.length > 1) s += Math.min(4, f.members.filter(m => /^5\d{8}$/.test(m.sap)).length);
  return s;
}

/** Good enough to skip the AI: a valid SAP ID, a name, a subject and a type. */
export function goodEnough(f) {
  if (f.members && f.members.length > 1)
    return f.members.every(m => /^5\d{8}$/.test(m.sap) && /^[A-Za-z][A-Za-z .']{2,40}$/.test(m.name)) && !!f.subject && !!f.type;
  return /^5\d{8}$/.test(f.sap) && /^[A-Za-z][A-Za-z .']{2,40}$/.test(f.name) && !!f.subject && !!f.type && f.type !== 'Document';
}

/* ---------- OCR text -> fields ---------- */
let MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

let LABEL_RE = /^(name|student name|sap ?id|sap|field|details|field details|submitted by|roll ?no\.?|roll number|batch|batch \/ cohort|cohort|github repository|laboratory partner\(s\)|submitted to|date of submission)[:\s]*$/i;
let NOT_NAME_RE = /(universit|report|school|semester|course|system|science|engineering|dehradun|petroleum|energy|studies|algorithm|robotic|management|scheduling|experiment|submitted|details|field|batch|github|teacher|declaration|academic|resham|shivwanshi|b\.?tech|unit|lab|operating|odd|even|autumn|tomorrow|upes)/i;

function titleCase_(s) {
  return s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, function (m, a, b) { return a.toUpperCase() + b; })
    .replace(/\b(I{1,3}|Iv|Vi{0,3}|Ix|Xi{0,2})\b/g, function (m) { return m.toUpperCase(); })
    .replace(/\b(Ntfs|Ext4|Cpu|Os|Ai|Ml)\b/g, function (m) { return m === 'Ext4' ? 'ext4' : m.toUpperCase(); })
    .replace(/(\S) (And|Of|The|For|On|In|To|With)\b/g, function (m, a, w) { return a + ' ' + w.toLowerCase(); });
}

function cleanLine_(s) {
  return s.replace(/^[\s|\[\]{}'"_~—–\-•«»:;,.]+|[\s|\[\]{}'"_~—–\-•«»:;,]+$/g, '').replace(/\s{2,}/g, ' ').trim();
}

function parseText(raw) {
  let text = String(raw || '').replace(/\r/g, '').replace(/[‘’`]/g, "'").replace(/[“”]/g, '"');
  let joined = text.replace(/-\s*\n\s*/g, '-');
  let lines = text.split('\n').map(cleanLine_).filter(function (l) { return l.length > 0; });
  let f = { name: '', sap: '', roll: '', courseCode: '', courseName: '', type: '', title: '', batch: '', coverDate: '', github: '', projectNo: '', groupNo: '' };
  let m, i;

  // SAP ID: 9 digits starting with 5 (5001xxxxx, 5900xxxxx)
  m = text.match(/\b(5\d{8})\b/);
  if (m) f.sap = m[1];

  // Roll number: R + 10 digits (the R is sometimes lost by OCR)
  m = text.match(/\bR\s?(\d{10})\b/i) || text.match(/\b(2\d{9})\b/);
  if (m) f.roll = 'R' + m[1];

  // Course code: 4 letters + 4 digits
  let re = /\b([A-Z]{4})\s?[-–]?\s?(\d{4})\b/g;
  while ((m = re.exec(text)) !== null) {
    let code = m[1] + m[2];
    if (KNOWN_COURSES[code] || /^CS|^EC|^MA|^AI/.test(code)) { f.courseCode = code; break; }
    if (!f.courseCode) f.courseCode = code;
  }
  if (f.courseCode) {
    f.courseName = KNOWN_COURSES[f.courseCode] || '';
    if (!f.courseName) {
      for (i = 0; i < lines.length; i++) {
        if (lines[i].replace(/\s/g, '').indexOf(f.courseCode) >= 0) {
          let rest = cleanLine_(lines[i].replace(/^.*?[A-Z]{4}\s?\d{4}/, ''));
          f.courseName = rest || (lines[i + 1] && !/\d{4}/.test(lines[i + 1]) ? lines[i + 1] : '');
          break;
        }
      }
    }
  }

  // Subject: known subject names even when the code is missing, else the line after "course"
  if (!f.courseName) {
    for (let code2 in KNOWN_COURSES) {
      let words = KNOWN_COURSES[code2].toLowerCase().split(' ').filter(function (w) { return w.length > 3; });
      let hits = words.filter(function (w) { return text.toLowerCase().indexOf(w) >= 0; }).length;
      if (hits >= Math.max(2, words.length - 1)) { f.courseName = KNOWN_COURSES[code2]; if (!f.courseCode) f.courseCode = code2; break; }
    }
  }
  if (!f.courseName) {
    m = text.match(/(?:course|subject)\s*(?:name|title)?\s*[:\-][ \t]*(?:[A-Z]{4}\s?\d{4}\s*[-–—]?\s*)?([A-Za-z][A-Za-z &,]{3,80})/i);
    if (m) f.courseName = cleanLine_(m[1]);
  }
  if (!f.courseName) {
    for (i = 0; i < lines.length - 1; i++) {
      if (/submitted for the course|^course$|^subject$/i.test(lines[i])) {
        f.courseName = cleanLine_(lines[i + 1].replace(/^[A-Z]{4}\s?\d{4}\s*[-–—]?\s*/, '')); break;
      }
    }
  }
  if (f.courseName && f.courseName === f.courseName.toUpperCase()) f.courseName = titleCase_(f.courseName);

  // Type and title
  if (/boratory|lab\s*(report|record|file|manual)|practical\s+(file|record)/i.test(text)) f.type = 'Lab file';
  else if (/assignment/i.test(text)) f.type = 'Assignment';
  else if (/project/i.test(text)) f.type = 'Project report';
  else f.type = 'Document';

  for (i = 0; i < lines.length; i++) {
    if (/^unit\s+[ivx\d]+\b/i.test(lines[i])) {
      f.title = lines[i];
      if (f.title === f.title.toUpperCase()) f.title = titleCase_(f.title);
      break;
    }
  }
  if (!f.title) {
    m = text.match(/experiments?\s+(\d+)\s*(?:to|-|–)\s*(\d+)/i);
    if (m) f.title = 'Experiments ' + m[1] + ' to ' + m[2];
  }
  if (!f.title) {
    for (i = 0; i < lines.length; i++) {
      if (/report on$/i.test(lines[i]) && lines[i + 1]) {
        f.title = lines[i + 1];
        if (lines[i + 2] && /^[A-Za-z][A-Za-z ,:&()'\-]{3,90}$/.test(lines[i + 2]) && !/submitted|course|^by$/i.test(lines[i + 2])) f.title += ' ' + lines[i + 2];
        break;
      }
    }
  }

  // Index of the line that holds the SAP ID
  let sapIdx = -1;
  if (f.sap) for (i = 0; i < lines.length; i++) if (lines[i].indexOf(f.sap) >= 0) { sapIdx = i; break; }

  // Name: explicit label on the same line first
  m = text.match(/\b(?:student\s+)?name\s*[:\-]\s*([A-Za-z][A-Za-z .']{2,40})/i) ||
      text.match(/submitted\s+by\s*[:\-]?[ \t]+([A-Za-z][A-Za-z .']{2,40})/i);
  if (m && !NOT_NAME_RE.test(m[1]) && !LABEL_RE.test(m[1].trim())) f.name = m[1];
  // otherwise the nearest plausible name line just above the SAP ID
  if (!f.name && sapIdx > 0) {
    for (i = sapIdx - 1; i >= Math.max(0, sapIdx - 8); i--) {
      let L = lines[i];
      if (LABEL_RE.test(L)) continue;
      if (/^[A-Za-z][A-Za-z .']{1,40}$/.test(L) && !NOT_NAME_RE.test(L) && /[A-Za-z]{3}/.test(L)) { f.name = L; break; }
    }
  }
  // or the first all-caps 1–4 word line below "Submitted by"
  if (!f.name) {
    for (i = 0; i < lines.length; i++) {
      if (/submitted\s+by/i.test(lines[i])) {
        for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
          if (/^[A-Za-z][A-Za-z .']{2,40}$/.test(lines[j]) && !NOT_NAME_RE.test(lines[j]) && !LABEL_RE.test(lines[j])) { f.name = lines[j]; break; }
        }
        break;
      }
    }
  }
  f.name = titleCase_(cleanLine_(f.name.replace(/\s*\.$/, '')));

  // Batch: explicit label on the same line, else the short line just after the SAP ID / roll
  m = text.match(/\bBatch(?:\s*\/\s*Cohort)?[ \t]*[:\-]?[ \t]*([^\n|]{1,40})/i);
  if (m && cleanLine_(m[1]) && !/^(\/|cohort|details|submitted)/i.test(cleanLine_(m[1]))) f.batch = cleanLine_(m[1]);
  if (!f.batch && sapIdx >= 0) {
    for (i = sapIdx + 1; i < Math.min(lines.length, sapIdx + 4); i++) {
      let B = lines[i];
      if (f.roll && B.replace(/\s/g, '').indexOf(f.roll.slice(1)) >= 0) continue;
      if (B.length <= 40 && !/(submitted|resham|shivwanshi|20\d\d|github|date)/i.test(B) && !LABEL_RE.test(B)) { f.batch = B; }
      break;
    }
  }
  f.batch = f.batch.replace(/\bBech\b/, 'B.Tech');

  // Date on the cover (prefer the one next to "Date")
  let dates = [];
  let dre = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[,.\s]+(20\d{2})/gi;
  while ((m = dre.exec(text)) !== null) dates.push({ d: +m[1], mo: MONTHS[m[2].toLowerCase()], y: +m[3], at: m.index });
  let nre = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2})\b/g;
  while ((m = nre.exec(text)) !== null) dates.push({ d: +m[1], mo: +m[2], y: +m[3], at: m.index });
  if (dates.length) {
    let dateLabel = text.search(/date/i);
    let pick = dates[dates.length - 1];
    if (dateLabel >= 0) dates.forEach(function (x) { if (x.at > dateLabel && x.at - dateLabel < 80) pick = x; });
    if (pick.mo >= 1 && pick.mo <= 12 && pick.d >= 1 && pick.d <= 31)
      f.coverDate = pick.y + '-' + ('0' + pick.mo).slice(-2) + '-' + ('0' + pick.d).slice(-2);
  }

  // Project / group numbers
  m = text.match(/project\s*no\.?\s*[:\-]?[ \t]*([A-Z]{0,2}\s?\d{1,3}[A-Z]?)\b/i);
  if (m) f.projectNo = m[1].replace(/\s/g, '').toUpperCase();
  m = text.match(/group\s*no\.?\s*[:\-]?[ \t]*([A-Z]?\d{1,3}[A-Z]?)\b/i);
  if (m) f.groupNo = m[1].toUpperCase();
  // the "Group No / Batch" labels and values are often printed in two columns: "Batch: 4" may be read as a lone number
  if (!f.batch || /^(group|project)/i.test(f.batch)) {
    m = text.match(/\bbatch\s*[:\-]?[ \t]*([A-Z]?\d{1,2}[A-Z]?)\b/i);
    f.batch = m ? m[1] : '';
  }

  // Group members: table rows like "1 | Arunangshu Borthakur | 500121923"
  f.members = [];
  let seen = {};
  for (i = 0; i < lines.length; i++) {
    m = lines[i].match(/^(?:\d{1,2}\s*[|.)\]]?\s*)?([A-Za-z][A-Za-z .']{2,40}?)\s*[|\]\s]\s*(5\d{8})\b/);
    if (!m || seen[m[2]]) continue;
    let nm = cleanLine_(m[1]);
    if (NOT_NAME_RE.test(nm) || LABEL_RE.test(nm)) continue;
    seen[m[2]] = 1;
    f.members.push({ name: titleCase_(nm), sap: m[2] });
  }
  if (f.members.length < 2) f.members = [];
  else { f.name = f.members[0].name; f.sap = f.members[0].sap; f.type = f.type === 'Document' ? 'Project report' : f.type; }
  if (/project\s+report/i.test(text) && f.type !== 'Lab file') f.type = 'Project report';

  // GitHub link (lines broken at a hyphen are re-joined)
  m = joined.match(/(?:https?:\/\/)?github\.com\/[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-]+)?/i);
  if (m) f.github = 'https://' + m[0].replace(/^https?:\/\//i, '');

  return f;
}


export function parseCover(text) {
  const f = parseText(text);
  return cleanFields({ ...f, subject: f.courseName });
}
