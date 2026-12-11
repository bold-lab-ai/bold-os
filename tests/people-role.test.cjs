// The People page's role fix (people.js, firestore.rules on members/{email}): the role choices
// (join-common.js roleOptions) and the page/rules agreement on what a PI or admin writes
// (role, roleBy, roleAt).
// Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function boldJoin(){
  const ctx = { window: {}, BOLD: { escapeHtml: (x) => String(x) } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/join-common.js'), 'utf8'), ctx);
  return ctx.window.BoldJoin;
}

test('the role choices are the join form’s, with the defaults when it has none', () => {
  const j = boldJoin();
  assert.deepStrictEqual(j.roleOptions('PI', ['Postdoc', 'PI']), ['Postdoc', 'PI']);
  assert.deepStrictEqual(j.roleOptions('PI', []), j.ROLES);
});

test('a current role that left the join form stays on offer, first', () => {
  const j = boldJoin();
  assert.deepStrictEqual(j.roleOptions('Researcher', ['PhD student', 'PI']), ['Researcher', 'PhD student', 'PI']);
  assert.deepStrictEqual(j.roleOptions('', ['PI']), ['PI']);
  assert.deepStrictEqual(j.roleOptions(undefined, ['PI']), ['PI']);
});

test('a PI or admin writes role, roleBy and roleAt, and the rules allow exactly that', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/people.js'), 'utf8');
  const rules = fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8');
  assert.match(page, /\.update\(\{ role: roleValue, roleBy: me, roleAt: Date\.now\(\) \}\)/);
  assert.match(rules, /hasOnly\(\['role', 'roleBy', 'roleAt'\]\)/);
  assert.match(rules, /request\.resource\.data\.roleBy == email\(\)/);
  // The member's own edit keeps the server's roleBy and roleAt fields on the record.
  assert.match(rules, /'invitedBy', 'roleBy', 'roleAt', 'test', 'testOf'\]/);
});
