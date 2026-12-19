// The join form's checks (join-common.js): each missing answer shown under its own field.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm'), fs = require('fs'), path = require('path');

const ctx = { window: {}, BOLD: { escapeHtml: (s) => String(s == null ? '' : s) } };
ctx.window.BOLD = ctx.BOLD;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/join-common.js'), 'utf8'), ctx);
const J = ctx.window.BoldJoin;
const fields = (d) => Array.from(J.problems(d)).map((p) => p.field);

test('every missing answer of an empty join form, once each, in the form’s order', () => {
  const d = { name: '', email: '', institution: '', role: '', invitedBy: '', inviterTyped: '', contact: '', interests: '', startDate: '', endDate: '' };
  assert.deepStrictEqual(fields(d), ['jn-name', 'jn-email', 'jn-institution', 'jn-role', 'jn-inviter', 'jn-end', 'jn-interests']);
  // The point of contact: one message, saying to choose from the list once something's typed.
  assert.strictEqual(J.problems(Object.assign({}, d, { inviterTyped: 'Pat' })).filter((p) => p.field === 'jn-inviter')[0].msg, 'Choose them from the list as you type.');
  assert.strictEqual(J.problem(d), 'Give your full name.');
});

test('a filled form has none; roles without an end date need none; dates in order', () => {
  const ok = { name: 'Ada', email: 'ada@x.org', institution: 'UCL', role: 'Postdoc', invitedBy: 'U1', inviterTyped: 'Pat', contact: 'Pat', interests: 'RL', startDate: '2026-10-01', endDate: '2027-10-01' };
  assert.deepStrictEqual(fields(ok), []);
  assert.strictEqual(J.problem(ok), '');
  assert.deepStrictEqual(fields(Object.assign({}, ok, { role: 'PI', endDate: '' })), []);
  assert.deepStrictEqual(fields(Object.assign({}, ok, { endDate: '2026-01-01' })), ['jn-end']);
  assert.deepStrictEqual(fields(Object.assign({}, ok, { email: 'nope' })), ['jn-email']);
});

test('the profile’s form (no name, email or inviter box): its point of contact is the picker', () => {
  const d = { institution: 'UCL', role: 'Postdoc', contact: '', interests: 'RL', endDate: '2027-01-01', bookingUrl: 'http://x' };
  assert.deepStrictEqual(fields(d), ['jn-contact-pick', 'jn-booking']);
});

test('the join form has a Main supervisor box (a name, for students) and asks why they want to join', () => {
  const opt = { roles: J.ROLES, pillars: J.PILLARS };
  // join.html (withIdentity): the sentence under the point of contact, and the two boxes.
  const join = J.fieldsHtml({ mainSupervisor: 'Prof. Pat', whyJoin: 'To work on RL' }, opt, { withIdentity: true });
  assert.ok(join.includes('If your main supervisor is already in BOLD, please choose them as your point of contact.'), 'the sentence');
  assert.ok(join.includes('class="jn-main-sup" maxlength="120" value="Prof. Pat"'), 'the main supervisor, filled');
  assert.ok(join.includes('Can be a PI outside BOLD'), 'the main supervisor can be non-BOLD');
  assert.ok(join.includes('class="jn-why-join"'), 'the why-join box');
  assert.ok(join.includes('value="To work on RL"'), 'why-join, filled');
  // No tick any more, and both boxes on the profile’s form and the inviter’s proposed-changes form too.
  assert.ok(!/<input type="checkbox" class="jn-main-sup"/.test(join), 'no tick');
  const profile = J.fieldsHtml({}, opt, { people: [] });
  assert.ok(profile.includes('jn-main-sup') && profile.includes('jn-why-join'), 'on the profile’s form');
  const proposing = J.fieldsHtml({}, opt, { withIdentity: true, noInviter: true });
  assert.ok(proposing.includes('jn-main-sup') && proposing.includes('jn-why-join'), 'on the proposed-changes form');
});

test('Fellow is a default role, requires an end date, and sits between Adjunct and Postdoc on People', () => {
  const roles = Array.from(J.ROLES);
  assert.ok(roles.includes('Fellow'));
  assert.ok(!Array.from(J.NO_END).includes('Fellow'));

  const base = { name: 'Ada', email: 'ada@x.org', institution: 'Oxford', role: 'Fellow', invitedBy: 'U1', inviterTyped: 'Pat', contact: 'Pat', interests: 'RL', startDate: '2026-10-01', endDate: '' };
  assert.deepStrictEqual(fields(base), ['jn-end']);
  assert.deepStrictEqual(fields(Object.assign({}, base, { endDate: '2027-10-01' })), []);

  const order = Array.from(J.roleOrder());
  assert.strictEqual(order.indexOf('Fellow'), order.indexOf('Adjunct') + 1);
  assert.strictEqual(order.indexOf('Postdoc'), order.indexOf('Fellow') + 1);
  assert.strictEqual(J.roleHeading('Fellow'), 'Fellows');
  assert.strictEqual(J.roleHeading('PI'), 'PIs');
  assert.strictEqual(J.roleHeading('Staff'), 'Staff');
  assert.strictEqual(J.roleHeading('Fellows'), 'Fellows');

  // Custom roles added in settings/joinForm appear before Other and Alumni rather than falling into Other.
  const customOrder = Array.from(J.roleOrder(roles.concat(['Research Engineer'])));
  assert.ok(customOrder.includes('Research Engineer'));
  assert.ok(customOrder.indexOf('Research Engineer') < customOrder.indexOf('Other'));

  // functions/index.js JOIN_ROLES stays in sync with BoldJoin.ROLES.
  const fnSrc = fs.readFileSync(path.join(__dirname, '../functions/index.js'), 'utf8');
  const m = fnSrc.match(/const JOIN_ROLES = (\[[^\]]+\]);/);
  assert.ok(m, 'JOIN_ROLES found in functions/index.js');
  assert.deepStrictEqual(Array.from(vm.runInNewContext(m[1])), roles);
});
