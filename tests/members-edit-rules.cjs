// The person page's pencils (firestore.rules on members/{email}): a PI or admin may change one
// of a member's detail fields at a time (the profile's fields; a role change notes who and when,
// roleBy/roleAt) and nobody else may; the group's and the approval's fields stay out of reach;
// a member keeps editing their own.
// Needs the Firestore emulator running the repo's rules:
//   npx --yes --package firebase-tools firebase emulators:start --only firestore --project demo-bold-os
// then: node tests/members-edit-rules.cjs
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-bold-os';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();
const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
// As the site's sign-in (AGENTS.md): an unsigned token with an email claim; only a Slack
// identity counts as signed in.
const jwt = (email, slackId, provider = 'oidc.slack') => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: slackId, user_id: slackId, email, firebase: { identities: { [provider]: [slackId] }, sign_in_provider: provider } }) + '.';
};
const docUrl = email => root + '/members/' + email;
const str = v => ({ stringValue: v });
const num = () => ({ integerValue: String(Date.now()) });
const fv = v => typeof v === 'string' ? str(v)
  : typeof v === 'number' ? { integerValue: String(v) }
  : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(fv) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fv(x)])) } };
const fieldsOf = doc => Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, fv(v)]));
// A pencil saves just the field (the client's update(): the rules see just those fields);
// a member's own save is their whole record (profile.html's set with merge: the rules see
// the merged record). (This emulator can't evaluate a masked update: the repo's existing
// rules fail the same way, so a plain PATCH stands in for the update's fields.)
const patch = (email, token, fields) => fetch(docUrl(email), { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) }).then(r => r.status);
const roleFields = (r, by) => ({ role: str(r), roleBy: str(by), roleAt: num(), updatedAt: num() });
(async () => {
  const PI = 'pi@example.org', ADMIN = 'admin@example.org', ONE = 'one@example.org', TWO = 'two@example.org';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [ADMIN] });
  await db.doc('settings/access').set({ pages: { profile: { view: 'everyone', edit: 'everyone' }, people: { view: 'everyone', edit: 'internal' } } });
  await db.doc('members/' + ONE).set({ email: ONE, name: 'One', role: 'Visitor', category: 'internal' });
  await db.doc('members/' + TWO).set({ email: TWO, name: 'Two', role: 'Postdoc', category: 'internal' });
  const pi = jwt(PI, 'UPI'), adm = jwt(ADMIN, 'UA'), one = jwt(ONE, 'UO'), notSlack = jwt(PI, 'UPI', 'github.com');
  // One at a time: concurrent writes to the same record would time out their locks.
  const cases = [
    ['a PI fixes someone else’s role, noting who and when', () => patch(ONE, pi, roleFields('PhD student', PI)), 200],
    ['an admin fixes a field too', () => patch(TWO, adm, { institution: str('UCL'), updatedAt: num() }), 200],
    ['…dates together', () => patch(ONE, pi, { startDate: str('2026-09-01'), endDate: str('2027-06-30'), updatedAt: num() }), 200],
    ['…two of the profile’s fields at once', () => patch(TWO, pi, Object.assign(roleFields('Adjunct', PI), { interests: str('world models') })), 200],
    ['…but not with the group', () => patch(ONE, pi, Object.assign(roleFields('PI', PI), { category: str('exec') })), 403],
    ['…not with the name', () => patch(ONE, pi, { name: str('Nope'), updatedAt: num() }), 403],
    ['…not with who approved it', () => patch(ONE, pi, { approvedBy: str('someone'), updatedAt: num() }), 403],
    ['…not an empty role', () => patch(ONE, pi, roleFields('', PI)), 403],
    ['…not naming someone else as fixing it', () => patch(ONE, pi, roleFields('PI', ONE)), 403],
    ['…not without who fixed it', () => patch(ONE, pi, { role: str('PI'), roleAt: num(), updatedAt: num() }), 403],
    ['…not a role longer than 120', () => patch(ONE, pi, roleFields('x'.repeat(121), PI)), 403],
    ['…not a feedback style it doesn’t know', () => patch(ONE, pi, { feedback: str('yelling'), updatedAt: num() }), 403],
    ['…not a website listing that isn’t yes or no', () => patch(ONE, pi, { listOnWebsite: str('yes'), updatedAt: num() }), 403],
  ];
  let failed = false;
  for (const [name, go, want] of cases) {
    const got = await go();
    try { assert.equal(got, want, name + ' → ' + got); }
    catch (e) { failed = true; console.error('FAIL', e.message); }
  }
  // This emulator's plain PATCH replaces the record (it can't evaluate an update's mask);
  // the client's update() leaves the other fields — restore what it would have left.
  await db.doc('members/' + ONE).set({ email: ONE, name: 'One', role: 'PhD student', category: 'internal', roleBy: PI, roleAt: 1, startDate: '2026-09-01', endDate: '2027-06-30', updatedAt: 1 });
  await db.doc('members/' + TWO).set({ email: TWO, name: 'Two', role: 'Adjunct', category: 'internal', institution: 'UCL', roleBy: PI, roleAt: 1, updatedAt: 1, interests: 'world models' });
  // A member keeps editing their own record (their whole record, as profile.html does)…
  const before = (await db.doc('members/' + ONE).get()).data();
  const own = Object.assign({}, before, { role: 'Collaborator', updatedAt: Date.now() });
  let got = await patch(ONE, one, fieldsOf(own));
  try { assert.equal(got, 200, 'a member keeps editing their own details → ' + got); }
  catch (e) { failed = true; console.error('FAIL', e.message); }
  // …but not someone else’s.
  got = await patch(TWO, one, roleFields('PI', ONE));
  try { assert.equal(got, 403, '…but not someone else’s → ' + got); }
  catch (e) { failed = true; console.error('FAIL', e.message); }
  // …and a non-Slack account fixes nothing.
  got = await patch(ONE, notSlack, roleFields('PI', PI));
  try { assert.equal(got, 403, '…and a non-Slack account fixes nothing → ' + got); }
  catch (e) { failed = true; console.error('FAIL', e.message); }
  const after = (await db.doc('members/' + ONE).get()).data();
  assert.equal(after.role, 'Collaborator', 'the member’s own edit stands');
  assert.equal(after.category, 'internal', 'the refused writes changed nothing');
  assert.equal(after.roleBy, PI, 'who fixed the role is kept');
  assert.equal(after.startDate, '2026-09-01', 'the PI’s dates stand');
  const two = (await db.doc('members/' + TWO).get()).data();
  assert.equal(two.role, 'Adjunct', 'the admin’s fix stands');
  assert.equal(two.interests, 'world models', 'the other field of the same save stands');
  if (failed) process.exitCode = 1;
  else console.log('members edit rules: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
