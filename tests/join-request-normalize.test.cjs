// The join request's server checks (functions/index.js normalizeJoinRequest): why join, for
// everyone, and a main supervisor, for PhD students only; relaxed when proposing changes to a
// request that predates them (joinChanges 'ask').
const test = require('node:test');
const assert = require('node:assert');
const { normalizeJoinRequest } = require('../functions/index.js')._internal;

const base = (o) => Object.assign({
  name: 'Ada Byron', email: 'Ada@x.org', institution: 'UCL', role: 'Postdoc',
  contact: 'Inviter', interests: 'RL', startDate: '2026-10-01', endDate: '2027-10-01',
  whyJoin: 'To work with BOLD',
}, o);

test('why join is required for everyone', () => {
  assert.match(normalizeJoinRequest(base({ whyJoin: '' })).error, /why you want to join/);
  const ok = normalizeJoinRequest(base({}));
  assert.strictEqual(ok.error, undefined, 'a filled form has no error');
  assert.strictEqual(ok.request.email, 'ada@x.org', 'the email is lower-cased');
});

test('a PhD student needs a main supervisor; it is kept for them and cleared for everyone else', () => {
  assert.match(normalizeJoinRequest(base({ role: 'PhD student', whyJoin: 'x' })).error, /main supervisor/);
  const phd = normalizeJoinRequest(base({ role: 'PhD student', mainSupervisor: 'Prof. X', whyJoin: 'x' }));
  assert.strictEqual(phd.error, undefined);
  assert.strictEqual(phd.request.mainSupervisor, 'Prof. X');
  // A role other than PhD student: the field is not needed and any value is dropped.
  const other = normalizeJoinRequest(base({ role: 'Postdoc', mainSupervisor: 'Prof. X' }));
  assert.strictEqual(other.error, undefined);
  assert.strictEqual(other.request.mainSupervisor, '');
});

test('proposing changes to a request that predates them relaxes the two new fields', () => {
  const relax = { relax: ['mainSupervisor', 'whyJoin'] };
  // No why join, and a PhD student with no main supervisor: fine when relaxed (an older request).
  assert.strictEqual(normalizeJoinRequest(base({ role: 'PhD student', whyJoin: '', mainSupervisor: '' }), undefined, undefined, relax).error, undefined);
  // …but not when checked as a new or resent request.
  assert.match(normalizeJoinRequest(base({ role: 'PhD student', whyJoin: '', mainSupervisor: 'Prof. X' })).error, /why you want to join/);
  assert.match(normalizeJoinRequest(base({ role: 'PhD student', mainSupervisor: '' })).error, /main supervisor/);
});
