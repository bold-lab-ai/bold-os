// Firestore rules for problem drafts (problemDrafts/{id}: only their owner), against the demo emulator.
// npx firebase emulators:exec --only firestore --project demo-bold-os "node tests/problem-drafts.emulator.cjs"
const assert = require('node:assert/strict');
if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw Error('Use the local demo-bold-os emulators.');
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-bold-os' }); const db = admin.firestore();

function jwt(email, slack = true, keycloak = false) {
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ aud: 'demo-bold-os', iss: 'https://securetoken.google.com/demo-bold-os', sub: email, user_id: email, email, iat: now, exp: now + 3600,
    ...(keycloak ? {boldKeycloakSub:'member',boldKeycloakUntil:Date.now()+60000,boldKeycloakEmail:email,boldKeycloakSlack:'UTESTKC',
      firebase:{identities:{'oidc.slack':['UTESTKC'],'oidc.keycloak':['member']},sign_in_provider:'oidc.keycloak'}} : {
    firebase: { identities: { [slack ? 'oidc.slack' : 'google.com']: [email] }, sign_in_provider: slack ? 'oidc.slack' : 'google.com' } }) }) + '.';
}
function value(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (Array.isArray(v)) return {arrayValue:{values:v.map(value)}};
  if (typeof v === 'object') return { mapValue: { fields: fields(v) } };
  return { stringValue: v };
}
function fields(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)])); }
const base = 'http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/demo-bold-os/databases/(default)/documents/';
async function req(path, method, token, body, mask) {
  const q = mask ? '?' + mask.map(f => 'updateMask.fieldPaths=' + f).join('&') : '';
  const r = await fetch(base + path + q, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify({ fields: fields(body) }) : undefined });
  return r.status;
}


(async () => {
  const me = 'internal@example.com', other = 'associate@example.com', pan = 'pan@example.com', id = 'draft-' + Date.now();
  // Who can do what, as saved (settings/access; the rules refuse everything without it): put back as it was afterwards.
  const table = db.doc('settings/access'), tableBefore = await table.get();
  await table.set({ pages: { projects: { view: 'internal', edit: 'internal' } } });
  const seeded = [];
  for (const [path, data] of [['roles/pis', { emails: [] }], ['roles/admins', { emails: [] }], ['members/' + me, { category: 'internal' }], ['members/' + other, { category: 'internal' }], ['members/' + pan, { category: 'pan' }]]) {
    const ref = db.doc(path);
    if (!(await ref.get()).exists) { await ref.create(data); seeded.push(ref); }
  }
  const row = (email, extra = {}) => ({ email, turns: [{ role: 'assistant', content: 'Describe it' }, { role: 'user', content: 'Runs diverge' }],
    draft: { title: 'T' }, done: false, title: 'T', me: null, createdAt: Date.now(), updatedAt: Date.now(), ...extra });
  try {
    assert.equal(await req('problemDrafts?documentId=' + id, 'POST', jwt(me), row(me)), 200, 'their own');
    assert.equal(await req('problemDrafts/' + id, 'GET', jwt(me)), 200, 'they read it');
    assert.equal(await req('problemDrafts/' + id, 'GET', jwt(other)), 403, 'nobody else reads it');
    assert.equal(await req('problemDrafts/' + id, 'PATCH', jwt(other), row(other)), 403, 'nor takes it over');
    assert.equal(await req('problemDrafts/' + id, 'PATCH', jwt(me), row(me, { done: true, title: 'Better' })), 200, 'they update it');
    assert.equal(await req('problemDrafts?documentId=' + id + 'x', 'POST', jwt(me), row(other)), 403, 'not in someone else’s name');
    assert.equal(await req('problemDrafts?documentId=' + id + 'y', 'POST', jwt(me), row(me, { secret: 1 })), 403, 'no other fields');
    assert.equal(await req('problemDrafts?documentId=' + id + 'z', 'POST', jwt(me, false), row(me)), 403, 'Slack accounts only');
    assert.equal(await req('problemDrafts/' + id, 'DELETE', jwt(other)), 403, 'nobody else deletes it');
    assert.equal(await req('problemDrafts/' + id, 'DELETE', jwt(me)), 200, 'they delete it');
    // The Problem Bank's own row (2026-11-27): without one, it has Projects' (nothing opens in code).
    assert.equal(await req('problemDrafts?documentId=' + id + 'b', 'POST', jwt(pan), row(pan)), 403, 'not PAN-BOLD while Projects is BOLD-internal');
    await table.set({ pages: { projects: { view: 'everyone', edit: 'everyone' } } });
    assert.equal(await req('problemDrafts?documentId=' + id + 'b', 'POST', jwt(pan), row(pan)), 200, 'PAN-BOLD once Projects is open to everyone');
    assert.equal(await req('problemDrafts/' + id + 'b', 'PATCH', jwt(pan), row(pan, { done: true })), 200, 'and updates it');
    assert.equal(await req('problemDrafts?documentId=' + id + 'c', 'POST', jwt(pan, false), row(pan)), 403, 'Slack accounts only, still');
    assert.equal(await req('problemDrafts?documentId=' + id + 'd', 'POST', null, row(pan)), 403, 'nobody signed out');
    // Its row decides, once the table has one.
    await table.set({ pages: { projects: { view: 'everyone', edit: 'everyone' }, 'problem-bank': { view: 'everyone', edit: 'internal' } } });
    assert.equal(await req('problemDrafts?documentId=' + id + 'e', 'POST', jwt(pan), row(pan)), 403, 'not PAN-BOLD when its row says BOLD-internal, whatever Projects says');
    assert.equal(await req('problemDrafts?documentId=' + id + 'f', 'POST', jwt(me), row(me)), 200, 'BOLD-internal then');
    // The Problem Bank opens nothing else: the roster stays People's or Projects'.
    await table.set({ pages: { projects: { view: 'internal', edit: 'internal' }, people: { view: 'internal', edit: 'internal' } } });
    assert.equal(await req('people/nobody', 'GET', jwt(pan)), 403, 'the roster stays closed to PAN-BOLD');
    assert.equal(await req('problemBank/any', 'GET', jwt(pan)), 403, 'problems only through the callable');
    // A project's drafts (projectDrafts/{id}), by Projects' Edit.
    const { me: none, ...pr } = row(me);
    assert.equal(await req('projectDrafts?documentId=' + id, 'POST', jwt(me), pr), 200, 'their own project draft');
    assert.equal(await req('projectDrafts/' + id, 'PATCH', jwt(me), { ...pr, done: true }), 200, 'they update it');
    assert.equal(await req('projectDrafts/' + id, 'GET', jwt(other)), 403, 'nobody else reads it');
    assert.equal(await req('projectDrafts/' + id, 'PATCH', jwt(other), { ...pr, email: other }), 403, 'nor takes it over');
    assert.equal(await req('projectDrafts?documentId=' + id + 'x', 'POST', jwt(me), { ...pr, email: other }), 403, 'not in someone else’s name');
    assert.equal(await req('projectDrafts?documentId=' + id + 'x', 'POST', jwt(me), { ...pr, secret: 1 }), 403, 'no other fields');
    assert.equal(await req('projectDrafts?documentId=' + id + 'x', 'POST', jwt(pan), { ...pr, email: pan }), 403, 'not without Projects’ Edit');
    assert.equal(await req('projectDrafts/' + id, 'DELETE', jwt(me)), 200, 'they delete it');
    const auth = db.doc('settings/problemBankAuth'), person = db.doc('people/UTESTKC');
    const previous = await Promise.all([auth.get(),person.get()]);
    try {
      await auth.set({requireKeycloak:true});
      await person.set({email:me});
      const path='problemDrafts/'+id+'f';
      assert.equal(await req('settings/problemBankAuth','PATCH',jwt(me),{requireKeycloak:false}),403);
      assert.equal(await req(path,'GET',jwt(me)),403,'Slack alone cannot access a private draft');
      assert.equal(await req(path,'PATCH',jwt(me),row(me)),403);
      assert.equal(await req(path,'DELETE',jwt(me)),403);
      assert.equal(await req(path,'GET',jwt(me,true,true)),200);
      assert.equal(await req(path,'PATCH',jwt(me,true,true),row(me)),200);
      assert.equal(await req(path,'GET',jwt(other,true,true)),403);
      assert.equal(await req('consumed/problem-bank/things/example','GET',jwt(me)),403);
      assert.equal(await req('consumed/problem-bank/things/example/by/projects','GET',jwt(me)),403);
      assert.equal(await req('consumed/problem-bank/things/example','GET',jwt(me,true,true)),404);
      await person.delete();
      assert.equal(await req(path,'GET',jwt(me,true,true)),403,'old session after a member leaves');
    } finally {
      for(const snap of previous) await (snap.exists?snap.ref.set(snap.data()):snap.ref.delete());
    }
    console.log('problem and project draft rules: ok');
  } finally {
    await Promise.all([db.doc('problemDrafts/' + id), db.doc('projectDrafts/' + id), ...'bcdef'.split('').map((x) => db.doc('problemDrafts/' + id + x)), ...seeded].map((ref) => ref.delete()));
    if (tableBefore.exists) await table.set(tableBefore.data()); else await table.delete();
    await admin.app().delete();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
