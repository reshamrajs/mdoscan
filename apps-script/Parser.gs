/**
 * Cover-page parser: turns OCR text from a report cover into structured fields.
 * Pure JavaScript (no Apps Script services) so it can also be tested in Node.
 */
// Add your own course codes here so the subject is always spelled the same way.
var KNOWN_COURSES = {
  CSEG2060: 'Operating Systems',
  CSAI4014: 'Algorithms for Intelligent Systems and Robotics'
};

var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

var LABEL_RE = /^(name|student name|sap ?id|sap|field|details|field details|submitted by|roll ?no\.?|roll number|batch|batch \/ cohort|cohort|github repository|laboratory partner\(s\)|submitted to|date of submission)[:\s]*$/i;
var NOT_NAME_RE = /(universit|report|school|semester|course|system|science|engineering|dehradun|petroleum|energy|studies|algorithm|robotic|management|scheduling|experiment|submitted|details|field|batch|github|teacher|declaration|academic|resham|shivwanshi|b\.?tech|unit|lab|operating|odd|even|autumn|tomorrow|upes)/i;

function titleCase_(s) {
  return s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, function (m, a, b) { return a.toUpperCase() + b; })
    .replace(/\b(I{1,3}|Iv|Vi{0,3}|Ix|Xi{0,2})\b/g, function (m) { return m.toUpperCase(); })
    .replace(/\b(Ntfs|Ext4|Cpu|Os|Ai|Ml)\b/g, function (m) { return m === 'Ext4' ? 'ext4' : m.toUpperCase(); })
    .replace(/(\S) (And|Of|The|For|On|In|To|With)\b/g, function (m, a, w) { return a + ' ' + w.toLowerCase(); });
}

function cleanLine_(s) {
  return s.replace(/^[\s|\[\]{}'"_~—–\-•«»:;,.]+|[\s|\[\]{}'"_~—–\-•«»:;,]+$/g, '').replace(/\s{2,}/g, ' ').trim();
}

function parseCover(raw) {
  var text = String(raw || '').replace(/\r/g, '').replace(/[‘’`]/g, "'").replace(/[“”]/g, '"');
  var joined = text.replace(/-\s*\n\s*/g, '-');
  var lines = text.split('\n').map(cleanLine_).filter(function (l) { return l.length > 0; });
  var f = { name: '', sap: '', roll: '', courseCode: '', courseName: '', type: '', title: '', batch: '', coverDate: '', github: '' };
  var m, i;

  // SAP ID: 9 digits starting with 5 (5001xxxxx, 5900xxxxx)
  m = text.match(/\b(5\d{8})\b/);
  if (m) f.sap = m[1];

  // Roll number: R + 10 digits (the R is sometimes lost by OCR)
  m = text.match(/\bR\s?(\d{10})\b/i) || text.match(/\b(2\d{9})\b/);
  if (m) f.roll = 'R' + m[1];

  // Course code: 4 letters + 4 digits
  var re = /\b([A-Z]{4})\s?[-–]?\s?(\d{4})\b/g;
  while ((m = re.exec(text)) !== null) {
    var code = m[1] + m[2];
    if (KNOWN_COURSES[code] || /^CS|^EC|^MA|^AI/.test(code)) { f.courseCode = code; break; }
    if (!f.courseCode) f.courseCode = code;
  }
  if (f.courseCode) {
    f.courseName = KNOWN_COURSES[f.courseCode] || '';
    if (!f.courseName) {
      for (i = 0; i < lines.length; i++) {
        if (lines[i].replace(/\s/g, '').indexOf(f.courseCode) >= 0) {
          var rest = cleanLine_(lines[i].replace(/^.*?[A-Z]{4}\s?\d{4}/, ''));
          f.courseName = rest || (lines[i + 1] && !/\d{4}/.test(lines[i + 1]) ? lines[i + 1] : '');
          break;
        }
      }
    }
  }

  // Subject: known subject names even when the code is missing, else the line after "course"
  if (!f.courseName) {
    for (var code2 in KNOWN_COURSES) {
      var words = KNOWN_COURSES[code2].toLowerCase().split(' ').filter(function (w) { return w.length > 3; });
      var hits = words.filter(function (w) { return text.toLowerCase().indexOf(w) >= 0; }).length;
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
      if (/report on$/i.test(lines[i]) && lines[i + 1]) { f.title = lines[i + 1]; break; }
    }
  }

  // Index of the line that holds the SAP ID
  var sapIdx = -1;
  if (f.sap) for (i = 0; i < lines.length; i++) if (lines[i].indexOf(f.sap) >= 0) { sapIdx = i; break; }

  // Name: explicit label on the same line first
  m = text.match(/\b(?:student\s+)?name\s*[:\-]\s*([A-Za-z][A-Za-z .']{2,40})/i) ||
      text.match(/submitted\s+by\s*[:\-]?[ \t]+([A-Za-z][A-Za-z .']{2,40})/i);
  if (m && !NOT_NAME_RE.test(m[1]) && !LABEL_RE.test(m[1].trim())) f.name = m[1];
  // otherwise the nearest plausible name line just above the SAP ID
  if (!f.name && sapIdx > 0) {
    for (i = sapIdx - 1; i >= Math.max(0, sapIdx - 8); i--) {
      var L = lines[i];
      if (LABEL_RE.test(L)) continue;
      if (/^[A-Za-z][A-Za-z .']{1,40}$/.test(L) && !NOT_NAME_RE.test(L) && /[A-Za-z]{3}/.test(L)) { f.name = L; break; }
    }
  }
  // or the first all-caps 1–4 word line below "Submitted by"
  if (!f.name) {
    for (i = 0; i < lines.length; i++) {
      if (/submitted\s+by/i.test(lines[i])) {
        for (var j = i + 1; j < Math.min(lines.length, i + 8); j++) {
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
      var B = lines[i];
      if (f.roll && B.replace(/\s/g, '').indexOf(f.roll.slice(1)) >= 0) continue;
      if (B.length <= 40 && !/(submitted|resham|shivwanshi|20\d\d|github|date)/i.test(B) && !LABEL_RE.test(B)) { f.batch = B; }
      break;
    }
  }
  f.batch = f.batch.replace(/\bBech\b/, 'B.Tech');

  // Date on the cover (prefer the one next to "Date")
  var dates = [];
  var dre = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[,.\s]+(20\d{2})/gi;
  while ((m = dre.exec(text)) !== null) dates.push({ d: +m[1], mo: MONTHS[m[2].toLowerCase()], y: +m[3], at: m.index });
  var nre = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2})\b/g;
  while ((m = nre.exec(text)) !== null) dates.push({ d: +m[1], mo: +m[2], y: +m[3], at: m.index });
  if (dates.length) {
    var dateLabel = text.search(/date/i);
    var pick = dates[dates.length - 1];
    if (dateLabel >= 0) dates.forEach(function (x) { if (x.at > dateLabel && x.at - dateLabel < 80) pick = x; });
    if (pick.mo >= 1 && pick.mo <= 12 && pick.d >= 1 && pick.d <= 31)
      f.coverDate = pick.y + '-' + ('0' + pick.mo).slice(-2) + '-' + ('0' + pick.d).slice(-2);
  }

  // GitHub link (lines broken at a hyphen are re-joined)
  m = joined.match(/(?:https?:\/\/)?github\.com\/[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-]+)?/i);
  if (m) f.github = 'https://' + m[0].replace(/^https?:\/\//i, '');

  return f;
}

if (typeof module !== 'undefined') module.exports = { parseCover: parseCover };
