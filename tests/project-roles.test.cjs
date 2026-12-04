// Project roles (functions/project-roles.js): your own role and % FTE, approved by the leader. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const { normalizeRole, leadersOf } = require('../functions/project-roles.js');

test('a role and FTE are checked', () => {
  assert.deepStrictEqual(normalizeRole('lead', 40), { role: 'lead', fte: 40 });
  assert.deepStrictEqual(normalizeRole('supervisor', ''), { role: 'supervisor', fte: null });
  assert.ok(normalizeRole('', 30).error);
  assert.ok(normalizeRole('boss', 10).error);
  assert.ok(normalizeRole('lead', 120).error);
  assert.ok(normalizeRole('lead', 12.5).error);
});

test('the leader is whoever has the Leader role, else whoever registered the project', () => {
  const card = { submittedBy: { email: 'Sub@ucl.ac.uk' } };
  assert.deepStrictEqual(leadersOf({}, card), ['sub@ucl.ac.uk']);
  assert.deepStrictEqual(leadersOf({ 'a@x.org': { role: 'supervisor' } }, card), ['sub@ucl.ac.uk']);
  assert.deepStrictEqual(leadersOf({ 'a@x.org': { role: 'lead', fte: 80 } }, card), ['a@x.org']);
});
