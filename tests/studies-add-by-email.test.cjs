// Studies: a supervisor is added by their email alone, straight from the form, whether or not
// they're on BOLD.OS or its Slack (studyPersonFrom, project-fields.js); the server takes them as
// they are (normalizeStudies) and invites that address to the meeting.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { normalizeStudies } = require('../functions/index.js')._internal;

const ctx = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/project-fields.js'), 'utf8'), ctx);
const from = (...a) => ({ ...ctx.studyPersonFrom(...a) });
const person = (...a) => ({ ...from(...a).person });

test('an email alone adds them, named by it; a name is used when given', () => {
  assert.deepStrictEqual(person('', ' Prof@Uni.example ', 'me@lab.example', []), { name: 'prof@uni.example', email: 'prof@uni.example' });
  assert.deepStrictEqual(person(' Ada L ', 'ada@uni.example', 'me@lab.example', []), { name: 'Ada L', email: 'ada@uni.example' });
});

test('not an email: an error; yourself or someone already there: nothing added', () => {
  assert.strictEqual(from('Ada', 'ada', 'me@lab.example', []).error, 'Give a valid email.');
  assert.strictEqual(from('', '', 'me@lab.example', []).error, 'Give a valid email.');
  assert.deepStrictEqual(from('', 'ME@lab.example', 'me@lab.example', []), {});
  assert.deepStrictEqual(from('', 'ada@uni.example', 'me@lab.example', [{ name: 'Ada', email: 'ada@uni.example' }]), {});
});

test('the form offers the email field at once, not behind the picker', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/studies.js'), 'utf8');
  assert.ok(!/__new__/.test(src), 'no hidden "Someone not on Slack" option');
  assert.ok(/st-new-email/.test(src) && /studyPersonFrom\(/.test(src));
});

test('the server keeps someone with no BOLD.OS profile as they were given', () => {
  const n = normalizeStudies({ people: [{ name: 'prof@uni.example', email: 'prof@uni.example' }] }, 'me@lab.example');
  assert.deepStrictEqual(n.people, [{ name: 'prof@uni.example', email: 'prof@uni.example' }]);
});
