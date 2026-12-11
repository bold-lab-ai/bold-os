// Firestore rules for GPU servers (gpuServers, gpuTokens), against the demo emulator.
// npx firebase emulators:exec --only firestore --project demo-bold-os "node tests/gpu-servers.emulator.cjs"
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
  const PI = 'pi@example.com', INTERNAL = 'internal@example.com', ASSOC = 'assoc@example.com';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [] });
  await db.doc('members/' + INTERNAL).set({ category: 'internal' });
  await db.doc('members/' + ASSOC).set({ category: 'associate' });
  await db.doc('settings/access').delete();
  const server = by => ({ name: 'BOLD H100 Node 01', gpuModel: 'NVIDIA H100 80GB', expectedGpus: 8, vramPerGpuGb: 80, hostname: '', location: 'UCL',
    staleMinutes: 10, overloadPct: 90, maintenance: false, maintenanceNote: '', notes: '', createdAt: 1, updatedBy: by, updatedAt: 1 });

  // No GPU servers row in Who can do what: BOLD-internal, as any page left out (no level in code).
  assert.equal(await req('gpuServers?documentId=s1', 'POST', jwt(ASSOC), server(ASSOC)), 403, 'an associate adds a server with no row');
  assert.equal(await req('gpuServers?documentId=s1', 'POST', jwt(INTERNAL, false), server(INTERNAL)), 403, 'a non-Slack account adds a server');
  assert.equal(await req('gpuServers?documentId=s1', 'POST', jwt(INTERNAL), server(INTERNAL)), 200, 'BOLD-internal adds a server with no row');
  assert.equal(await req('gpuServers?documentId=Bad_Id', 'POST', jwt(INTERNAL), server(INTERNAL)), 403, 'a bad server id');
  assert.equal(await req('gpuServers?documentId=s2', 'POST', jwt(INTERNAL), Object.assign(server(INTERNAL), { updatedBy: PI })), 403, 'someone else as updatedBy');
  assert.equal(await req('gpuServers?documentId=s2', 'POST', jwt(INTERNAL), Object.assign(server(INTERNAL), { telemetry: { source: 'agent' } })), 403, 'telemetry on create');

  // The table's row decides: GPU servers Edit BOLD-exec.
  await db.doc('settings/access').set({ pages: { 'gpu-servers': { view: 'everyone', edit: 'exec' } } });
  assert.equal(await req('gpuServers?documentId=s3', 'POST', jwt(INTERNAL), server(INTERNAL)), 403, 'BOLD-internal adds when Edit is BOLD-exec');
  assert.equal(await req('gpuServers?documentId=s3', 'POST', jwt(PI), server(PI)), 200, 'a PI adds when Edit is BOLD-exec');

  // Reading: whoever may view it, signed in with Slack.
  assert.equal(await req('gpuServers/s1', 'GET', jwt(ASSOC)), 200, 'an associate reads');
  assert.equal(await req('gpuServers/s1', 'GET'), 403, 'signed out');

  // Editing: the fields, and only a manual telemetry snapshot (heartbeats are the server's).
  const edit = { notes: 'Slurm partition gpu', maintenance: true, maintenanceNote: 'Driver upgrade', updatedBy: PI, updatedAt: 2 };
  assert.equal(await req('gpuServers/s1', 'PATCH', jwt(INTERNAL), Object.assign({}, edit, { updatedBy: INTERNAL }), Object.keys(edit)), 403, 'BOLD-internal edits when Edit is BOLD-exec');
  assert.equal(await req('gpuServers/s1', 'PATCH', jwt(PI), edit, Object.keys(edit)), 200, 'a PI edits');
  const manual = { telemetry: { reportedAt: 3, source: 'manual', agentStatus: 'ok', error: '', gpus: [] }, updatedBy: PI, updatedAt: 3 };
  assert.equal(await req('gpuServers/s1', 'PATCH', jwt(PI), manual, Object.keys(manual)), 200, 'a PI records a manual snapshot');
  const forged = { telemetry: { reportedAt: 4, source: 'agent', agentStatus: 'ok', error: '', gpus: [] }, updatedBy: PI, updatedAt: 4 };
  assert.equal(await req('gpuServers/s1', 'PATCH', jwt(PI), forged, Object.keys(forged)), 403, 'a PI forges an agent heartbeat');

  // Removing.
  assert.equal(await req('gpuServers/s1', 'DELETE', jwt(INTERNAL)), 403, 'BOLD-internal removes when Edit is BOLD-exec');
  assert.equal(await req('gpuServers/s1', 'DELETE', jwt(PI)), 200, 'a PI removes');

  // Reporter keys: the server's alone.
  await db.doc('gpuTokens/abc').set({ label: 'k', revoked: false });
  assert.equal(await req('gpuTokens/abc', 'GET', jwt(PI)), 403, 'a PI reads a key hash');
  assert.equal(await req('gpuTokens?documentId=x', 'POST', jwt(PI), { label: 'k' }), 403, 'a PI writes a key');

  console.log('gpuServers rules: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
