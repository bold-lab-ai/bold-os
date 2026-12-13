// What somebody's agent does with their token says it's AI: the records, the Slack messages and the notifications, against
// the demo emulators with the test copy's data (npm start).
// GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node tests/agent-via.emulator.cjs
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw Error('Use the local demo-bold-os emulators.');
process.env.FUNCTIONS_EMULATOR = 'true';
for (const s of ['SLACK_BOT_TOKEN', 'SLACK_SIGNING_SECRET', 'ANTHROPIC_API_KEY']) process.env[s] = process.env[s] || 'outbox';
for (const s of ['GOOGLE_OAUTH', 'GITHUB_APP']) process.env[s] = process.env[s] || '{}';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'demo-bold-os' });

const EMU = 'http://127.0.0.1:8080/v1/projects/demo-bold-os/', LIVE = 'https://firestore.googleapis.com/v1/projects/bold-d7ff2/';
let as = '';
const b = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email) => { const now = Math.floor(Date.now() / 1000); return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ aud: 'demo-bold-os', iss: 'https://securetoken.google.com/demo-bold-os', sub: email, user_id: email, email, iat: now, exp: now + 3600, firebase: { identities: { 'oidc.slack': [email] }, sign_in_provider: 'oidc.slack' } }) + '.'; };
const real = globalThis.fetch;
// Writes as the person go to the emulator, under the same rules; anything else outside is refused.
const fetchLocal = async (url, init) => {
  url = String(url);
  if (url.startsWith(LIVE)) return real(EMU + url.slice(LIVE.length), init);
  if (/signInWithCustomToken/.test(url)) return new Response(JSON.stringify({ idToken: jwt(as) }), { status: 200 });
  if (/^http:\/\/127\.0\.0\.1:/.test(url)) return real(url, init);
  throw new Error('Not local: ' + url);
};
globalThis.fetch = fetchLocal;   // before the functions load: slack-outbox.js wraps it
const fns = require('../functions/index.js');
const admin = require('../functions/node_modules/firebase-admin'), db = admin.firestore();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f){ for (let i = 0; i < 60; i++) { const x = await f(); if (x) return x; await wait(500); } throw new Error('Never came: ' + what); }

(async () => {
  const people = (await db.collection('people').get()).docs.map((d) => d.data()).filter((p) => p.email);
  const pis = (await db.doc('roles/pis').get()).data().emails.map((e) => e.toLowerCase());
  const ann = people.find((p) => pis.includes(p.email.toLowerCase())), mail = as = ann.email.toLowerCase();
  await admin.auth().getUserByEmail(mail).catch(() => admin.auth().createUser({ email: mail, uid: 'via-' + Date.now() }));
  const tokenOf = async (p) => {
    const raw = 'bold_' + crypto.randomBytes(24).toString('hex');
    await db.collection('apiTokens').doc(crypto.createHash('sha256').update(raw).digest('hex')).set({ email: p.email.toLowerCase(), name: p.name, label: 'test', prefix: raw.slice(0, 9), write: true, createdAt: Date.now() });
    return raw;
  };
  let raw = await tokenOf(ann);
  const call = (name, args) => new Promise((resolve, reject) => {
    const headers = { authorization: 'Bearer ' + raw, 'content-type': 'application/json' }, body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
    const res = { set(){ return res; }, setHeader(){}, getHeader(){}, on(){}, status(){ return res; }, end(){}, send: resolve, json: (o) => { const r = o.result; if (!r || r.isError) reject(new Error(name + ': ' + JSON.stringify(o).slice(0, 400))); else resolve(JSON.parse(r.content[0].text)); } };
    Promise.resolve(fns.boldApi({ method: 'POST', path: '/mcp', url: '/mcp', headers, body, query: {}, get: (h) => headers[h.toLowerCase()], header: (h) => headers[h.toLowerCase()] }, res)).catch(reject);
  });
  const AI = 'by ' + ann.name + '’s agent (AI)', since = Date.now(), done = [];
  const mark = (d, k) => { assert.ok(d && d[k || 'byAgent'], 'unmarked: ' + JSON.stringify(d).slice(0, 300)); assert.equal(d[k || 'byAgent'].name, ann.name + '’s agent'); };
  const ok = (what) => { done.push(what); console.log('ok', what); };

  // A comment on a guide, its edit, and its place in the digest.
  const g = (await db.collection('guides').get()).docs.find((d) => (d.data().parts || []).some((p) => String(p.body || '').length > 40)), part = g.data().parts.find((p) => String(p.body || '').length > 40);
  const c = await call('comments', { action: 'add', page: g.id, part_id: part.id, quote: part.body.slice(0, 20), text: 'From an agent' });
  mark((await g.ref.collection('comments').doc(c.id).get()).data()); ok('a comment is marked, under the rules');
  await call('comments', { action: 'edit', page: g.id, comment_id: c.id, text: 'From an agent, edited' });
  mark((await g.ref.collection('comments').doc(c.id).get()).data(), 'agentEdit'); ok('its edit too');
  const q = await until('the comment in its queue', async () => { const x = (await db.doc('commentQueue/guides__' + g.id).get()).data(); return x && x.items.find((i) => i.id === c.id); });
  assert.equal(q.by.name, ann.name + ' (AI)'); ok('and its line in the Slack digest');

  // A card, moved, commented on: its project's channel and whoever it's assigned to hear it's AI.
  const bo = people.find((p) => p.email.toLowerCase() === 'internal@example.com'), pid = 'via-test';
  await db.doc('projects/' + pid).set({ title: 'Via test', status: 'register', submittedBy: { email: mail, name: ann.name }, authorEmails: [], createdAt: Date.now(), slackChannel: '#proj-via' });
  await db.doc('projectWorkspaces/' + pid).set({ title: 'Via test', cardId: pid, members: [mail, bo.email.toLowerCase()], work: { on: true }, slackChannel: '#proj-via' });
  const ws = await db.doc('projectWorkspaces/' + pid).get();
  const card = await call('work', { action: 'add', project_id: ws.data().cardId || ws.id, title: 'Made by an agent' });
  const cref = ws.ref.collection('work').doc(card.card_id);
  mark((await cref.get()).data()); ok('a card is marked');
  await call('work', { action: 'move', project_id: ws.data().cardId || ws.id, card_id: card.card_id, column: 'doing' });
  const moved = (await cref.get()).data(); mark(moved); mark(moved, 'agentEdit'); ok('moved, it keeps who made it and who moved it');
  if (bo) {
    await call('work', { action: 'update', project_id: ws.data().cardId || ws.id, card_id: card.card_id, assign_to: bo.name });
    const n = await until('the assignee’s notification', async () => (await db.collection('notifications').where('to', '==', bo.email.toLowerCase()).get()).docs.map((d) => d.data()).find((x) => x.at >= since && x.about === 'card:' + ws.id + '/' + card.card_id));
    assert.ok(n.text.endsWith(AI), n.text); ok('the assignee’s notification: ' + n.text);
    // The same by the person, after: nothing about AI.
    await db.collection('notifications').get().then((s) => Promise.all(s.docs.filter((d) => d.data().about === 'card:' + ws.id + '/' + card.card_id).map((d) => d.ref.delete())));
    const who = { assignees: [{ email: bo.email, name: bo.name }], assigneeEmails: [bo.email.toLowerCase()] };
    await cref.update({ assignees: [], assigneeEmails: [], updatedAt: Date.now(), updatedBy: mail }); await wait(2500);
    await cref.update(Object.assign(who, { updatedAt: Date.now(), updatedBy: mail }));
    const n2 = await until('the next one', async () => (await db.collection('notifications').where('to', '==', bo.email.toLowerCase()).get()).docs.map((d) => d.data()).find((x) => x.about === 'card:' + ws.id + '/' + card.card_id && /put you on/.test(x.text)));
    assert.doesNotMatch(n2.text, /AI/); ok('assigned by the person after, it isn’t: ' + n2.text);
  }
  const conv = await call('work', { action: 'comment', project_id: ws.data().cardId || ws.id, card_id: card.card_id, text: 'An agent’s comment' });
  const msgs = (await db.collection('conversations').doc('cm-card-' + ws.id + '-' + card.card_id).collection('messages').get()).docs.map((d) => d.data());
  mark(msgs.find((m) => m.body === 'An agent’s comment')); ok('a comment on a card');

  // A proposed change.
  const p = await call('proposals', { action: 'propose', page: g.id, part_id: part.id, kind: 'edit', title: part.title, body: part.body + '\n\nAdded.', note: 'An agent’s change' });
  const branch = (await db.collection('branches').get()).docs.map((d) => d.data()).find((x) => x.at >= since);
  mark(branch); assert.equal(branch.by.ai, true); ok('a proposed change, and its commit');

  // Accepted by someone else's agent: the page's history says so, and who decided.
  raw = await tokenOf(bo);
  const bid = (await db.collection('branches').get()).docs.find((d) => d.data().at >= since).id;
  await call('proposals', { action: 'accept', page: g.id, proposal_id: bid });
  const v = await until('the version', async () => (await g.ref.collection('versions').get()).docs.map((d) => d.data()).find((x) => x.at >= since));
  assert.equal(v.byAgent.name, bo.name + '’s agent'); assert.equal((await db.doc('branches/' + bid).get()).data().decidedByName, bo.name + ' (AI)'); ok('accepting it, in the history');

  // Everything posted on Slack meanwhile about these says so.
  await wait(4000);
  const out = (await db.collection('slackOutbox').get()).docs.map((d) => d.data()).filter((x) => /Made by an agent|An agent’s change/.test(JSON.stringify(x)));
  console.log('Slack messages:', out.length); out.forEach((x) => console.log('  ', String((x.body && x.body.text) || x.text || JSON.stringify(x)).slice(0, 260)));
  out.forEach((x) => { const t = JSON.stringify(x); assert.ok(/\(AI\)/.test(t), 'unmarked on Slack: ' + t.slice(0, 400)); });
  ok('every Slack message about them');
  console.log(done.length + ' checks passed'); process.exit(0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
