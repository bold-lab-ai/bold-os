// BOLD's single login (functions/logins.js): who decides a request to join, who gets an account, and how accounts are
// made and turned off, on a stand-in Keycloak and Firebase. The real Keycloak: tests/logins.emulator.cjs. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../functions/logins.js');
const { joinStep, personName, wantsLogin, realmOf, GROUP_NAMES } = L._internal;

const INV = { email: 'ines@x.org', name: 'Ines' };
const q = (o) => Object.assign({ status: 'open', invitedBy: INV }, o);
const ines = { email: 'ines@x.org', full: false }, pi = { email: 'pi@x.org', full: true }, other = { email: 'o@x.org', full: false };

test('when their inviter alone approves them, as before', () => {
  assert.deepStrictEqual(joinStep(q(), ines, true, false), { decide: true });
  assert.match(joinStep(q(), pi, true, false).refuse, /Only whoever invited them decides/);
  assert.deepStrictEqual(joinStep(q({ invitedBy: null }), pi, true, false), { decide: true });
  assert.ok(joinStep(q({ status: 'approved' }), ines, true, false).refuse);
});

test('when PIs and admins approve too: their inviter confirms, then a PI or admin decides', () => {
  assert.deepStrictEqual(joinStep(q(), ines, true, true), { vouch: true });
  assert.match(joinStep(q(), pi, true, true).refuse, /Ines, who invited them, confirms them first/);
  const v = q({ vouched: { by: 'ines@x.org' } });
  assert.match(joinStep(v, ines, true, true).refuse, /a PI or admin decides now/);
  assert.deepStrictEqual(joinStep(v, pi, true, true), { decide: true });
  assert.deepStrictEqual(joinStep(v, pi, false, true), { decide: true });
  assert.deepStrictEqual(joinStep(q(), ines, false, true), { decide: true }, 'their inviter can decline them');
  assert.deepStrictEqual(joinStep(q({ invitedBy: { email: 'pi@x.org' } }), pi, true, true), { decide: true }, 'a PI who invited them decides at once');
  assert.ok(joinStep(v, other, true, true).refuse);
});

test('who gets an account: members on the Slack, and whoever already uses BOLD.OS', () => {
  const p = { email: 'a@x.org' };
  assert.strictEqual(wantsLogin(p, { category: 'pan' }, false), true);
  assert.strictEqual(wantsLogin(p, null, true), true);
  assert.strictEqual(wantsLogin(p, null, false), false);
  assert.strictEqual(wantsLogin(p, { agent: true }, true), false);
  assert.strictEqual(wantsLogin(null, { category: 'pan' }, true), false);
});

test('a name as Keycloak takes it: without the characters it refuses', () => {
  assert.deepStrictEqual(personName('Ada (Al) Lovelace', 'a@x.org'), { firstName: 'Ada', lastName: 'Al Lovelace' });
  assert.deepStrictEqual(personName('Zoë O’Neil-Müller [she/her] & co', 'a@x.org'), { firstName: 'Zoë', lastName: 'O’Neil-Müller she her co' });
  assert.deepStrictEqual(personName('安 俊明', 'a@x.org'), { firstName: '安', lastName: '俊明' });
  assert.deepStrictEqual(personName('Ada', 'a@x.org'), { firstName: 'Ada', lastName: 'Ada' });
  assert.deepStrictEqual(personName('()', 'ada+1@x.org'), { firstName: 'ada1', lastName: 'ada1' });
});

test('a realm’s address, as its pages or its console give it; https only', () => {
  const r = { base: 'https://kc.example', realm: 'bold' };
  assert.deepStrictEqual(realmOf('https://kc.example/realms/bold'), r);
  assert.deepStrictEqual(realmOf('https://kc.example/admin/bold/console/'), r);
  assert.strictEqual(realmOf('http://kc.example/realms/bold'), null);
  assert.strictEqual(realmOf('http://localhost:8180/realms/bold'), null);
  assert.strictEqual(realmOf('https://kc.example/'), null);
});

// A lab: Firestore, Firebase Auth and Keycloak in memory.
function lab({ people = {}, members = {}, accounts = [], users = [], mode = 'both', gone = [] }){
  const docs = { settings: { signIn: { mode } }, people, members, logins: {}, apiKeys: {} };
  const snap = (c, id) => ({ id, exists: !!docs[c][id], data: () => docs[c][id], ref: ref(c, id) });
  const ref = (c, id) => ({ get: async () => snap(c, id), set: async (v, o) => { docs[c][id] = o && o.merge ? Object.assign({}, docs[c][id], v) : v; } });
  const col = (c) => ({ doc: (id) => ref(c, id), get: async () => ({ docs: Object.keys(docs[c]).map((id) => snap(c, id)) }),
    where: (f, op, v) => ({ limit: () => ({ get: async () => ({ docs: Object.keys(docs[c]).filter((id) => (op === '==' ? docs[c][id][f] === v : docs[c][id][f] > v)).map((id) => snap(c, id)) }) }) }) });
  const auth = { getUsers: async ([by]) => ({ users: accounts.filter((a) => (by.email ? a.email === by.email : a.providerData.some((p) => p.providerId === by.providerId && p.uid === by.providerUid))) }),
    createUser: async (o) => { const a = Object.assign({ uid: 'new' + accounts.length, providerData: [] }, o); accounts.push(a); return a; },
    updateUser: async (uid, o) => { const a = accounts.find((x) => x.uid === uid); if (o.providerToLink) a.providerData.push(o.providerToLink); if ('disabled' in o) a.disabled = o.disabled; return a; },
    revokeRefreshTokens: async (uid) => { accounts.find((x) => x.uid === uid).revoked = true; },
    listUsers: async () => ({ users: accounts }) };
  const groups = [], secret = '0'.repeat(64);
  const K = L._internal, kc = async (url, o = {}) => {
    const u = new URL(url), seg = u.pathname.split('/').slice(4), body = o.body && o.method !== 'GET' && !u.pathname.endsWith('/token') ? JSON.parse(o.body) : null;
    const res = (status, j, location) => ({ ok: status < 400, status, headers: { get: () => location || null }, text: async () => (j === undefined ? '' : JSON.stringify(j)), json: async () => j });
    if (u.pathname.endsWith('/token')) return String(o.body).includes('right-secret') ? res(200, { access_token: 't', expires_in: 300 }) : res(401, { error: 'unauthorized_client' });
    const user = users.find((x) => x.id === seg[1]);
    if (seg[0] === 'sessions') { users.forEach((x) => { x.sessions = (x.sessions || []).filter((s) => s.id !== seg[1]); }); return res(204); }
    if (seg[2] === 'credentials') { if (seg[4] === 'moveToFirst') { user.creds = [seg[3]].concat(user.creds.filter((c) => c !== seg[3])); return res(204); } return res(200, (user.creds || []).map((type) => ({ id: type, type }))); }
    if (seg[2] === 'sessions') return res(200, user.sessions || []);
    if (seg[0] === 'groups') { if (o.method === 'POST') { groups.push({ id: 'g-' + body.name, name: body.name }); return res(201); } return res(200, groups); }
    if (seg[1] === 'count') return res(200, users.length);
    if (!seg[1] && o.method === 'POST') { users.push(Object.assign({ id: 'k' + users.length, links: [], groups: [] }, body)); return res(201, undefined, url + '/k' + (users.length - 1)); }
    if (!seg[1]) return res(200, users.filter((x) => (u.searchParams.get('email') ? x.email === u.searchParams.get('email') : x.links.some((l) => l.userId === u.searchParams.get('idpUserId')))));
    if (seg[2] === 'federated-identity') { if (o.method === 'POST') { user.links.push(body); return res(204); } return res(200, user.links); }
    if (seg[2] === 'logout') { user.loggedOut = true; return res(204); }
    if (seg[2] === 'groups') { if (o.method === 'PUT') user.groups.push(groups.find((x) => x.id === seg[3])); else if (o.method === 'DELETE') user.groups = user.groups.filter((x) => x.id !== seg[3]); return res(200, user.groups); }
    if (o.method === 'PUT') { Object.assign(user, body); return res(204); }
    return res(200, user);
  };
  const api = L({ db: { collection: col }, auth: () => auth, secret: () => secret, HttpsError: class extends Error { constructor(c, m){ super(m); this.code = c; } },
    logger: { info(){}, error(){} }, groupOf: (m) => (m && GROUP_NAMES[m.category] ? m.category : 'pan'), slackGone: async (id) => gone.includes(id), fetch: kc });
  return { api, docs, accounts, users, connect: () => api.run({ action: 'connect', url: 'https://kc.example/realms/bold', clientId: 'bold-os-sync', secret: 'right-secret' }, 'pi@x.org') };
}
const slackAccount = (uid, id, email) => ({ uid, email, providerData: [{ providerId: 'oidc.slack', uid: id }] });

test('a newcomer gets both accounts, tied to their Slack ID, in their group; doing it again changes nothing', async () => {
  const l = lab({ people: { UNEW: { email: 'new@x.org', name: 'Nell New' } }, members: { 'new@x.org': { category: 'associate' } } });
  await l.connect();
  assert.strictEqual(await l.api.reconcile('UNEW'), 'made');
  assert.strictEqual(l.users[0].links[0].userId, 'UNEW');
  assert.deepStrictEqual(l.users[0].groups.map((g) => g.name), ['bold-associate']);
  assert.deepStrictEqual(l.accounts[0].providerData.map((p) => p.providerId + ' ' + p.uid), ['oidc.slack UNEW', 'oidc.keycloak k0']);
  await l.api.reconcile('UNEW');
  assert.strictEqual(l.users.length, 1); assert.strictEqual(l.accounts.length, 1); assert.strictEqual(l.accounts[0].providerData.length, 2);
  // Moved up: the one group of ours changes, an app's own stays.
  l.users[0].groups.push({ id: 'w', name: 'wiki-users' });
  l.docs.members['new@x.org'] = { category: 'staff' };
  await l.api.onMember('new@x.org', { category: 'associate' }, { category: 'staff' });
  assert.deepStrictEqual(l.users[0].groups.map((g) => g.name).sort(), ['bold-staff', 'wiki-users']);
});

test('someone who already has both is linked, not made again, and keeps their BOLD.OS account', async () => {
  const l = lab({ people: { UADA: { email: 'ada@x.org', name: 'Ada' } }, accounts: [slackAccount('fb-ada', 'UADA', 'ada@x.org')],
    users: [{ id: 'kc-ada', email: 'ada@x.org', emailVerified: true, enabled: true, links: [], groups: [] }] });
  await l.connect();
  assert.strictEqual(await l.api.reconcile('UADA'), 'made');
  assert.strictEqual(l.users.length, 1);
  assert.deepStrictEqual(l.accounts.map((a) => a.uid + ' ' + a.providerData.map((p) => p.uid)), ['fb-ada UADA,kc-ada']);
});

test('nobody gets another person’s account by having their email', async () => {
  const l = lab({ people: { UEVIL: { email: 'ada@x.org' } }, members: { 'ada@x.org': { category: 'exec' } }, accounts: [slackAccount('fb-ada', 'UADA', 'ada@x.org')] });
  await l.connect();
  assert.strictEqual(await l.api.reconcile('UEVIL'), 'error');
  assert.match(l.docs.logins.UEVIL.error, /Another Slack account/);
  assert.strictEqual(l.accounts[0].providerData.length, 1);
});

test('off the roster: turned off only if Slack says they’ve gone, and on again if they come back', async () => {
  const l = lab({ people: { UADA: { email: 'ada@x.org', name: 'Ada' } }, members: { 'ada@x.org': { category: 'pan' } }, gone: [] });
  await l.connect(); await l.api.reconcile('UADA');
  const p = l.docs.people.UADA; delete l.docs.people.UADA;
  assert.strictEqual(await l.api.reconcile('UADA'), 'none', 'a gap in the roster turns nobody off');
  assert.strictEqual(l.users[0].enabled, true);
  const l2 = lab({ people: { UADA: p }, members: { 'ada@x.org': { category: 'pan' } }, gone: ['UADA'] });
  await l2.connect(); await l2.api.reconcile('UADA'); delete l2.docs.people.UADA;
  assert.strictEqual(await l2.api.reconcile('UADA'), 'off');
  assert.ok(!l2.users[0].enabled && l2.users[0].loggedOut && l2.accounts[0].disabled && l2.accounts[0].revoked);
  l2.docs.people.UADA = p;
  assert.strictEqual(await l2.api.reconcile('UADA'), 'made');
  assert.ok(l2.users[0].enabled && !l2.accounts[0].disabled);
  l2.users[0].enabled = false;
  assert.strictEqual(await l2.api.reconcile('UADA'), 'error', 'turned off by hand on Keycloak: that stands');
});

test('who may make their own account by signing in: anyone on the roster with Slack alone, else who has joined', async () => {
  const of = (mode) => lab({ mode, people: { UA: { email: 'a@x.org' }, UB: { email: 'b@x.org' } }, members: { 'a@x.org': {} } }).api;
  assert.strictEqual(await of('slack').maySignUp('UB'), true);
  assert.strictEqual(await of('both').maySignUp('UB'), false);
  assert.strictEqual(await of('both').maySignUp('UA'), true);
});

test('with Slack alone nothing is made', async () => {
  const l = lab({ mode: 'slack', people: { UA: { email: 'a@x.org' } }, members: { 'a@x.org': {} } });
  await l.api.onMember('a@x.org', null, {}); await l.api.onPerson('UA', null, { email: 'a@x.org' }); await l.api.retry();
  assert.deepStrictEqual([l.users.length, l.accounts.length, Object.keys(l.docs.logins).length], [0, 0, 0]);
});

test('the secret: tested, encrypted, never sent back, and never sent to another address', async () => {
  const l = lab({});
  await assert.rejects(l.api.run({ action: 'connect', url: 'https://kc.example/realms/bold', clientId: 'c', secret: 'wrong-secret' }, 'p'), /refused BOLD.OS’s client/);
  const out = await l.connect();
  assert.ok(!JSON.stringify([out, l.docs.apiKeys]).includes('right-secret'));
  assert.strictEqual(out.last4, 'cret');
  await assert.rejects(l.api.run({ action: 'connect', url: 'https://evil.example/realms/bold', clientId: 'bold-os-sync', secret: '' }, 'p'), /Paste the client’s secret/);
});

test('the ways to sign in are ticked one by one, and one that everyone has stays', async () => {
  const l = lab({ people: { UA: { email: 'a@x.org', name: 'A' } }, members: { 'a@x.org': {} }, accounts: [Object.assign(slackAccount('fb', 'UA', 'a@x.org'), {})] });
  l.accounts[0].providerData.push({ providerId: 'github.com', uid: '42' });
  await l.connect();
  const tick = (method, on) => l.api.run({ action: 'method', method, on }, 'p');
  assert.deepStrictEqual((await l.api.run({ action: 'status' }, 'p')).methods, { native: false, slack: true, google: false, github: false }, 'Slack alone, until ticked');
  const g = await tick('github', true); assert.ok(g.methods.github); assert.deepStrictEqual([g.google, g.github], [0, 1], 'who linked theirs');
  await assert.rejects(tick('slack', false), /Keep BOLD.OS native or Slack/, 'GitHub alone would lock people out');
  await tick('native', true); assert.deepStrictEqual((await tick('slack', false)).methods, { native: true, slack: false, google: false, github: true });
  await assert.rejects(tick('native', false), /Keep BOLD.OS native or Slack/);
  await assert.rejects(tick('myspace', true));
  await assert.rejects(l.api.run({ action: 'manage', on: false }, 'p'), /untick it first/, 'native needs the accounts');
});

test('the sign-in page offers what’s ticked, Slack first until everyone needs a password', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/bold.js'), 'utf8'), i = src.indexOf('  var WAYS = {'), j = src.indexOf('  function signInWays(){', i);
  const BOLD = {}; new Function('BOLD', 'localStorage', src.slice(i, j))(BOLD, { getItem: () => null });
  const names = (d, now) => BOLD.signInWays(d, now || 1000).map((w) => w.name), own = { account: 'https://k' };
  assert.deepStrictEqual(names(undefined), ['Slack']);
  assert.deepStrictEqual(names({ mode: 'both', ownLogin: own }), ['Slack', 'BOLD.OS native'], 'as it was before the ticks');
  const all = { mode: 'both', ownLogin: own, methods: { native: true, slack: true, google: true, github: true }, setup: { until: 5000 } };
  assert.deepStrictEqual(names(all), ['Slack', 'BOLD.OS native', 'Google', 'GitHub']);
  assert.deepStrictEqual(names(all, 5000), ['BOLD.OS native', 'Slack', 'Google', 'GitHub']);
  assert.deepStrictEqual(names({ methods: { slack: true, native: true } }), ['Slack'], 'native only with its accounts');
  assert.deepStrictEqual(names({ methods: {} }), ['Slack'], 'never nothing');
  for (const d of [undefined, all, { mode: 'both', ownLogin: own }, { methods: { google: true, slack: true } }]) {
    const m = L._internal.methodsOf(d), said = names(d).length; assert.strictEqual(Object.values(m).filter(Boolean).length, said, 'the server and the page agree');
  }
});

test('who approves and how people sign in are set apart: changing one leaves the other', async () => {
  const l = lab({ mode: 'slack' });
  assert.strictEqual(await l.api.staffApprove(), false, 'their inviter, until it’s set');
  assert.strictEqual((await l.api.run({ action: 'approval', approval: 'staff' }, 'p')).mode, 'slack');
  assert.strictEqual(await l.api.staffApprove(), true);
  await l.connect();
  assert.strictEqual((await l.api.run({ action: 'manage', on: true }, 'p')).approval, 'staff');
  assert.deepStrictEqual([(await l.api.run({ action: 'approval', approval: 'inviter' }, 'p')).approval, await l.api.mode()], ['inviter', 'both']);
  await assert.rejects(l.api.run({ action: 'approval', approval: 'nobody' }, 'p'));
});

test('a password of their own: off until ticked, and only while their accounts are kept on Keycloak', async () => {
  const l = lab({ mode: 'slack' });
  await l.connect();
  const native = (on) => l.api.run({ action: 'method', method: 'native', on }, 'p');
  await assert.rejects(native(true), /Keep everyone’s accounts on Keycloak first/);
  await l.api.run({ action: 'manage', on: true }, 'p');
  assert.strictEqual((await native(true)).methods.native, true);
  assert.strictEqual(l.docs.settings.signIn.ownLogin.account, 'https://kc.example/realms/bold/account/account-security/signing-in');
  assert.strictEqual((await native(false)).methods.native, false);
  assert.strictEqual((await l.api.run({ action: 'manage', on: false }, 'p')).mode, 'slack');
});

test('setting it up: who is asked, until when, and what they have', async () => {
  const l = lab({ people: { UADA: { email: 'ada@x.org', name: 'Ada' } }, members: { 'ada@x.org': { category: 'pan' } } });
  await l.connect(); await l.api.reconcile('UADA');
  const token = { firebase: { identities: { 'oidc.slack': ['UADA'], 'oidc.keycloak': ['k0'] } } };
  assert.deepStrictEqual(await l.api.native(token), { open: false }, 'not switched on');
  await assert.rejects(l.api.run({ action: 'setup', until: Date.now() + 1e9 }, 'p'), /Tick Native first/);
  await l.api.run({ action: 'method', method: 'native', on: true }, 'p');
  await assert.rejects(l.api.run({ action: 'setup', until: Date.now() - 1e9 }, 'p'), /next three months/);
  const until = Date.now() + 1e9; assert.strictEqual((await l.api.run({ action: 'setup', until }, 'p')).until, until);
  assert.deepStrictEqual(await l.api.native(token), { open: true, realm: 'https://kc.example/realms/bold', until, required: false, password: false, passkey: false });
  l.docs.settings.signIn.setup.until = Date.now() - 1;
  assert.strictEqual((await l.api.native(token)).required, true, 'past the day');
  l.users[0].creds = ['webauthn-passwordless', 'password'];
  const has = await l.api.native(token); assert.ok(has.password && has.passkey);
  assert.deepStrictEqual(l.users[0].creds, ['password', 'webauthn-passwordless'], 'the password is what they’re asked for first');
  await l.api.reconcile('UADA');
  assert.strictEqual((await l.api.run({ action: 'status' }, 'p')).native, 1, 'counted, and kept when their account is brought in line');
  assert.deepStrictEqual(await l.api.native({ firebase: { identities: { 'oidc.slack': ['U9'] } } }), { open: false }, 'no such login');
  assert.strictEqual((await l.api.run({ action: 'method', method: 'native', on: false }, 'p')).until, 0, 'switching it off stops asking');
});

test('someone on the Slack under another email: matched by a PI or admin, unless either is someone else’s', async () => {
  const l = lab({ people: { UBOB: { email: 'bob@slack.org', name: 'Bob' }, UADA: { email: 'ada@x.org', name: 'Ada' } }, members: { 'bob@x.org': { approvedAt: 5, name: 'Bob' }, 'ada@x.org': {} }, accounts: [slackAccount('fb-ada', 'UADA', 'ada@x.org')] });
  await l.connect();
  const s = await l.api.run({ action: 'status' }, 'p');
  assert.deepStrictEqual([s.unmatched.map((x) => x.email), s.strangers.map((x) => x.slackId)], [['bob@x.org'], ['UBOB']]);
  await assert.rejects(l.api.run({ action: 'match', email: 'bob@x.org', slackId: 'UADA' }, 'p'), /already uses BOLD.OS/);
  await l.api.run({ action: 'match', email: 'bob@x.org', slackId: 'UBOB' }, 'p');
  assert.deepStrictEqual([l.docs.people.UBOB.email, l.docs.people.UBOB.slackEmail], ['bob@x.org', 'bob@slack.org']);
});

test('signing out ends the Keycloak session they signed in with, and only one of theirs', async () => {
  const l = lab({ users: [{ id: 'kc-ada', sessions: [{ id: 'ada-laptop' }, { id: 'ada-phone' }] }, { id: 'kc-bob', sessions: [{ id: 'bob-laptop' }] }] });
  await l.connect();
  const token = (attrs) => ({ firebase: { identities: { 'oidc.slack': ['UADA'], 'oidc.keycloak': ['kc-ada'] }, sign_in_attributes: attrs } });
  assert.deepStrictEqual(await l.api.signOut(token({ sid: 'ada-laptop' })), { ended: true });
  assert.deepStrictEqual(l.users[0].sessions, [{ id: 'ada-phone' }], 'the one on their phone stays');
  assert.deepStrictEqual(await l.api.signOut(token(), 'bob-laptop'), { ended: false });
  assert.strictEqual(l.users[1].sessions.length, 1, 'nobody else’s');
  assert.deepStrictEqual(await l.api.signOut(token()), { ended: false }, 'signed in with Slack');
  assert.deepStrictEqual(await l.api.signOut(token(), '../users'), { ended: false });
  assert.deepStrictEqual(await l.api.signOut(token(), 'ada-phone'), { ended: true }, 'the page’s copy, when the token has none');
});

test('the page: what’s open to change follows how it is', () => {
  global.window = {}; global.BOLD = { escapeHtml: (s) => String(s).replace(/</g, '&lt;') };
  new Function('window', 'BOLD', fs.readFileSync(path.join(__dirname, '../src/assets/js/settings-signin.js'), 'utf8'))(global.window, global.BOLD);
  const html = global.window.BoldSignIn.html, base = { mode: 'slack', methods: { native: false, slack: true, google: false, github: false }, google: 2, github: 1, native: 0, approval: 'staff', url: '', clientId: '', last4: '', wanted: 3, made: 1, noRecord: 0, errors: [], unmatched: [], strangers: [] };
  const off = html(base, {}, String);
  assert.match(off, /class="si-manage" disabled/); assert.match(off, /value="slack" checked>/); assert.match(off, /value="github">/); assert.match(off, /1 person has/); assert.ok(!/si-ask/.test(off)); assert.match(off, /value="staff" checked>/); assert.ok(!/si-make/.test(off));
  const on = html(Object.assign({}, base, { mode: 'both', url: 'https://k/realms/b', clientId: 'c', last4: 'abcd', errors: [{ name: '<b>', error: 'x' }] }), {}, String);
  assert.match(on, /1 of 3 people have a BOLD.OS native login/); assert.match(on, /Create 2 BOLD.OS native logins/); assert.ok(!/<b>/.test(on));
});

test('the page signs out of both, and out of BOLD.OS whatever Keycloak does', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/bold.js'), 'utf8');
  const i = src.indexOf('  // Pure: the Keycloak session (its id, sid)'), code = src.slice(i, src.indexOf('\n  };\n', src.indexOf('BOLD.signOut = function(){', i)) + 5);
  const page = ({ sid, attrs, answer }) => {
    const store = sid ? { boldSid: sid } : {}, called = [], out = []; let late;
    const user = { getIdTokenResult: async () => ({ claims: { firebase: { sign_in_attributes: attrs } } }) };
    const BOLD = { getAuth: () => ({ currentUser: user, signOut: () => out.push(1) }) };
    new Function('BOLD', 'firebase', 'localStorage', 'withFunctions', 'setTimeout', 'console', code)(BOLD, { app: () => ({ functions: () => ({ httpsCallable: (n) => (d) => { called.push([n, d]); return answer(); } }) }) },
      { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } }, (fn) => fn(), (fn) => { late = fn; }, { warn(){} });
    return { BOLD, store, called, out, late: () => late() };
  };
  const settle = () => new Promise((r) => setImmediate(r));
  const a = page({ sid: 's-1234567', answer: async () => ({}) }); a.BOLD.signOut(); await settle();
  assert.deepStrictEqual([a.called, a.out.length, a.store], [[['signOut', { sid: 's-1234567' }]], 1, {}]);
  const slack = page({ answer: async () => ({}) }); slack.BOLD.signOut(); await settle();
  assert.deepStrictEqual([slack.called.length, slack.out.length], [0, 1], 'with Slack: nothing to end');
  const down = page({ sid: 's-1234567', answer: async () => { throw new Error('down'); } }); down.BOLD.signOut(); await settle(); assert.strictEqual(down.out.length, 1);
  const slow = page({ sid: 's-1234567', answer: () => new Promise(() => {}) }); slow.BOLD.signOut(); await settle(); assert.strictEqual(slow.out.length, 0); slow.late(); assert.strictEqual(slow.out.length, 1);
  const token = 'x.' + Buffer.from(JSON.stringify({ sid: 'abc' })).toString('base64url') + '.y';
  assert.deepStrictEqual([a.BOLD.sidOf({ credential: { providerId: 'oidc.keycloak', idToken: token } }), a.BOLD.sidOf({ credential: { providerId: 'oidc.slack', idToken: token } }), a.BOLD.sidOf(null)], ['abc', '', '']);
});

test('your profile’s settings: change your password, add a passkey, and nothing before the server answers', () => {
  global.window = {}; global.BOLD = { escapeHtml: (s) => String(s).replace(/</g, '&lt;') }; global.document = { getElementById: () => null };
  new Function('window', 'BOLD', 'document', fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/profile-signin.js'), 'utf8'))(global.window, global.BOLD, global.document);
  const html = global.window.BoldProfileSignIn.html;
  assert.ok(!/<button/.test(html('a@x.org', null, '', '')));
  const none = html('a@x.org', { open: true }, '', ''); assert.match(none, /Choose a password/); assert.match(none, /Add a passkey/); assert.ok(!/Remove/.test(none));
  const both = html('a@x.org', { open: true, realm: 'https://k/realms/b', password: true, passkey: true }, 'success', ''); assert.match(both, /Change your password/); assert.match(both, /Add another/); assert.match(both, /Saved\./);
  assert.ok(!/<img/.test(html('<img>', null, '', '<img>')));
});
