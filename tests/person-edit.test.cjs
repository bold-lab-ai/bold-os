// The person page's pencils (person.js, firestore.rules on members/{email}): a PI or admin
// edits one detail field at a time (role among them, noting who and when, roleBy/roleAt);
// the rules allow exactly those fields for them, and a member keeps editing their own.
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

test('the pencils are on the detail rows, but not on Name, Email, Group or Invited by', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/person.js'), 'utf8');
  const m = page.match(/var EDITABLE = \{([^}]+)\}/);
  assert.ok(m, 'the rows with a pencil (EDITABLE)');
  const labels = [...m[1].matchAll(/'([^']+)':/g)].map((x) => x[1]);
  assert.deepStrictEqual(labels.slice().sort(),
    ['Based in', 'Booking link', 'Dates', 'Feedback', 'Interests', 'Institution', 'Links', 'On the website', 'Point of contact', 'Pillars', 'Pronouns', 'Role'].sort());
  assert.match(page, /BOLD\.pencilButton\(' data-edit="' \+ key \+ '"', '', label, 'fact-edit'\)/, 'the pencil, the same everywhere');
  assert.match(page, /a\.fullWrite && !a\.viewAs/, 'only PIs and admins, not viewing as another group');
});

test('a PI or admin writes just the field, and a role change notes who and when', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/person.js'), 'utf8');
  assert.match(page, /db\.collection\('members'\)\.doc\(personEmail\)\.update\(writes\)/);
  assert.match(page, /writes\.updatedAt = Date\.now\(\)/);
  assert.match(page, /if \(key === 'role'\) \{ writes\.roleBy = viewer; writes\.roleAt = Date\.now\(\); \}/);
});

test('the rules let a PI or admin write those fields only, and note who fixed the role', () => {
  const rules = fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8');
  assert.match(rules, /allow update: if hasFullWrite\(\)\s*&& request\.resource\.data\.keys\(\)\.hasOnly\(\['pronouns', 'institution', 'basedIn', 'links', 'role', 'contact', 'interests', 'pillars', 'listOnWebsite', 'bookingUrl', 'feedback', 'startDate', 'endDate', 'roleBy', 'roleAt', 'updatedAt'\]\)/);
  // a role change notes who fixed it, and roleBy is never someone else.
  assert.match(rules, /'roleBy' in request\.resource\.data\)\)/);
  assert.match(rules, /!\('roleBy' in request\.resource\.data\) \|\| request\.resource\.data\.roleBy == email\(\)/);
  // the group's and the approval's fields stay out of reach.
  const staff = rules.match(/allow update: if hasFullWrite\(\)\s*&& request\.resource\.data\.keys\(\)\.hasOnly\(\[(.*?)\]\)/)[1];
  for (const out of ['category', 'approvedBy', 'requestId', 'invitedBy', 'name', 'email']) assert.ok(!staff.includes("'" + out + "'"), out + ' is out of reach');
  // the member's own edit keeps the server's roleBy and roleAt fields on the record.
  assert.match(rules, /'invitedBy', 'roleBy', 'roleAt', 'test', 'testOf'\]/);
});
