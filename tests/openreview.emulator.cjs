// Run against the local demo Firestore emulator with firebase/firestore.rules.
const assert = require('node:assert/strict');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw Error('Use the local demo-bold-os emulators.');
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-bold-os' }); const db = admin.firestore();

function jwt(email, slack = true) {
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ aud: 'demo-bold-os', iss: 'https://securetoken.google.com/demo-bold-os', sub: email, user_id: email, email, iat: now, exp: now + 3600,
    firebase: { identities: { [slack ? 'oidc.slack' : 'google.com']: [email] }, sign_in_provider: slack ? 'oidc.slack' : 'google.com' } }) + '.';
}
function value(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (typeof v === 'object') return { mapValue: { fields: fields(v) } };
  return { stringValue: v };
}
function fields(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)])); }
const base = 'http://127.0.0.1:8080/v1/projects/demo-bold-os/databases/(default)/documents/';
async function req(path, method, token, body, mask) {
  const q = mask ? '?' + mask.map(f => 'updateMask.fieldPaths=' + f).join('&') : '';
  const r = await fetch(base + path + q, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify({ fields: fields(body) }) : undefined });
  return r.status;
}

(async () => {
  const me = 'author@example.test', other = 'coauthor@example.test', path = 'members/' + me;
  for (const role of ['pis', 'admins']) await db.doc('roles/' + role).set({ emails: [] });
  await db.doc('settings/access').set({ pages: { profile: { edit: 'everyone' } } });
  await db.doc(path).delete();
  const update = (id, token = jwt(me)) => req(path, 'PATCH', token, { openReviewId: id }, ['openReviewId']);
  assert.equal(await req(path, 'PATCH', jwt(me), { name: 'Author', email: me, openReviewId: '~Author1' }), 200);
  assert.equal(await update('~Another_Name2'), 200);
  assert.equal(await req(path, 'PATCH', jwt(me), { openReviewId: '~Author2', agentEdit: { name: 'Helper' } }, ['openReviewId', 'agentEdit']), 200);
  assert.equal(await req(path, 'PATCH', jwt(me), { category: 'exec' }, ['category']), 403);
  for (const id of ['Name', '~', '~Bad Name', '~a@b', '~a/b', '~' + 'x'.repeat(120), 3])
    assert.equal(await update(id), 403, String(id));
  assert.equal(await update('~Other1', jwt(other)), 403);
  assert.equal(await update('~Other1', jwt(me, false)), 403);
  assert.equal(await update(''), 200);
  console.log('OpenReview profile rules passed');
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => admin.app().delete());
