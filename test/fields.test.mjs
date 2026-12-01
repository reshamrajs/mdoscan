import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCover, cleanFields, goodEnough } from '../public/fields.js';

const GROUP = `A Project Report on
Monte Carlo Localisation of an Indoor Robot Using
Particle Filtering and Adaptive KLD Sampling
Submitted for the course
CSAI4014 Algorithms for Intelligent Systems and Robotics
Project No.: P06
Group No.: 12
Batch: 4
Submitted by
S. No. | Name | SAP ID
1 | Arunangshu Borthakur | 500121923
2 | Garvit Upadhyay | 500123407
3 Ada Jagdhari 500123998
Submitted to
Course Faculty, CSAI4014: Mr. Resham Raj Shiwanshi`;

test('group project cover: every member, project, group, batch and two-line title', () => {
  const f = parseCover(GROUP);
  assert.equal(f.type, 'Project report');
  assert.equal(f.projectNo, 'P06');
  assert.equal(f.groupNo, '12');
  assert.equal(f.batch, '4');
  assert.equal(f.title, 'Monte Carlo Localisation of an Indoor Robot Using Particle Filtering and Adaptive KLD Sampling');
  assert.deepEqual(f.members.map(m => m.sap), ['500121923', '500123407', '500123998']);
  assert.equal(f.name, 'Arunangshu Borthakur');
  assert.equal(f.sap, '500121923');
  assert.ok(goodEnough(f));
});

test('members: teacher removed, digits cleaned, a single member folds into name / SAP ID', () => {
  const f = cleanFields({ type: 'Assignment', members: [{ name: 'Resham Raj Shivwanshi', sap: '' }, { name: 'RIYA SHARMA', sap: '5001 11222' }] });
  assert.deepEqual(f.members, []);
  assert.equal(f.name, 'Riya Sharma');
  assert.equal(f.sap, '500111222');
});

test('a group with an unreadable SAP ID is not good enough to skip the check', () => {
  const f = cleanFields({ type: 'Project report', subject: 'Operating Systems', members: [{ name: 'Ada Jagdhari', sap: '5001239' }, { name: 'Vansh Jain', sap: '500123435' }] });
  assert.equal(goodEnough(f), false);
});
