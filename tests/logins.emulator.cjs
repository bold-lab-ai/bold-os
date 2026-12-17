// BOLD's single login (functions/logins.js) against a real Keycloak, the Auth and Firestore emulators. Not in npm test.
// 1. Keycloak 26 on http://localhost:8180 (bin/kc.sh start-dev --http-port=8180, admin / rehearsal-only), with a realm
//    `bold` holding a provider `slack`. Only a throwaway one: this writes to it.
// 2. firebase emulators:start --only auth,firestore --project demo-bold-os
// 3. node tests/logins.emulator.cjs
const assert = require('node:assert');
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'; process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.GCLOUD_PROJECT = 'demo-bold-os'; process.env.FUNCTIONS_EMULATOR = 'true'; process.env.SLACK_BOT_TOKEN = 'outbox'; process.env.API_KEYS_SECRET = '0'.repeat(64); process.env.GOOGLE_OAUTH = '{}';
const F = require('../functions/index.js'), admin = require('../functions/node_modules/firebase-admin');
const db = admin.firestore(), auth = admin.auth(), KC = 'http://localhost:8180', A = KC + '/admin/realms/bold';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('ok   ' + m); };
const refused = async (p, re, m) => { const e = await p.then(() => null, (x) => x); ok(e && re.test(e.message), m + (e ? '' : ' (wasn’t refused)') + (e && !re.test(e.message) ? ' ← ' + e.message : '')); };
const as = (email, data) => ({ data, auth: { uid: email, token: { email, name: email.split('@')[0], firebase: { identities: { 'oidc.slack': ['U'] } } } }, rawRequest: { headers: {} } });
const wrote = (params, before, after) => ({ params, data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } });
let T; const kc = async (m, p, b) => { const r = await fetch(A + p, { method: m, headers: { authorization: 'Bearer ' + T, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const t = await r.text(); return { id: (r.headers.get('location') || '').split('/').pop(), j: t ? JSON.parse(t) : null, s: r.status }; };
const kcUser = async (slackId) => { const u = (await kc('GET', '/users?idpAlias=slack&idpUserId=' + slackId)).j[0]; return u && Object.assign(u, { groups: (await kc('GET', '/users/' + u.id + '/groups')).j.map((g) => g.name) }); };

(async () => {
  T = (await (await fetch(KC + '/realms/master/protocol/openid-connect/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'rehearsal-only' }) })).json()).access_token;
  for (const c of ['people', 'members', 'logins', 'joinRequests', 'apiKeys']) for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
  for (const u of (await auth.listUsers()).users) await auth.deleteUser(u.uid);
  for (const u of (await kc('GET', '/users')).j) if (!u.username.startsWith('service-account')) await kc('DELETE', '/users/' + u.id);
  // The service account, with manage-users and nothing else.
  const old = (await kc('GET', '/clients?clientId=bold-os-sync')).j[0]; if (old) await kc('DELETE', '/clients/' + old.id);
  const c = await kc('POST', '/clients', { clientId: 'bold-os-sync', secret: 'rehearsal-only', standardFlowEnabled: false, serviceAccountsEnabled: true });
  const sa = (await kc('GET', `/clients/${c.id}/service-account-user`)).j, rm = (await kc('GET', '/clients?clientId=realm-management')).j[0];
  const set = (p, v) => db.doc(p).set(v), PI = 'pi@example.com', INES = 'ines@example.com';
  await set('roles/pis', { emails: [PI] }); await set('roles/admins', { emails: [] }); await set('settings/signIn', { mode: 'slack' });
  await set('settings/access', { pages: { requests: { view: 'everyone', edit: 'internal' } } });
  await set('people/UPI', { email: PI, name: 'Pat PI' }); await set('members/' + PI, { category: 'exec', name: 'Pat PI' });
  await set('people/UINES', { email: INES, name: 'Ines Internal' }); await set('members/' + INES, { category: 'internal', name: 'Ines Internal' });
  await set('people/UOLD', { email: 'old@example.com', name: 'Old (Al) Timer' });   // uses BOLD.OS, no record
  await set('people/USTR', { email: 'stranger@example.com', name: 'Never Joined' });
  for (const [uid, id, email] of [['fb-pi', 'UPI', PI], ['fb-old', 'UOLD', 'old@example.com']]) await auth.importUsers([{ uid, email, emailVerified: true, providerData: [{ providerId: 'oidc.slack', uid: id }] }]);

  const run = (d, who = PI) => F.signIn.run(as(who, d)), conn = { action: 'connect', url: KC + '/admin/bold/console/', clientId: 'bold-os-sync', secret: 'rehearsal-only' };
  await refused(run({ action: 'status' }, INES), /Only PIs and admins/, 'only PIs and admins see it');
  await refused(run(Object.assign({}, conn, { secret: 'not-the-secret' })), /refused BOLD.OS’s client/, 'a wrong secret isn’t saved');
  await refused(run(conn), /manage-users/, 'a client without manage-users isn’t saved, and it says why');
  await kc('POST', `/users/${sa.id}/role-mappings/clients/${rm.id}`, [(await kc('GET', `/clients/${rm.id}/roles/manage-users`)).j]);
  ok((await run(conn)).last4 === 'only', 'with it, it’s connected');
  await run({ action: 'mode', mode: 'both' });
  await refused(run({ action: 'mode', mode: 'keycloak' }), /3 to go/, 'it can’t be the main login before everyone has one');
  ok((await run({ action: 'make' })).failed.length === 0, 'everyone’s made');
  const s = await run({ action: 'status' });
  ok(s.made === 3 && s.wanted === 3 && s.noRecord === 1, 'members, and who already used BOLD.OS; not a stranger on the Slack'); ok(!(await kcUser('USTR')), 'who has none');
  const pat = await kcUser('UPI'); ok(pat.groups.includes('bold-exec') && pat.email === PI, 'in their group on Keycloak, which BOLD.OS made');
  const fb = await auth.getUser('fb-pi'); ok(fb.providerData.length === 2 && fb.providerData.some((p) => p.providerId === 'oidc.keycloak' && p.uid === pat.id), 'linked to the account they had');
  await run({ action: 'mode', mode: 'keycloak' }); ok((await db.doc('settings/signIn').get()).data().mode === 'keycloak', 'then it can be the main one');

  // Joining.
  await run({ action: 'approval', approval: 'staff' });
  const req = (o) => Object.assign({ name: 'Nell New', email: 'nell@example.com', role: 'Visitor', institution: 'UCL', status: 'open', at: Date.now(), invitedBy: { id: 'UINES', name: 'Ines Internal', email: INES, status: 'pending' } }, o);
  await set('joinRequests/nell', req());
  const decide = (who, accept = true) => F.decideJoinRequest.run(as(who, { id: 'nell', accept }));
  await refused(decide(PI), /confirms them first/, 'a PI waits for their inviter');
  const v = await decide(INES); ok(v.status === 'open' && v.vouched, 'their inviter confirms'); ok(!(await db.doc('members/nell@example.com').get()).exists, 'which isn’t joining yet');
  await refused(decide(INES), /a PI or admin decides now/, 'their inviter can’t approve them');
  ok((await decide(PI)).status === 'approved', 'a PI approves');
  const m = (await db.doc('members/nell@example.com').get()).data();
  await F.loginMember.run(wrote({ email: 'nell@example.com' }, null, m)); ok(!(await db.collection('logins').where('email', '==', 'nell@example.com').get()).size, 'no account before they’re on the Slack');
  ok((await run({ action: 'status' })).unmatched.some((x) => x.email === 'nell@example.com'), 'PIs see they’re not there yet');
  const p = { email: 'nell@example.com', name: 'Nell New' }; await set('people/UNELL', p); await F.loginPerson.run(wrote({ slackId: 'UNELL' }, null, p));
  const nell = await kcUser('UNELL'); ok(nell && nell.groups.includes('pan-bold') && nell.groups.includes('wiki-users'), 'on the Slack: an account, in PAN-BOLD, with the apps everyone gets');
  // Moving up, leaving, coming back.
  await set('members/nell@example.com', Object.assign({}, m, { category: 'internal' })); await F.loginMember.run(wrote({ email: 'nell@example.com' }, m, Object.assign({}, m, { category: 'internal' })));
  const up = await kcUser('UNELL'); ok(up.groups.includes('bold-internal') && !up.groups.includes('pan-bold') && up.groups.includes('wiki-users'), 'a new group follows, the apps’ stay');
  await db.doc('members/nell@example.com').delete(); await F.loginMember.run(wrote({ email: 'nell@example.com' }, m, null)); ok(!(await kcUser('UNELL')).enabled, 'their record deleted: turned off');
  await set('members/nell@example.com', m); await F.loginMember.run(wrote({ email: 'nell@example.com' }, null, m)); ok((await kcUser('UNELL')).enabled, 'joined again: on');
  // On the Slack with another email.
  await set('members/bob@example.com', { name: 'Bob Both', category: 'pan', approvedAt: Date.now() }); const bob = { email: 'bob@slack.example.com', name: 'Bob B' }; await set('people/UBOB', bob);
  await run({ action: 'match', email: 'bob@example.com', slackId: 'UBOB' }); await F.loginPerson.run(wrote({ slackId: 'UBOB' }, bob, (await db.doc('people/UBOB').get()).data()));
  ok((await kcUser('UBOB')).email === 'bob@example.com' && (await auth.getUserByEmail('bob@example.com')).providerData.some((x) => x.uid === 'UBOB'), 'matched: one account, under the email they joined with');
  console.log('\n' + n + ' checks passed'); process.exit(0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
