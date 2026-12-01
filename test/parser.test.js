// Parser tests on synthetic cover-page text (fictional students), shaped like real OCR output.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Parser.gs'), 'utf8'), ctx);
const parse = ctx.parseCover;

test('assignment cover, labels and values on the same line', () => {
  const f = parse(`School of Computer Science, UPES, Dehradun
AN ASSIGNMENT REPORT ON
UNIT VI: FILE SYSTEMS AND DISK MANAGEMENT
Submitted for the course
CSEG2060 – Operating Systems
Submitted by ANANYA RAO
SAP ID 590011122
Batch 9
Date of submission 28 November 2026`);
  assert.strictEqual(f.type, 'Assignment');
  assert.strictEqual(f.name, 'Ananya Rao');
  assert.strictEqual(f.sap, '590011122');
  assert.strictEqual(f.batch, '9');
  assert.strictEqual(f.courseCode, 'CSEG2060');
  assert.strictEqual(f.courseName, 'Operating Systems');
  assert.strictEqual(f.title, 'Unit VI: File Systems and Disk Management');
  assert.strictEqual(f.coverDate, '2026-11-28');
});

test('lab file cover, table read column by column, GitHub link split over two lines', () => {
  const f = parse(`UNIVERSITY OF PETROLEUM AND ENERGY STUDIES,
LABORATORY REPORT
CSAI4014
Algorithms for Intelligent Systems and Robotics
Experiments 1 to 8
Submitted by
Field
Name
SAP ID
Roll No.
Batch / Cohort
GitHub repository
Details
Kabir Singh
500133344
R2142239999
1 (B.Tech CSE AI & ML B1)
https://github.com/kabir-s/aisr-lab-
500133344
Date of submission: 27 November 2026`);
  assert.strictEqual(f.type, 'Lab file');
  assert.strictEqual(f.name, 'Kabir Singh');
  assert.strictEqual(f.sap, '500133344');
  assert.strictEqual(f.roll, 'R2142239999');
  assert.strictEqual(f.batch, '1 (B.Tech CSE AI & ML B1)');
  assert.strictEqual(f.courseName, 'Algorithms for Intelligent Systems and Robotics');
  assert.strictEqual(f.github, 'https://github.com/kabir-s/aisr-lab-500133344');
  assert.strictEqual(f.title, 'Experiments 1 to 8');
});

test('inline "SAP ID: … Batch: …" and name line above it', () => {
  const f = parse(`ASSIGNMENT REPORT
Unit VI: File Systems and Disk Management
Course: CSEG2060 Operating Systems
Submitted by
ISHA NAIR
SAP ID: 590044455 Batch: 10
Date: 28 November 2026`);
  assert.strictEqual(f.name, 'Isha Nair');
  assert.strictEqual(f.sap, '590044455');
  assert.strictEqual(f.batch, '10');
});

test('unknown course falls back to the text after the code', () => {
  const f = parse(`LAB RECORD
Course: CSEB3011 – Computer Networks
Name: Arjun Mehta
SAP ID: 500155566`);
  assert.strictEqual(f.type, 'Lab file');
  assert.strictEqual(f.courseCode, 'CSEB3011');
  assert.strictEqual(f.courseName, 'Computer Networks');
  assert.strictEqual(f.name, 'Arjun Mehta');
});

test('subject recognised even when OCR loses the course code', () => {
  const f = parse(`ABORATORY REPORT
Algorithms for Intelligent Systems and Robotics
Name: Saanvi Joshi
500166677`);
  assert.strictEqual(f.type, 'Lab file');
  assert.strictEqual(f.courseCode, 'CSAI4014');
  assert.strictEqual(f.courseName, 'Algorithms for Intelligent Systems and Robotics');
});
