// Firestore rules for partnerships, against the demo emulator.
// npx firebase emulators:exec --only firestore --project demo-bold-os "node tests/partnerships.emulator.cjs"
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
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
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
  const INTERNAL = 'internal@example.com', ASSOC = 'assoc@example.com';
  await db.doc('roles/pis').set({ emails: [] }); await db.doc('roles/admins').set({ emails: [] });
  await db.doc('members/' + INTERNAL).set({ name: 'In', email: INTERNAL, category: 'internal' });
  await db.doc('members/' + ASSOC).set({ name: 'As', email: ASSOC, category: 'associate' });
  await db.doc('settings/access').set({ pages: { profile: { view: 'everyone', edit: 'everyone' } } });
  const p = (by, o) => Object.assign({ name: 'Acme', status: 'active', contributionType: 'compute', contribution: 'GPUs', owner: '', contact: '', url: '', since: '2026', notes: '', ack: null, createdAt: 1, updatedBy: by, updatedAt: 1 }, o);
  const ack = { scope: 'lab', grantId: '', template: 'Thanks.' };
  const make = (id, by, o) => req('partnerships?documentId=' + id, 'POST', jwt(by), p(by, o));
  assert.equal(await make('acme', ASSOC), 403, 'an associate adds one, without a row');
  assert.equal(await make('acme', INTERNAL, { ack }), 200, 'BOLD-internal adds one, without a row');
  assert.equal(await make('plain', INTERNAL), 200, 'one without an acknowledgment');
  assert.equal(await make('Bad_Id', INTERNAL), 403, 'a bad id');
  assert.equal(await make('b', INTERNAL, { updatedBy: ASSOC }), 403, 'as someone else');
  assert.equal(await make('b', INTERNAL, { url: 'javascript:x' }), 403, 'a bad link');
  assert.equal(await make('b', INTERNAL, { status: 'paused' }), 403, 'a bad status');
  assert.equal(await make('b', INTERNAL, { extra: 1 }), 403, 'an unknown field');
  assert.equal(await make('b', INTERNAL, { ack: { scope: 'x', template: 'T' } }), 403, 'a bad acknowledgment');
  assert.equal(await req('partnerships/acme', 'GET'), 403, 'signed out');
  assert.equal(await req('partnerships/acme', 'GET', jwt(ASSOC)), 403, 'an associate reads, without a row');
  assert.equal(await req('partnerships/acme', 'PATCH', jwt(INTERNAL), p(INTERNAL, { name: 'Acme 2' })), 200, 'edits');
  assert.equal(await req('partnerships/acme', 'PATCH', jwt(INTERNAL), p(INTERNAL, { createdAt: 2 })), 403, 'a new one over it');
  await db.doc('settings/access').set({ pages: { partnerships: { view: 'everyone', edit: 'exec' }, profile: { view: 'everyone', edit: 'everyone' } } });
  assert.equal(await req('partnerships/acme', 'GET', jwt(ASSOC)), 200, 'an associate reads, with the row');
  assert.equal(await req('partnerships/acme', 'DELETE', jwt(INTERNAL)), 403, 'removes when Edit is BOLD-exec');
  // What funds each person, on their own profile.
  const mine = { fundingSources: ['acme'], updatedAt: 2 }, keys = Object.keys(mine);
  assert.equal(await req('members/' + ASSOC, 'PATCH', jwt(ASSOC), mine, keys), 200, 'signs up');
  assert.equal(await req('members/' + ASSOC, 'PATCH', jwt(INTERNAL), mine, keys), 403, 'signs someone else up');
  assert.equal(await req('members/' + ASSOC, 'PATCH', jwt(ASSOC), { fundingSources: Array(21).fill('a'), updatedAt: 2 }, keys), 403, 'more than 20');
  console.log('partnerships rules OK');
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
