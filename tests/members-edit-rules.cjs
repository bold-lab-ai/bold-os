// members/{email} in firestore.rules: a PI or admin changes someone's details (person.html), nobody else does, and each
// person keeps changing their own. Writes are updates of some fields, as the site's are: the rules see the whole record.
//   firebase emulators:exec --only firestore --project demo-test 'node tests/members-edit-rules.cjs'
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-test';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email, slackId, provider = 'oidc.slack') => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: slackId, user_id: slackId, email, firebase: { identities: { [provider]: [slackId] }, sign_in_provider: provider } }) + '.';
};
const val = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : { arrayValue: { values: v.map(val) } };
const update = (email, token, fields) => fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents/members/${email}?currentDocument.exists=true&` +
  Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&'), { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, val(v)])) }) }).then(r => r.status);
(async () => {
  const PI = 'pi@example.org', ADMIN = 'admin@example.org', ONE = 'one@example.org', TWO = 'two@example.org';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [ADMIN] });
  await db.doc('settings/access').set({ pages: { profile: { view: 'everyone', edit: 'everyone' }, people: { view: 'everyone', edit: 'internal' } } });
  // A whole record, as approved and filled in.
  const record = { email: ONE, name: 'One', role: 'Visitor', institution: 'UCL', contact: 'Pi', contactEmail: PI, interests: 'RL', pillars: ['a'], listOnWebsite: false, category: 'internal', categoryBy: PI, categoryAt: 1, requestId: 'r', approvedBy: PI, approvedAt: 1, invitedBy: { email: PI, status: 'confirmed' }, updatedAt: 1 };
  await db.doc('members/' + ONE).set(record);
  const pi = jwt(PI, 'UPI'), adm = jwt(ADMIN, 'UA'), one = jwt(ONE, 'U1'), two = jwt(TWO, 'U2'), github = jwt(PI, 'UPI', 'github.com');
  const role = (r, by) => ({ role: r, roleBy: by, roleAt: 5, updatedAt: 5 });
  const cases = [
    ['a PI changes their role', pi, role('Postdoc', PI), 200],
    ['an admin too', adm, role('PhD student', ADMIN), 200],
    ['their institution', pi, { institution: 'Oxford', updatedAt: 6 }, 200],
    ['their dates', pi, { startDate: '2026-09-01', endDate: '2027-06-30', updatedAt: 6 }, 200],
    ['their pillars and the website', adm, { pillars: ['a', 'b'], listOnWebsite: true, updatedAt: 6 }, 200],
    ['their group, as before', pi, { category: 'associate', categoryBy: PI, categoryAt: 7 }, 200],
    ['a role without who set it', pi, { role: 'PI', updatedAt: 6 }, 403],
    ['a role in someone else’s name', pi, role('PI', ONE), 403],
    ['an empty role', pi, role('', PI), 403],
    ['a role too long', pi, role('x'.repeat(61), PI), 403],
    ['their name', pi, { name: 'Nope', updatedAt: 6 }, 403],
    ['their point of contact', pi, { contact: 'Nope', updatedAt: 6 }, 403],
    ['who approved them', pi, { approvedBy: ONE, updatedAt: 6 }, 403],
    ['their role and group at once', pi, Object.assign(role('PI', PI), { category: 'exec' }), 403],
    ['a feedback style there isn’t', pi, { feedback: 'yelling', updatedAt: 6 }, 403],
    ['someone else', two, { institution: 'Nope', updatedAt: 6 }, 403],
    ['someone else, the role', two, role('PI', TWO), 403],
    ['a PI not signed in with Slack', github, role('PI', PI), 403],
    ['their own role, after a PI’s', one, { name: 'One', email: ONE, role: 'Collaborator', updatedAt: 8 }, 200],
    ['…but not who set it', one, { name: 'One', email: ONE, roleBy: ONE, updatedAt: 8 }, 403],
    ['…nor their group', one, { name: 'One', email: ONE, category: 'exec', updatedAt: 8 }, 403],
  ];
  let failed = 0;
  for (const [name, token, fields, want] of cases) {
    const got = await update(ONE, token, fields);
    if (got !== want) { failed++; console.error('FAIL', name, 'wanted', want, 'got', got); }
  }
  const now = (await db.doc('members/' + ONE).get()).data();
  assert.equal(now.name, 'One'); assert.equal(now.institution, 'Oxford'); assert.equal(now.role, 'Collaborator'); assert.equal(now.roleBy, ADMIN);
  assert.equal(failed, 0);
  console.log(cases.length + ' rules checks passed');
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
