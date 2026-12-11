// The People page's role fix (firestore.rules on members/{email}): a PI or admin may change a
// member's role (role, roleBy, roleAt) and nobody else may; a member keeps editing their own.
// Needs the Firestore emulator running the repo's rules:
//   npx --yes --package firebase-tools firebase emulators:start --only firestore --project demo-bold-os
// then: node tests/members-role-rules.cjs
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
const patch = async (email, token, fields) => (await fetch(root + '/members/' + email, { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) })).status;
const str = v => ({ stringValue: v });
const roleFields = (r, by) => ({ role: str(r), roleBy: str(by), roleAt: { integerValue: String(Date.now()) } });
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
    ['a PI fixes someone else’s role', () => patch(ONE, pi, roleFields('PhD student', PI)), 200],
    ['an admin fixes a role too', () => patch(TWO, adm, roleFields('Adjunct', ADMIN)), 200],
    ['…but not together with another field', () => patch(ONE, pi, Object.assign(roleFields('PI', PI), { category: str('exec') })), 403],
    ['…not an empty role', () => patch(ONE, pi, roleFields('', PI)), 403],
    ['…not naming someone else as fixing it', () => patch(ONE, pi, roleFields('PI', ONE)), 403],
    ['…not without who fixed it', () => patch(ONE, pi, { role: str('PI'), roleAt: { integerValue: '1' } }), 403],
    ['…not a role longer than 120', () => patch(ONE, pi, roleFields('x'.repeat(121), PI)), 403],
    ['a member keeps editing their own role', () => patch(ONE, one, { role: str('Collaborator') }), 200],
    ['…but not someone else’s', () => patch(TWO, one, roleFields('PI', ONE)), 403],
    ['…and a non-Slack account fixes nothing', () => patch(ONE, notSlack, roleFields('PI', PI)), 403],
  ];
  let failed = false;
  for (const [name, go, want] of cases) {
    const got = await go();
    try { assert.equal(got, want, name + ' → ' + got); }
    catch (e) { failed = true; console.error('FAIL', e.message); }
  }
  const after = (await db.doc('members/' + ONE).get()).data();
  assert.equal(after.role, 'Collaborator', 'the last allowed write stands');
  assert.equal(after.category, 'internal', 'the refused writes changed nothing');
  assert.equal(after.roleBy, PI, 'who fixed it is kept');
  const two = (await db.doc('members/' + TWO).get()).data();
  assert.equal(two.role, 'Adjunct', 'the admin’s fix stands');
  if (failed) process.exitCode = 1;
  else console.log('members role rules: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
