// projectWorkspaces/{pid}/related, /baselines, /benchmarks and /experiments in firestore.rules (the Research tab, pages/project-research.js):
// its people, PIs and admins add them, each as themselves, with only their own fields; whoever added one, its people,
// PIs and admins remove it; nobody else writes; whoever sees the project reads them.
//   firebase emulators:exec --only firestore --project demo-test 'node tests/research-rules.cjs'
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-test';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email, slackId) => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: slackId, user_id: slackId, email, firebase: { identities: { 'oidc.slack': [slackId] }, sign_in_provider: 'oidc.slack' } }) + '.';
};
const val = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const base = `http://${host}/v1/projects/${projectId}/databases/(default)/documents/projectWorkspaces/P1/`;
const create = (token, kind, id, data) => fetch(base + kind + '?documentId=' + id, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, val(v)])) }) }).then(r => r.status);
const remove = (token, kind, id) => fetch(base + kind + '/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } }).then(r => r.status);
const read = (token, kind) => fetch(base + kind, { headers: { Authorization: 'Bearer ' + token } }).then(r => r.status);
(async () => {
  const PI = 'pi@example.org', MEMBER = 'member@example.org', OTHER = 'other@example.org';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [] });
  await db.doc('settings/access').set({ pages: { projects: { view: 'everyone', edit: 'everyone' } } });
  await db.doc('projectWorkspaces/P1').set({ members: [MEMBER], title: 'P1' });
  const REL = 'ak-' + 'a'.repeat(24) + '-' + 'b'.repeat(40);
  await db.doc('benchmarks/' + REL).set({ title: 'CAMB', problem_id: 'ak-' + 'a'.repeat(24) });
  const pi = jwt(PI, 'UPI'), member = jwt(MEMBER, 'UM'), other = jwt(OTHER, 'UO');
  const by = (e) => ({ email: e, name: 'N' });
  const paper = (e, extra) => Object.assign({ title: 'A paper', url: 'https://arxiv.org/abs/1', authors: 'A, B', year: '2025', note: 'Why', by: by(e), at: 1 }, extra || {});
  const exp = (e, extra) => Object.assign({ title: 'Run 1', kind: 'scaling', question: 'Does it?', setup: 'Data', by: by(e), at: 1 }, extra || {});
  const cases = [
    ['its member adds a baseline', () => create(member, 'baselines', 'b1', paper(MEMBER)), 200],
    ['a PI not on it adds one', () => create(pi, 'baselines', 'b2', paper(PI)), 200],
    ['someone not on it', () => create(other, 'baselines', 'b3', paper(OTHER)), 403],
    ['in someone else’s name', () => create(member, 'baselines', 'b4', paper(PI)), 403],
    ['with only its link, as the page adds one', () => create(member, 'baselines', 'b5', { url: 'https://arxiv.org/abs/2', by: by(MEMBER), at: 1 }), 200],
    ['with no link', () => create(member, 'baselines', 'b6', { title: 'T', by: by(MEMBER), at: 1 }), 403],
    ['with a link that isn’t https', () => create(member, 'baselines', 'b7', paper(MEMBER, { url: 'javascript:alert(1)' })), 403],
    ['with a year that isn’t one', () => create(member, 'baselines', 'b8', paper(MEMBER, { year: '25' })), 403],
    ['with a field it doesn’t have', () => create(member, 'baselines', 'b9', paper(MEMBER, { score: 1 })), 403],
    ['its member picks a registered verifier', () => create(member, 'benchmarks', 'k1', { benchmark: REL, problem: 'ak-' + 'a'.repeat(24), title: 'CAMB', version: 2, problemTitle: 'P', by: by(MEMBER), at: 1 }), 200],
    ['a verifier that isn’t registered', () => create(member, 'benchmarks', 'k2', { benchmark: 'ak-' + 'c'.repeat(24) + '-' + 'd'.repeat(40), problem: 'ak-' + 'c'.repeat(24), title: 'X', version: 1, by: by(MEMBER), at: 1 }), 403],
    ['someone not on it picks one', () => create(other, 'benchmarks', 'k3', { benchmark: REL, problem: 'ak-' + 'a'.repeat(24), title: 'CAMB', version: 2, by: by(OTHER), at: 1 }), 403],
    ['its member adds related work', () => create(member, 'related', 'r1', { url: 'https://arxiv.org/abs/3', by: by(MEMBER), at: 1 }), 200],
    ['someone not on it, related work', () => create(other, 'related', 'r2', { url: 'https://arxiv.org/abs/4', by: by(OTHER), at: 1 }), 403],
    ['related work that isn’t a link', () => create(member, 'related', 'r3', { url: 'ftp://x', by: by(MEMBER), at: 1 }), 403],
    ['its member adds an experiment', () => create(member, 'experiments', 'e1', exp(MEMBER)), 200],
    ['someone not on it, an experiment', () => create(other, 'experiments', 'e2', exp(OTHER)), 403],
    ['an experiment of a kind there isn’t', () => create(member, 'experiments', 'e5', exp(MEMBER, { kind: 'vibes' })), 403],
    ['an experiment with no name', () => create(member, 'experiments', 'e3', exp(MEMBER, { title: '' })), 403],
    ['an experiment’s setup too long', () => create(member, 'experiments', 'e4', exp(MEMBER, { setup: 'x'.repeat(4001) })), 403],
    ['anyone who sees projects reads them', () => read(other, 'baselines'), 200],
    ['someone not on it removes one', () => remove(other, 'baselines', 'b1'), 403],
    ['its member removes a PI’s', () => remove(member, 'baselines', 'b2'), 200],
    ['someone not on it removes related work', () => remove(other, 'related', 'r1'), 403],
    ['a PI removes related work', () => remove(pi, 'related', 'r1'), 200],
    ['a PI removes a picked verifier', () => remove(pi, 'benchmarks', 'k1'), 200],
    ['a PI removes an experiment', () => remove(pi, 'experiments', 'e1'), 200],
  ];
  let failed = 0;
  for (const [name, run, want] of cases) {
    const got = await run();
    if (got !== want) { failed++; console.error('FAIL', name, 'wanted', want, 'got', got); } else console.log('ok', name);
  }
  assert.equal(failed, 0);
  console.log('research rules: all', cases.length, 'cases as expected');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
