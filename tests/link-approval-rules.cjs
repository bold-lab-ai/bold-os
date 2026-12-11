// The linkApprovals rules: an incoming link's approval is written only by the server (the card's
// trigger, projectLinkApproval, approveDueLinkApprovals), and read by whoever sees Projects' list.
// Run against the emulators (npm run emulators), as group-rota-rules.cjs.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-bold-os';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();
const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email, slackId, provider = 'oidc.slack') => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: slackId, user_id: slackId, email, firebase: { identities: { [provider]: [slackId] }, sign_in_provider: provider } }) + '.';
};
const get = (path, token) => fetch(root + '/' + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
const write = (path, token) => fetch(root + '/' + path, { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { status: { stringValue: 'approved' } } }) });
(async () => {
  await db.collection('roles').doc('admins').set({ emails: ['admin@example.org'] });
  await db.collection('roles').doc('pis').set({ emails: ['pi@example.org'] });
  await db.collection('settings').doc('access').set({ pages: { projects: { view: 'internal', edit: 'internal' } } });
  await db.collection('members').doc('one@example.org').set({ email: 'one@example.org', name: 'One', category: 'internal' });
  await db.collection('members').doc('pan@example.org').set({ email: 'pan@example.org', name: 'Pan', category: 'pan' });
  await db.collection('linkApprovals').doc('north-1_moon-a').set({ parentId: 'north-1', childId: 'moon-a', status: 'pending', at: 1, dueAt: 2, by: 'one@example.org' });
  const one = jwt('one@example.org', 'U1'), pan = jwt('pan@example.org', 'UP'), adm = jwt('admin@example.org', 'UA');
  const cases = [
    ['signed out read', await get('linkApprovals/north-1_moon-a'), 403],
    ['wrong provider read', await get('linkApprovals/north-1_moon-a', jwt('one@example.org', 'U1', 'github.com')), 403],
    ['Projects list read', await get('linkApprovals/north-1_moon-a', one), 200],
    ['admin read', await get('linkApprovals/north-1_moon-a', adm), 200],
    ['without Projects list', await get('linkApprovals/north-1_moon-a', pan), 403],
    ['client create denied', await write('linkApprovals/north-2_moon-b', one), 403],
    ['client update denied', await write('linkApprovals/north-1_moon-a', one), 403],
    ['admin update denied, server only', await write('linkApprovals/north-1_moon-a', adm), 403]
  ];
  for (const [label, response, code] of cases) assert.equal(response.status, code, `${label}: ${response.status} ${await response.text()}`);
  console.log(`linkApprovals rules: ${cases.length} cases passed`);
})().catch(e => { console.error(e); process.exitCode = 1; });
