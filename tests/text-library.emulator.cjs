// Firestore rules for the Text library's entries (texts), against the demo emulator.
// npx firebase emulators:exec --only firestore --project demo-bold-os "node tests/text-library.emulator.cjs"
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
  const PI = 'pi@example.com', EXEC = 'exec@example.com', MEMBER = 'member@example.com';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [] });
  await db.doc('members/' + EXEC).set({ category: 'exec' });
  await db.doc('members/' + MEMBER).set({ category: 'internal' });
  // The Text library's row: BOLD-exec only (PIs and admins count as BOLD-exec).
  await db.doc('settings/access').set({ pages: { 'text-library': { view: 'exec', edit: 'exec' } } });
  const entry = by => ({ title: 'Job description: Postdoc', type: 'job', tags: 'jobs, phd', text: 'We are looking for a postdoc in ML systems.', source: '', createdAt: 1, createdBy: by, createdName: 'A', updatedAt: 1, updatedBy: by, updatedName: 'A', changeNote: '' });

  // Adding: whoever has the Text library's Edit.
  assert.equal(await req('texts?documentId=t1', 'POST', jwt(MEMBER), entry(MEMBER)), 403, 'a BOLD-internal member adds a text');
  assert.equal(await req('texts?documentId=t1', 'POST', jwt(EXEC), entry(EXEC)), 200, 'a BOLD-exec member adds a text');
  assert.equal(await req('texts?documentId=t2', 'POST', jwt(PI), entry(PI)), 200, 'a PI counts as BOLD-exec');
  assert.equal(await req('texts?documentId=t3', 'POST', jwt(PI, false), entry(PI)), 403, 'a non-Slack account adds a text');
  assert.equal(await req('texts?documentId=t3', 'POST', jwt(PI), Object.assign(entry(PI), { file: { path: 'x' } })), 403, 'a client sets a file');
  assert.equal(await req('texts?documentId=t3', 'POST', jwt(PI), Object.assign(entry(PI), { createdBy: EXEC, updatedBy: EXEC })), 403, 'someone else as createdBy');
  assert.equal(await req('texts?documentId=t3', 'POST', jwt(PI), Object.assign(entry(PI), { source: 'http://plain.org' })), 403, 'a non-https source');
  assert.equal(await req('texts?documentId=t3', 'POST', jwt(PI), Object.assign(entry(PI), { source: 'https://jobs.example.org/postdoc' })), 200, 'an https source');
  assert.equal(await req('texts?documentId=t4', 'POST', jwt(PI), Object.assign(entry(PI), { text: 'x'.repeat(200001) })), 403, 'a text too long');
  assert.equal(await req('texts?documentId=t5', 'POST', jwt(PI), Object.assign(entry(PI), { type: 'rant' })), 403, 'an unknown type');

  // Reading and listing: whoever has the Text library's View.
  assert.equal(await req('texts/t1', 'GET', jwt(MEMBER)), 403, 'a BOLD-internal member reads a text');
  assert.equal(await req('texts', 'GET', jwt(MEMBER)), 403, 'a BOLD-internal member lists the texts');
  assert.equal(await req('texts/t1', 'GET', jwt(EXEC)), 200, 'a BOLD-exec member reads a text');
  assert.equal(await req('texts/t1', 'GET', jwt(PI)), 200, 'a PI reads a text');
  assert.equal(await req('texts', 'GET', jwt(EXEC)), 200, 'a BOLD-exec member lists the texts');
  assert.equal(await req('texts/t1', 'GET'), 403, 'signed out');

  // Editing: whoever has the Edit, never the file, never who added it.
  const edit = { title: 'Job description: Postdoc', type: 'job', tags: 'jobs', text: 'Changed.', source: '', updatedAt: 2, updatedBy: PI, updatedName: 'P', changeNote: '' };
  assert.equal(await req('texts/t1', 'PATCH', jwt(MEMBER), Object.assign({}, edit, { updatedBy: MEMBER, updatedName: 'M' }), Object.keys(edit)), 403, 'a BOLD-internal member edits');
  assert.equal(await req('texts/t1', 'PATCH', jwt(PI), edit, Object.keys(edit)), 200, 'a PI edits another member’s text');
  assert.equal(await req('texts/t1', 'PATCH', jwt(EXEC), Object.assign({}, edit, { updatedBy: EXEC, updatedName: 'E' }), Object.keys(edit)), 200, 'another BOLD-exec member edits');
  assert.equal(await req('texts/t2', 'PATCH', jwt(PI), Object.assign({}, edit, { file: { path: 'elsewhere' } }), Object.keys(edit).concat('file')), 403, 'a client changes the file');
  assert.equal(await req('texts/t2', 'PATCH', jwt(PI), Object.assign({}, edit, { createdBy: EXEC }), Object.keys(edit).concat('createdBy')), 403, 'a client changes who added it');

  // Removing: whoever has the Edit.
  assert.equal(await req('texts/t3', 'DELETE', jwt(MEMBER)), 403, 'a BOLD-internal member removes');
  assert.equal(await req('texts/t3', 'DELETE', jwt(PI)), 200, 'a PI removes');

  console.log('texts rules: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
