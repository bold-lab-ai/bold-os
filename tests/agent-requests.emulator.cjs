// Firestore rules for the coding agent requests (agentRequests, coding-agents.html), against the demo emulator.
// npx firebase emulators:exec --only firestore --project demo-bold-os "node tests/agent-requests.emulator.cjs"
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
  const PI = 'pi@example.com', ADA = 'ada@example.com', BOB = 'bob@example.com';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [] });
  for (const e of [ADA, BOB]) await db.doc('members/' + e).set({ category: 'internal' });
  const ask = (who, more) => Object.assign({ by: { email: who, name: 'Someone' }, sponsored: false, accountEmail: 'someone@uni.ac.uk', provider: 'Anthropic', price: '$100 a month', at: 1, updatedAt: 1 }, more);
  const make = (who, as, body) => req('agentRequests?documentId=' + who, 'POST', as, body);

  // Asking: anyone who may use the Service desk, once, under their own email, with the three answers.
  assert.equal(await make(ADA, jwt(BOB), ask(ADA)), 403, 'someone else’s request');
  assert.equal(await make(ADA, jwt(ADA), ask(BOB)), 403, 'under someone else’s name');
  assert.equal(await make(ADA, jwt(ADA, false), ask(ADA)), 403, 'a non-Slack account');
  assert.equal(await make(ADA, null, ask(ADA)), 403, 'signed out');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { sponsored: 'no' })), 403, 'sponsored or not, in words');
  const unsaid = ask(ADA); delete unsaid.sponsored;
  assert.equal(await make(ADA, jwt(ADA), unsaid), 403, 'sponsored or not, left out');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { accountEmail: 'not an email' })), 403, 'no email');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { accountEmail: 'a@b.c\nx' })), 403, 'an email and more');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { provider: '' })), 403, 'no provider');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { price: '' })), 403, 'no price');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { provider: 'x'.repeat(121) })), 403, 'a provider too long');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { status: 'approved' })), 403, 'a field of their own');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA, { by: { email: ADA, name: 'Ada', role: 'pi' } })), 403, 'more about themselves');
  assert.equal(await make(ADA, jwt(ADA), ask(ADA)), 200, 'their own request');
  assert.equal(await make(BOB, jwt(BOB), ask(BOB, { sponsored: true, provider: 'OpenAI', price: '$200 a month' })), 200, 'another person’s own, already sponsored');

  // Reading: whoever sees the Service desk reads them all.
  assert.equal(await req('agentRequests/' + ADA, 'GET', jwt(BOB)), 200, 'another member reads it');
  assert.equal(await req('agentRequests', 'GET', jwt(BOB)), 200, 'a member lists them');
  assert.equal(await req('agentRequests/' + ADA, 'GET', jwt(BOB, false)), 403, 'a non-Slack account reads');
  assert.equal(await req('agentRequests/' + ADA, 'GET'), 403, 'signed out reads');

  // Changing: its own person, the answers only (when they first asked stays).
  const keys = ['by', 'sponsored', 'accountEmail', 'provider', 'price', 'at', 'updatedAt'];
  assert.equal(await req('agentRequests/' + ADA, 'PATCH', jwt(ADA), ask(ADA, { sponsored: true, provider: 'OpenAI', updatedAt: 2 }), keys), 200, 'they change theirs');
  assert.equal(await req('agentRequests/' + ADA, 'PATCH', jwt(ADA), ask(ADA, { at: 5, updatedAt: 3 }), keys), 403, 'they change when they asked');
  assert.equal(await req('agentRequests/' + ADA, 'PATCH', jwt(BOB), ask(ADA, { price: 'free', updatedAt: 3 }), keys), 403, 'someone else changes it');
  assert.equal(await req('agentRequests/' + ADA, 'PATCH', jwt(PI), ask(ADA, { price: 'free', updatedAt: 3 }), keys), 403, 'a PI changes it');
  assert.equal((await db.doc('agentRequests/' + ADA).get()).data().provider, 'OpenAI');
  assert.equal((await db.doc('agentRequests/' + ADA).get()).data().sponsored, true);

  // Withdrawing: its own person; a PI or admin removes anyone's.
  assert.equal(await req('agentRequests/' + ADA, 'DELETE', jwt(BOB)), 403, 'someone else removes it');
  assert.equal(await req('agentRequests/' + ADA, 'DELETE', jwt(ADA)), 200, 'they withdraw theirs');
  assert.equal(await req('agentRequests/' + BOB, 'DELETE', jwt(PI)), 200, 'a PI removes one');
  assert.equal((await db.collection('agentRequests').get()).size, 0);

  console.log('agentRequests rules: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
