// A PI or admin changes a row of someone's details on their page (person.js), in the profile's own editor
// (join-common.js); the rules are tried in tests/members-edit-rules.cjs. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const at = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const ctx = { window: {}, BOLD: { escapeHtml: (x) => String(x), pencilButton: (attrs, off, what) => '<button' + attrs + ' title="Edit ' + what + '"></button>' } };
vm.runInNewContext(at('src/assets/js/join-common.js'), ctx);
const J = ctx.window.BoldJoin;
const ada = { name: 'Ada', email: 'ada@example.org', role: 'Visitor', contact: 'Bob', institution: 'UCL' };
const pencils = (html) => [...html.matchAll(/data-edit="(\w+)"/g)].map((m) => m[1]);
const el = (values) => ({ querySelector: (s) => (s in values ? { value: values[s] } : null), querySelectorAll: () => [] });

test('someone else’s page has no pencils, unless it’s drawn for a PI or admin', () => {
  assert.deepEqual(pencils(J.factsHtml(ada, { other: true })), []);
  assert.deepEqual(pencils(J.factsHtml(ada, { other: true, edit: J.STAFF_ROWS })).sort(), Array.from(J.STAFF_ROWS).sort());
});

test('not on their name, email, group or point of contact, which the profile keeps', () => {
  const html = J.factsHtml(ada, { other: true, edit: J.STAFF_ROWS });
  for (const k of ['contact', 'name', 'email', 'category']) assert.ok(!J.STAFF_ROWS.includes(k), k);
  assert.match(html, /<dt>Point of contact<\/dt><dd>Bob<\/dd>/);
  assert.ok(pencils(J.factsHtml(ada, { edit: true })).includes('contact'));
});

test('the pencils say whose they are', () => {
  assert.match(J.factsHtml(ada, { other: true, edit: ['role'] }), /Edit their role/);
  assert.match(J.factsHtml(ada, { edit: true }), /Edit your role/);
});

test('a row gives only its own field, and a wrong one says why, about them', () => {
  assert.equal(JSON.stringify(J.readRow('role', el({ '.jn-role': 'Postdoc' }), ada, true)), '{"d":{"role":"Postdoc"},"problem":""}');
  assert.equal(J.readRow('role', el({ '.jn-role': '' }), ada, true).problem, 'Choose how they’re related to BOLD.');
  assert.equal(J.readRow('role', el({ '.jn-role': '' }), ada).problem, 'Choose how you’re related to BOLD.');
  assert.match(J.readRow('dates', el({ '.jn-start': '2026-09-01', '.jn-end': '' }), ada, true).problem, /^Give their end date/);
});

test('the rules let PIs and admins write exactly what the pencils set', () => {
  const list = at('firebase/firestore.rules').match(/hasOnly\(\[([^\]]*)\]\)\s*&& \(request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasAny\(\['role'/)[1].match(/\w+/g);
  const none = { querySelector: (s) => (s === '.jn-contact-pick' ? null : { value: 'x', checked: true }), querySelectorAll: () => [] };
  const sets = Array.from(J.STAFF_ROWS).flatMap((k) => Object.keys(J.readRow(k, none, ada, true).d));
  assert.deepEqual(list.sort(), sets.concat(['updatedAt', 'roleBy', 'roleAt', 'agentEdit']).sort());
});
