/**
 * Hard Copy Scanner — Google Apps Script web app.
 * Phone camera photo of a report cover -> Google Drive OCR -> parsed fields -> you confirm -> row in a Google Sheet.
 * Runs entirely inside your own Google account (Execute as: Me, Access: Only myself).
 */

var SUBMISSIONS = 'Submissions';
var ROSTER = 'Roster';
var DEADLINES = 'Deadlines';
var HEADERS = ['Scan date', 'Scan time', 'Type', 'Subject', 'Course code', 'Student name', 'SAP ID', 'Batch', 'GitHub repo',
  'Title', 'Roll No', 'Date on cover', 'Late?', 'Remarks', 'Photo', 'Duplicate?', 'In roster?'];
var COL = { sap: 7, course: 5, title: 10, coverDate: 12, late: 13, photo: 15 };

/* ---------- web app entry ---------- */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Hard Copy Scanner')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
}

/** Run this once from the editor: it asks for permissions and creates the Sheet + Drive folder. */
function setup() {
  var ss = getSpreadsheet_();
  getFolder_();
  Logger.log('Sheet ready: ' + ss.getUrl());
}

/* ---------- storage ---------- */
function getSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  var ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Hard Copy Submissions');
    props.setProperty('SHEET_ID', ss.getId());
  }
  ensureSheet_(ss, SUBMISSIONS, HEADERS, [95, 75, 90, 260, 95, 170, 100, 170, 260, 240, 120, 100, 60, 160, 70, 90, 80]);
  ensureSheet_(ss, ROSTER, ['SAP ID', 'Name', 'Roll No', 'Batch', 'Course code'], [110, 200, 130, 180, 110]);
  var d = ensureSheet_(ss, DEADLINES, ['Course code', 'Title contains (optional)', 'Due date & time'], [110, 240, 170]);
  if (d.getLastRow() === 1) d.getRange('E1').setValue('Example: CSEG2060 | Unit VI | 28/11/2026 23:59. Submissions scanned after the due time are marked Late.');
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  return ss;
}

function ensureSheet_(ss, name, headers, widths) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8eefc');
    sh.setFrozenRows(1);
    widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
    if (name === SUBMISSIONS || name === ROSTER) {
      var col = name === SUBMISSIONS ? COL.sap : 1;
      sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat('@'); // keep SAP IDs as text
    }
  }
  return sh;
}

function getFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder('Hard Copy Scans');
  props.setProperty('FOLDER_ID', f.getId());
  return f;
}

/* ---------- called from the phone ---------- */
function getInfo() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(SUBMISSIONS);
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy');
  var n = 0;
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().forEach(function (r) { if (r[0] === today) n++; });
  }
  return { sheetUrl: ss.getUrl(), total: Math.max(0, sh.getLastRow() - 1), today: n };
}

/** Saves the photo to Drive, OCRs it and returns guessed fields for you to confirm. */
function processScan(dataUrl) {
  var parts = String(dataUrl).split(',');
  var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss');
  var blob = Utilities.newBlob(Utilities.base64Decode(parts[1]), mime, 'scan_' + stamp + '.jpg');
  var file = getFolder_().createFile(blob);

  var text = ocr_(blob);
  var f = parseCover(text);
  var roster = lookupRoster_(f.sap);
  if (roster) {
    f.name = roster.name || f.name;
    f.roll = roster.roll || f.roll;
    f.batch = roster.batch || f.batch;
    if (!f.courseCode && roster.courseCode) f.courseCode = roster.courseCode;
  }
  return { fields: f, inRoster: !!roster, photoId: file.getId(), photoUrl: file.getUrl(), text: text.slice(0, 3000) };
}

/** Removes the stored photo when you discard a scan. */
function discardScan(photoId) {
  if (photoId) { try { DriveApp.getFileById(photoId).setTrashed(true); } catch (e) {} }
  return true;
}

/** Appends the confirmed record to the Sheet. */
function saveRecord(f) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_();
    var sh = ss.getSheetByName(SUBMISSIONS);
    var now = new Date();
    var sap = String(f.sap || '').trim();
    var dup = findDuplicate_(sh, sap, f.courseCode, f.title);
    var due = findDue_(ss, f.courseCode, f.title);
    var late = due ? (now.getTime() > due.getTime() ? 'Yes' : 'No') : '';
    var photo = f.photoUrl ? '=HYPERLINK("' + f.photoUrl + '","photo")' : '';
    var coverDate = f.coverDate ? new Date(f.coverDate + 'T00:00:00') : '';
    var tz = Session.getScriptTimeZone();
    var scanDate = Utilities.formatDate(now, tz, 'dd/MM/yyyy');
    var scanTime = Utilities.formatDate(now, tz, 'HH:mm:ss');
    var row = [scanDate, scanTime, f.type || '', f.courseName || '', f.courseCode || '', f.name || '', sap, f.batch || '',
      f.github || '', f.title || '', f.roll || '', coverDate, late, f.remarks || '', photo,
      dup ? 'Yes (row ' + dup + ')' : '', lookupRoster_(sap) ? 'Yes' : 'No'];
    sh.appendRow(row);
    var r = sh.getLastRow();
    sh.getRange(r, 1, 1, 2).setNumberFormat('@').setValues([[scanDate, scanTime]]);
    sh.getRange(r, COL.sap).setNumberFormat('@').setValue(sap);
    if (coverDate) sh.getRange(r, COL.coverDate).setNumberFormat('dd/MM/yyyy');
    if (dup) sh.getRange(r, 1, 1, HEADERS.length).setBackground('#fdf0e1');
    if (late === 'Yes') sh.getRange(r, COL.late).setFontColor('#c2362f').setFontWeight('bold');
    try { writeBackup_(ss); } catch (e) { console.warn('backup failed: ' + e); }
    return { row: r, duplicateOf: dup, late: late, total: r - 1, scanDate: scanDate, scanTime: scanTime };
  } finally {
    lock.releaseLock();
  }
}

/** Checks whether this student's copy of this item is already in the Sheet. */
function checkDuplicate(sap, courseCode, title) {
  var sh = getSpreadsheet_().getSheetByName(SUBMISSIONS);
  return findDuplicate_(sh, String(sap || '').trim(), courseCode, title);
}

/* ---------- helpers ---------- */
function ocr_(blob) {
  var token = ScriptApp.getOAuthToken();
  var boundary = 'hcs' + Date.now();
  var meta = { name: 'hardcopy-ocr-temp', mimeType: 'application/vnd.google-apps.document' };
  var head = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: ' + blob.getContentType() + '\r\n\r\n').getBytes();
  var tail = Utilities.newBlob('\r\n--' + boundary + '--').getBytes();
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=en', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary,
    payload: head.concat(blob.getBytes()).concat(tail),
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) throw new Error('OCR failed: ' + res.getContentText().slice(0, 300));
  var id = JSON.parse(res.getContentText()).id;
  try {
    var out = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=text/plain',
      { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    return out.getContentText('UTF-8');
  } finally {
    UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id,
      { method: 'delete', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  }
}

function lookupRoster_(sap) {
  if (!sap) return null;
  var sh = getSpreadsheet_().getSheetByName(ROSTER);
  if (sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(sap).trim())
      return { name: rows[i][1], roll: rows[i][2], batch: rows[i][3], courseCode: rows[i][4] };
  }
  return null;
}

function findDuplicate_(sh, sap, courseCode, title) {
  if (!sap || sh.getLastRow() < 2) return 0;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, COL.title).getDisplayValues();
  var t = String(title || '').toLowerCase().trim();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r[COL.sap - 1] === sap && r[COL.course - 1] === (courseCode || '') && String(r[COL.title - 1]).toLowerCase().trim() === t) return i + 2;
  }
  return 0;
}

function findDue_(ss, courseCode, title) {
  var sh = ss.getSheetByName(DEADLINES);
  if (!courseCode || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
  var t = String(title || '').toLowerCase();
  for (var i = 0; i < rows.length; i++) {
    var code = String(rows[i][0]).trim().toUpperCase(), key = String(rows[i][1]).trim().toLowerCase(), due = rows[i][2];
    if (code !== courseCode.toUpperCase()) continue;
    if (key && t.indexOf(key) < 0) continue;
    if (due instanceof Date) return due;
    var m = String(due).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59);
  }
  return null;
}

/* ---------- backup + export ---------- */
/** All submission rows as plain objects (photo column gives the real link). */
function readRecords_(ss) {
  var sh = ss.getSheetByName(SUBMISSIONS);
  if (sh.getLastRow() < 2) return [];
  var n = sh.getLastRow() - 1;
  var vals = sh.getRange(2, 1, n, HEADERS.length).getDisplayValues();
  var photos = sh.getRange(2, COL.photo, n, 1).getFormulas();
  return vals.map(function (row, i) {
    var o = {};
    HEADERS.forEach(function (h, j) { o[h] = row[j]; });
    var m = String(photos[i][0]).match(/HYPERLINK\("([^"]+)"/);
    o['Photo'] = m ? m[1] : o['Photo'];
    return o;
  });
}

function upsertFile_(name, content, mime) {
  var folder = getFolder_();
  var it = folder.getFilesByName(name);
  var file;
  if (it.hasNext()) { file = it.next(); file.setContent(content); }
  else file = folder.createFile(name, content, mime);
  return file;
}

/** Keeps an always-current JSON backup in Drive › Hard Copy Scans. */
function writeBackup_(ss) {
  var data = { exportedAt: new Date().toISOString(), sheetUrl: ss.getUrl(), columns: HEADERS, records: readRecords_(ss) };
  return upsertFile_('hardcopy-backup.json', JSON.stringify(data, null, 1), 'application/json');
}

function csvCell_(v) { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

/** Creates the export file in Drive and returns a direct download link. kind = 'csv' | 'json' */
function exportFile(kind) {
  var ss = getSpreadsheet_();
  var file;
  if (kind === 'json') {
    file = writeBackup_(ss);
  } else {
    var recs = readRecords_(ss);
    var lines = [HEADERS.map(csvCell_).join(',')].concat(recs.map(function (r) {
      return HEADERS.map(function (h) { return csvCell_(r[h]); }).join(',');
    }));
    var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmm');
    // BOM so Excel opens it as UTF-8; CRLF line endings for Excel/Windows
    file = getFolder_().createFile('hardcopy-submissions_' + stamp + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv');
  }
  return { url: 'https://drive.google.com/uc?export=download&id=' + file.getId(), name: file.getName(), count: readRecords_(ss).length };
}
