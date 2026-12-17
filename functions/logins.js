'use strict';

// BOLD's single login: everyone's account on the lab's Keycloak (keycloak.bold-lab.ai, realm bold), which the chat, the
// wiki and the other apps use, and BOLD.OS once it's switched on (Settings › Sign-in). Keycloak says who someone is and
// which group they're in; BOLD.OS decides both. Nobody gets an account by signing in: BOLD.OS makes it once they've
// joined BOLD (or if they already used BOLD.OS), tied to their Slack ID, with their BOLD.OS (Firebase) account, which
// carries both logins. So every BOLD.OS account still has its Slack identity, which is what firestore.rules checks.
//
// settings/signIn (public: the sign-in page reads it signed out; written only here):
//   methods { native, slack, google, github }: the ways to sign in, ticked. Nobody signs up with one: people ask to join, and
//     once they're in, any of these opens the one account they have. Google and GitHub open it once linked on their profile.
//   mode: 'both' while BOLD.OS keeps everyone's Keycloak accounts (for BOLD.OS native, and the chat, the wiki and the other
//     apps), and then only who has joined gets a BOLD.OS account; 'slack' while it doesn't, and nothing here runs.
//   ownLogin { account }: with native, the page of Keycloak's for their password and passkeys. setup { until }: everyone without a
//     password is asked to choose one (native.html), and from `until` (ms) it can't be put off.
//   approval: who lets someone join: 'inviter' (whoever invited them, the default) or 'staff' (then a PI or admin too: joinStep).
// apiKeys/keycloak (no client reads it): { url, clientId, enc, last4, by, at }, the service account BOLD.OS uses there
//   (realm role manage-users only), its secret encrypted as the API keys are (api-keys.js).
// logins/{slackId} (no client reads it): { email, keycloakId, uid, group, at, off?, error?, native? }, what was done for each;
//   native { password, passkey, at }: what they've set up, as last seen.
const { seal, open, master } = require('./api-keys')._internal;

const MODES = ['slack', 'both', 'keycloak'], METHODS = ['native', 'slack', 'google', 'github'], APPROVALS = ['inviter', 'staff'];
const PROVIDER = 'oidc.keycloak', SLACK = 'oidc.slack';
// BOLD.OS's groups → Keycloak's. Only these are ever changed there: the apps' own (wiki-users…) are left alone.
const GROUP_NAMES = { exec: 'bold-exec', staff: 'bold-staff', internal: 'bold-internal', associate: 'bold-associate', pan: 'pan-bold' };
const OURS = Object.values(GROUP_NAMES);
const BATCH = 20;

const lower = (e) => String(e || '').trim().toLowerCase();

// Pure: what a decision on request q to join comes to, for who ({ email, full }): { refuse } | { vouch: true } (their
// inviter knows them: a PI or admin decides next) | { decide: true }. twoStep: off, whoever invited them decides.
function joinStep(q, who, accept, twoStep){
  const inv = (q.invitedBy && q.invitedBy.email) || '', inviter = !!inv && inv === who.email;
  if (q.status !== 'open') return { refuse: 'It has already been ' + q.status + '.', code: 'failed-precondition' };
  if (!twoStep) return inviter || (who.full && !inv) ? { decide: true } : { refuse: 'Only whoever invited them decides this.', code: 'permission-denied' };
  if (who.full && (!inv || inviter || q.vouched)) return { decide: true };
  if (inviter) return !accept ? { decide: true } : q.vouched ? { refuse: 'You’ve confirmed them: a PI or admin decides now.', code: 'failed-precondition' } : { vouch: true };
  return { refuse: who.full ? (q.invitedBy.name || inv) + ', who invited them, confirms them first.' : 'Only whoever invited them confirms this.', code: who.full ? 'failed-precondition' : 'permission-denied' };
}

// Pure: the ways to sign in, from settings/signIn (before they were ticked one by one: Slack, and native with mode). Mirrored in bold.js.
function methodsOf(d){
  d = d || {};
  const native = !!d.ownLogin && MODES.indexOf(d.mode) > 0, m = d.methods || { slack: true };
  return { native, slack: !!m.slack, google: !!m.google, github: !!m.github };
}

// Pure: who should have an account. person: their roster entry; member: their record; account: they have a BOLD.OS account.
function wantsLogin(person, member, account){
  return !!(person && person.email) && (member ? !member.agent : !!account);
}

// Pure: a name as Keycloak takes it → { firstName, lastName }. It refuses some characters in one (its person-name
// check: brackets, &, / …): "Ada (Al) Lovelace" → "Ada Al Lovelace". Only Keycloak's copy; BOLD.OS keeps theirs.
function personName(name, email){
  const parts = String(name || '').replace(/[<>&"$%!#?§;*~/\\|^=[\]{}()\p{Cc}]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const first = (parts[0] || String(email).split('@')[0].replace(/[^\p{L}\p{N}._-]/gu, '') || 'BOLD').slice(0, 250);
  return { firstName: first, lastName: parts.slice(1).join(' ').slice(0, 250) || first };
}

// Pure: a Keycloak realm's address, as pasted (its console's or its pages') → { base, realm }, or null.
function realmOf(url){
  let u; try { u = new URL(String(url || '').trim()); } catch (e){ return null; }
  const m = u.pathname.match(/^(.*?)\/realms\/([A-Za-z0-9_-]+)\/?$/) || u.pathname.match(/^(.*?)\/admin\/([A-Za-z0-9_-]+)\/console\/?$/);
  const local = u.protocol === 'http:' && u.hostname === 'localhost' && process.env.FUNCTIONS_EMULATOR === 'true';
  return m && (u.protocol === 'https:' || local) ? { base: u.origin + m[1], realm: m[2] } : null;
}
const realmUrl = (r) => r.base + '/realms/' + r.realm;

// The realm's Admin API, as the service account. What it can't do is thrown, in words.
function keycloak({ realm, clientId, secret, fetch: fetcher }){
  let token = '', until = 0;
  const said = async (r) => { const t = await r.text().catch(() => ''); try { const j = JSON.parse(t); return j.errorMessage || j.error_description || j.error || ''; } catch (e){ return ''; } };
  async function signIn(){
    if (token && Date.now() < until) return token;
    const r = await fetcher(realmUrl(realm) + '/protocol/openid-connect/token', { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }).toString() });
    if (!r.ok) throw new Error(r.status === 404 ? 'There’s no such realm.' : 'Keycloak refused BOLD.OS’s client: check its ID and secret' + (await said(r).then((x) => x && ' (' + x + ')')) + '.');
    const j = await r.json();
    token = j.access_token; until = Date.now() + Math.max(0, (j.expires_in || 60) - 20) * 1000;
    return token;
  }
  async function call(method, path, body){
    const r = await fetcher(realm.base + '/admin/realms/' + realm.realm + path, { method, signal: AbortSignal.timeout(15000),
      headers: Object.assign({ authorization: 'Bearer ' + await signIn() }, body === undefined ? {} : { 'content-type': 'application/json' }), body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error(r.status === 403 ? 'BOLD.OS’s client isn’t allowed to manage users: give it the realm role manage-users.' : 'Keycloak refused it (' + r.status + ')' + (await said(r).then((x) => x && ': ' + x)) + '.'), { status: r.status });
    const id = (r.headers.get('location') || '').split('/').pop();
    const text = await r.text();
    return text ? JSON.parse(text) : id;
  }
  const q = (o) => '?' + new URLSearchParams(o);
  const K = {
    call,
    test: () => call('GET', '/users/count'),
    get: (id) => call('GET', '/users/' + id),
    bySlack: async (slackId) => (await call('GET', '/users' + q({ idpAlias: 'slack', idpUserId: slackId })))[0] || null,
    byEmail: async (email) => (await call('GET', '/users' + q({ email, exact: 'true' })))[0] || null,
    links: (id) => call('GET', '/users/' + id + '/federated-identity'),
    create: (u) => call('POST', '/users', u),
    update: (u) => call('PUT', '/users/' + u.id, u),
    link: (id, slackId, email) => call('POST', '/users/' + id + '/federated-identity/slack', { identityProvider: 'slack', userId: slackId, userName: email }),
    credentials: (id) => call('GET', '/users/' + id + '/credentials'),
    firstCredential: (id, cid) => call('POST', '/users/' + id + '/credentials/' + cid + '/moveToFirst'),
    sessions: (id) => call('GET', '/users/' + id + '/sessions'),
    endSession: (sid) => call('DELETE', '/sessions/' + sid),
    logout: (id) => call('POST', '/users/' + id + '/logout'),
    // Puts them in one of our groups and takes them out of the others. Made if it isn't there.
    async setGroup(id, name){
      const mine = (await call('GET', '/users/' + id + '/groups')).filter((g) => OURS.indexOf(g.name) >= 0);
      if (!mine.some((g) => g.name === name)){
        const find = async () => (await call('GET', '/groups' + q({ search: name, exact: 'true' }))).filter((g) => g.name === name)[0];
        let g = await find();
        if (!g) { try { await call('POST', '/groups', { name }); } catch (err){ if (err.status !== 409) throw err; } g = await find(); }   // 409: another one just made it
        await call('PUT', '/users/' + id + '/groups/' + g.id);
      }
      for (const g of mine) if (g.name !== name) await call('DELETE', '/users/' + id + '/groups/' + g.id);
    },
  };
  return K;
}

module.exports = function({ db, auth, secret, HttpsError, logger, groupOf, slackGone, fetch: fetcher = globalThis.fetch, now = () => Date.now() }){
  const settings = db.collection('settings').doc('signIn'), conn = db.collection('apiKeys').doc('keycloak'), logins = db.collection('logins');
  const bad = (msg) => new HttpsError('invalid-argument', msg), not = (msg) => new HttpsError('failed-precondition', msg);

  async function mode(){ const m = ((await settings.get()).data() || {}).mode; return MODES.indexOf(m) >= 0 ? m : 'slack'; }
  // Does a PI or admin approve who joins, once their inviter confirms them?
  async function staffApprove(){ return ((await settings.get()).data() || {}).approval === 'staff'; }
  async function client(){
    const c = (await conn.get()).data();
    if (!c) throw not('Keycloak isn’t connected yet.');
    const m = master(secret());
    if (!m) throw not('The server’s API_KEYS_SECRET isn’t set.');
    return keycloak({ realm: realmOf(c.url), clientId: c.clientId, secret: open(m, c.enc, 'keycloak'), fetch: fetcher });
  }
  async function accountBySlack(slackId){ return (await auth().getUsers([{ providerId: SLACK, providerUid: slackId }])).users[0] || null; }
  async function accountByEmail(email){ return (await auth().getUsers([{ email }])).users[0] || null; }
  async function personByEmail(email){
    const d = (await db.collection('people').where('email', '==', email).limit(1).get()).docs[0];
    return d ? Object.assign({ slackId: d.id }, d.data()) : null;
  }

  // Their accounts, on Keycloak and BOLD.OS, with their Slack ID on both. Safe to do again: only what's missing is done.
  async function ensure(K, slackId, { email, name, group }, was){
    // Keycloak's: the one tied to their Slack ID, else theirs by email (not tied to another Slack account), else a new one.
    let u = await K.bySlack(slackId), linked = !!u;
    if (!u){
      u = await K.byEmail(email);
      if (u && (await K.links(u.id)).some((l) => l.identityProvider === 'slack' && l.userId !== slackId)) throw new Error('Another Slack account has ' + email + ' on Keycloak.');
    }
    if (!u) u = { id: await K.create(Object.assign({ username: email, email, emailVerified: true, enabled: true }, personName(name, email))), email, emailVerified: true, enabled: true };
    // Turned off by us (they'd left): on again. By hand, on Keycloak: that stands.
    const on = !u.enabled && !!(was && was.off);
    if (!u.enabled && !on) throw new Error('Their account was turned off on Keycloak.');
    if (on || lower(u.email) !== email || !u.emailVerified) await K.update(Object.assign({}, u, { email, emailVerified: true, enabled: true }));
    if (!linked) await K.link(u.id, slackId, email);
    await K.setGroup(u.id, GROUP_NAMES[group]);
    // BOLD.OS's.
    let a = await accountBySlack(slackId);
    if (!a){
      a = await accountByEmail(email);
      if (a && a.providerData.some((p) => p.providerId === SLACK)) throw new Error('Another Slack account has ' + email + ' on BOLD.OS.');
      if (!a) a = await auth().createUser({ email, emailVerified: true, displayName: name || email });
      a = await auth().updateUser(a.uid, { providerToLink: { providerId: SLACK, uid: slackId, email, displayName: name || email } });
    }
    if (a.disabled && was && was.off) await auth().updateUser(a.uid, { disabled: false });
    const had = a.providerData.filter((p) => p.providerId === PROVIDER)[0];
    if (had && had.uid !== u.id) await auth().updateUser(a.uid, { providersToUnlink: [PROVIDER] });   // the realm was made again
    if (!had || had.uid !== u.id) await auth().updateUser(a.uid, { providerToLink: { providerId: PROVIDER, uid: u.id, email } });
    return Object.assign({ email, keycloakId: u.id, uid: a.uid, group, at: now() }, was && was.native ? { native: was.native } : {});
  }
  // They've left: no new sign-ins, and the sessions they have end. left: gone from Slack, so BOLD.OS's account too.
  async function leave(K, slackId, was, left){
    if (was.keycloakId){
      let u = null;
      try { u = await K.get(was.keycloakId); } catch (err){ if (err.status !== 404) throw err; }
      if (u){ if (u.enabled) await K.update(Object.assign({}, u, { enabled: false })); await K.logout(u.id); }
    }
    if (left && was.uid){
      try { await auth().updateUser(was.uid, { disabled: true }); await auth().revokeRefreshTokens(was.uid); }
      catch (err){ if (err.code !== 'auth/user-not-found') throw err; }
    }
    return Object.assign({ email: was.email || '', group: was.group || '', keycloakId: was.keycloakId || '', at: now(), off: true }, was.uid ? { uid: was.uid } : {});
  }

  // Brings one person's accounts in line with the roster and their record. memberGone: their record was just deleted, so
  // a BOLD.OS account alone doesn't keep them in. → 'made' | 'off' | 'none' | 'error'. What fails is kept, and tried again (retry).
  async function reconcile(slackId, { K, memberGone } = {}){
    const ref = logins.doc(slackId), was = (await ref.get()).data() || null;
    try {
      const p = (await db.collection('people').doc(slackId).get()).data();
      if (!p){
        if (!was || was.off || !(await slackGone(slackId))) return 'none';
        await ref.set(await leave(K || await client(), slackId, was, true));
        return 'off';
      }
      const email = lower(p.email), m = (await db.collection('members').doc(email).get()).data() || null;
      if (!wantsLogin(p, m, !m && !memberGone && await accountBySlack(slackId))){
        if (!was || was.off) return 'none';
        await ref.set(await leave(K || await client(), slackId, was, false));
        return 'off';
      }
      await ref.set(await ensure(K || await client(), slackId, { email, name: p.name || (m && m.name) || '', group: groupOf(m) }, was));
      return 'made';
    } catch (err){
      const error = String((err && err.message) || err).slice(0, 300);
      logger.error('logins: bringing an account in line failed', { slackId, error });
      await ref.set({ error, errorAt: now() }, { merge: true });
      return 'error';
    }
  }
  async function reconcileEmail(email, opts){
    const p = await personByEmail(lower(email));
    let id = p && p.slackId;
    if (!id){ const d = (await logins.where('email', '==', lower(email)).limit(1).get()).docs[0]; id = d && d.id; }
    return id ? reconcile(id, opts) : 'none';   // not on the BOLD Slack yet: when they are (onPerson)
  }

  // A record made, deleted or moved to another group; someone new on the roster, off it, or with a new email.
  async function onMember(email, before, after){
    if (after && before && groupOf(before) === groupOf(after) && !!before.agent === !!after.agent) return;
    if (await mode() === 'slack') return;
    await reconcileEmail(email, { memberGone: !after });
  }
  async function onPerson(slackId, before, after){
    if (before && after && lower(before.email) === lower(after.email)) return;
    if (await mode() === 'slack') return;
    await reconcile(slackId);
  }
  async function retry(){
    if (await mode() === 'slack') return;
    for (const d of (await logins.where('errorAt', '>', 0).limit(50).get()).docs) await reconcile(d.id);
  }
  // Signing out of BOLD.OS ends the Keycloak session they signed in to it with (on this browser; those elsewhere stay), so
  // the next person at a shared computer can't come back in with the BOLD.OS native login. token: their verified sign-in, which
  // carries that session's id (sid); sid: the page's copy, in case it doesn't. Only a session of theirs is ended.
  async function signOut(token, sid){
    const f = (token && token.firebase) || {}, sub = ((f.identities || {})[PROVIDER] || [])[0], want = String((f.sign_in_attributes || {}).sid || sid || '');
    if (!sub || !/^[\w-]{8,100}$/.test(want)) return { ended: false };
    const K = await client();
    if (!(await K.sessions(sub)).some((x) => x.id === want)) return { ended: false };
    await K.endSession(want);
    return { ended: true };
  }
  // Setting up BOLD.OS native (native.html): what this person has, and whether they're asked to. token: their sign-in.
  async function native(token){
    const s = (await settings.get()).data() || {}, ids = ((token && token.firebase) || {}).identities || {}, sub = (ids[PROVIDER] || [])[0], slackId = (ids[SLACK] || [])[0];
    const k = (await conn.get()).data();
    if (!sub || !k || !s.ownLogin || MODES.indexOf(s.mode) < 1) return { open: false };
    const K = await client(), creds = await K.credentials(sub), types = creds.map((c) => c.type);
    // Keycloak asks first for whatever is first on their list, the one they added first: always the
    // password, with a passkey under the other ways.
    const pw = types.indexOf('password');
    if (pw > 0) await K.firstCredential(sub, creds[pw].id).catch((err) => logger.warn('logins: putting a password first failed', { error: String((err && err.message) || err) }));
    const has = { password: types.indexOf('password') >= 0, passkey: types.indexOf('webauthn-passwordless') >= 0 };
    if (slackId) await logins.doc(slackId).set({ native: Object.assign({ at: now() }, has) }, { merge: true });
    const until = (s.setup && s.setup.until) || 0;
    return Object.assign({ open: true, realm: k.url, until, required: !!until && now() >= until }, has);
  }
  // May this Slack account make its own BOLD.OS account, by signing in? Once accounts follow joining: only if they've joined.
  async function maySignUp(slackId){
    if (await mode() === 'slack') return true;
    const p = (await db.collection('people').doc(slackId).get()).data(), m = p && (await db.collection('members').doc(lower(p.email)).get()).data();
    return !!m && !m.agent;
  }

  // ---------- Settings › Sign-in (PIs and admins: checked in index.js) ----------
  async function everyone(){
    const [people, members, done] = await Promise.all(['people', 'members', 'logins'].map((c) => db.collection(c).get()));
    const bySlack = {};
    let page;
    do { page = await auth().listUsers(1000, page && page.pageToken); page.users.forEach((u) => u.providerData.forEach((p) => { if (p.providerId === SLACK) bySlack[p.uid] = u; })); } while (page.pageToken);
    const rec = {}, got = {};
    members.docs.forEach((d) => { rec[d.id.toLowerCase()] = d.data(); });
    done.docs.forEach((d) => { got[d.id] = d.data(); });
    const on = people.docs.map((d) => ({ slackId: d.id, name: d.data().name || '', email: lower(d.data().email), since: d.createTime ? d.createTime.toMillis() : 0 }));
    const wanted = on.filter((p) => wantsLogin(p, rec[p.email], bySlack[p.slackId]));
    return { on, rec, got, bySlack, wanted };
  }
  const linked = (all, provider) => Object.values(all.bySlack).filter((u) => u.providerData.some((p) => p.providerId === provider)).length;
  const isMade = (x) => !!x && !!x.keycloakId && !x.off && !x.error;
  async function status(){
    const [m, staff, own, c, all] = await Promise.all([mode(), staffApprove(), settings.get().then((s) => s.data() || {}), conn.get(), everyone()]);
    const k = c.data(), emails = new Set(all.on.map((p) => p.email));
    const names = {}; all.on.forEach((p) => { names[p.slackId] = p.name; });
    return {
      mode: m === 'slack' ? 'slack' : 'both', methods: methodsOf(own), google: linked(all, 'google.com'), github: linked(all, 'github.com'), until: (own.setup && own.setup.until) || 0, native: all.wanted.filter((p) => ((all.got[p.slackId] || {}).native || {}).password).length, approval: staff ? 'staff' : 'inviter', ready: !!master(secret()), url: k ? k.url : '', clientId: k ? k.clientId : '', last4: k ? k.last4 : '', by: k ? k.by : '', at: k ? k.at : 0,
      wanted: all.wanted.length, made: all.wanted.filter((p) => isMade(all.got[p.slackId])).length, noRecord: all.wanted.filter((p) => !all.rec[p.email]).length,
      errors: Object.keys(all.got).filter((id) => all.got[id].error).map((id) => ({ slackId: id, name: names[id] || all.got[id].email || id, error: all.got[id].error })),
      // Joined BOLD, but nobody on the Slack has their email: not there yet, or there with another one.
      unmatched: Object.keys(all.rec).filter((e) => all.rec[e].approvedAt && !all.rec[e].agent && !emails.has(e)).map((e) => ({ email: e, name: all.rec[e].name || e, at: all.rec[e].approvedAt })).sort((a, b) => b.at - a.at),
      strangers: all.on.filter((p) => !all.rec[p.email] && !all.bySlack[p.slackId]).sort((a, b) => b.since - a.since).map((p) => ({ slackId: p.slackId, name: p.name, email: p.email })),
    };
  }

  async function run(d, by){
    d = d || {};
    if (d.action === 'connect'){
      const r = realmOf(d.url), clientId = String(d.clientId || '').trim(), typed = typeof d.secret === 'string' ? d.secret.trim() : '';
      if (!r) throw bad('That’s not a realm’s address: https://…/realms/<name>.');
      if (!/^[\w.-]{1,100}$/.test(clientId)) throw bad('That doesn’t look like a client ID.');
      const m = master(secret()), k = (await conn.get()).data();
      if (!m) throw not('It can’t be saved yet: the server’s API_KEYS_SECRET isn’t set.');
      // A saved secret is only ever sent where it was saved for.
      const same = k && k.url === realmUrl(r) && k.clientId === clientId;
      if (!typed && !same) throw bad('Paste the client’s secret.');
      if (typed && !/^[\x21-\x7e]{8,400}$/.test(typed)) throw bad('That doesn’t look like a client’s secret.');
      const s = typed || open(m, k.enc, 'keycloak');
      try { await keycloak({ realm: r, clientId, secret: s, fetch: fetcher }).test(); }
      catch (err){ throw bad(/Keycloak|realm/.test(String(err && err.message)) ? err.message : 'Couldn’t reach it.'); }
      await conn.set({ url: realmUrl(r), clientId, enc: seal(m, s, 'keycloak'), last4: s.slice(-4), by, at: now() });
    } else if (d.action === 'manage'){
      if (d.on) await (await client()).test().catch((err) => { throw not('Keycloak doesn’t answer BOLD.OS: ' + err.message); });
      else if (methodsOf((await settings.get()).data()).native) throw not('People sign in with BOLD.OS native: untick it first.');
      await settings.set({ mode: d.on ? 'both' : 'slack', updatedBy: by, updatedAt: now() }, { merge: true });
    } else if (d.action === 'method'){
      if (METHODS.indexOf(d.method) < 0) throw bad('Native, Slack, Google or GitHub?');
      const was = (await settings.get()).data() || {}, next = Object.assign(methodsOf(was), { [d.method]: !!d.on }), k = (await conn.get()).data(), set = {};
      // Google and GitHub only open accounts that linked them: one of these two has to stay.
      if (!next.native && !next.slack) throw not('Keep BOLD.OS native or Slack: not everyone has linked Google or GitHub.');
      if (d.method === 'native'){
        if (d.on && (!k || await mode() === 'slack')) throw not('Keep everyone’s accounts on Keycloak first (under Keycloak).');
        set.ownLogin = d.on ? { account: k.url + '/account/account-security/signing-in' } : null;
        if (!d.on) set.setup = null;
      }
      await settings.set(Object.assign(set, { methods: next, updatedBy: by, updatedAt: now() }), { merge: true });
    } else if (d.action === 'setup'){
      // Everyone's asked to set it up, and can put it off until d.until; 0: nobody's asked.
      const until = Number(d.until) || 0;
      if (until && !((await settings.get()).data() || {}).ownLogin) throw not('Tick Native first.');
      if (until && (until < now() || until > now() + 90 * 86400000)) throw bad('Choose a day in the next three months.');
      await settings.set({ setup: until ? { until } : null, updatedBy: by, updatedAt: now() }, { merge: true });
    } else if (d.action === 'approval'){
      if (APPROVALS.indexOf(d.approval) < 0) throw bad('Their inviter, or a PI or admin too?');
      await settings.set({ approval: d.approval, updatedBy: by, updatedAt: now() }, { merge: true });
    } else if (d.action === 'make'){
      // A batch at a time: the page asks again until none is left (failed: those that just didn't work, not tried again now).
      if (await mode() === 'slack') throw not('Keep everyone’s accounts on Keycloak first.');
      const all = await everyone(), skip = Array.isArray(d.failed) ? d.failed.map(String) : [];
      const todo = all.wanted.filter((p) => !isMade(all.got[p.slackId]) && skip.indexOf(p.slackId) < 0), now20 = todo.slice(0, BATCH), K = await client(), failed = [];
      for (let i = 0; i < now20.length; i += 4) await Promise.all(now20.slice(i, i + 4).map(async (p) => { if (await reconcile(p.slackId, { K }) === 'error') failed.push(p.slackId); }));
      logger.info('logins: made a batch', { by, tried: now20.length, failed: failed.length });
      return { left: todo.length - now20.length, tried: now20.length, failed };
    } else if (d.action === 'match'){
      // Someone who joined the Slack with another email than the one they asked to join BOLD with.
      if (await mode() === 'slack') throw not('Keep everyone’s accounts on Keycloak first.');
      const email = lower(d.email), slackId = String(d.slackId || '');
      if (!/^U[A-Z0-9]{2,20}$/.test(slackId)) throw bad('Choose who they are on Slack.');
      const [m, p, old] = [(await db.collection('members').doc(email).get()).data(), (await db.collection('people').doc(slackId).get()).data(), await accountBySlack(slackId)];
      if (!m || !m.approvedAt) throw bad('They haven’t joined BOLD.');
      if (!p) throw bad('They’re not on the BOLD Slack.');
      if (await personByEmail(email)) throw not('Someone on the Slack already has ' + email + '.');
      if (old || (await db.collection('members').doc(lower(p.email)).get()).exists) throw not((p.name || 'They') + ' already uses BOLD.OS, as ' + lower(old ? old.email : p.email) + '.');
      // As for anyone whose account's email isn't their Slack one (withAccountEmail, index.js). Their accounts follow (onPerson).
      await db.collection('people').doc(slackId).set({ email, slackEmail: lower(p.email) }, { merge: true });
    } else if (d.action !== 'status') throw bad('Unknown action.');
    if (d.action !== 'status') logger.info('logins: ' + d.action, { by, method: d.method, approval: d.approval, on: d.on });
    return status();
  }
  return { mode, staffApprove, run, reconcile, onMember, onPerson, retry, maySignUp, signOut, native };
};
module.exports.joinStep = joinStep;
module.exports._internal = { joinStep, methodsOf, personName, wantsLogin, realmOf, keycloak, GROUP_NAMES, MODES };
