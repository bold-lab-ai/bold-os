'use strict';
const assert = require('node:assert/strict');
const host = process.env.FIRESTORE_EMULATOR_HOST, project = process.env.GCLOUD_PROJECT;
if (!/^127\.0\.0\.1:\d+$/.test(host || '') || project !== 'demo-bold-os') throw Error('Use a local demo-bold-os Firestore emulator.');
process.env.FUNCTIONS_EMULATOR = 'true';
const { projectWorkspace } = require('../functions/index');
const db = require('../functions/node_modules/firebase-admin').firestore();
const pid = 'agent-board-' + Date.now(), ws = db.doc('projectWorkspaces/' + pid);
const owner = 'owner@example.invalid', reader = 'reader@example.invalid';
const token = (email, boldAgent) => ({ email, boldAgent, firebase: { sign_in_provider: 'oidc.slack', identities: { 'oidc.slack': [email] } } });
const initial = { board: 'read_only', logging: 'collaborative' };
const set = (email, agent, policy, previous) => projectWorkspace.run({
  auth: { uid: email, token: token(email, agent) },
  data: { id: pid, action: 'agentParticipation', previous: previous || initial, configured: !!previous, policy },
});
async function client(method, agent, path){
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const jwt = b({alg:'none',typ:'JWT'}) + '.' + b({ ...token(owner, agent), sub: owner, aud: project,
    iss: 'https://securetoken.google.com/' + project, iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 }) + '.';
  const res = await fetch('http://' + host + '/v1/projects/' + project + '/databases/(default)/documents/' + path,
    { method, headers: { Authorization: 'Bearer ' + jwt } });
  return res.status;
}
(async () => {
  const card = ws.collection('work').doc('sample');
  const thread = db.doc('conversations/cm-card-' + pid + '-sample');
  await Promise.all([
    db.doc('projects/' + pid).set({ title: 'Synthetic project', submittedBy: { email: owner }, authorEmails: [] }),
    ws.set({ cardId: pid, members: [owner, reader], joined: [reader], work: { on: true } }),
    card.set({ title: 'Test', by: { email: owner } }),
    thread.set({ private: false, project: pid, from: { kind: 'card', on: 'card/' + pid + '/sample' } }),
    db.doc('settings/access').set({ pages: { projects: { view: 'internal', edit: 'internal' }, conversations: { view: 'internal' } } }),
    db.doc('roles/pis').set({ emails: [] }), db.doc('roles/admins').set({ emails: [] }),
    db.doc('members/' + owner).set({ category: 'internal' }), db.doc('members/' + reader).set({ category: 'internal' }),
  ]);
  await assert.rejects(set(reader, false, initial), { code: 'permission-denied' });
  await assert.rejects(set(owner, true, initial), { code: 'permission-denied' });
  await assert.rejects(set(owner, false, { board: 'other' }), { code: 'invalid-argument' });
  await set(owner, false, initial);
  await assert.rejects(set(owner, false, initial), { code: 'aborted' });
  assert.equal(await client('GET', true, card.path), 200);
  assert.equal(await client('DELETE', true, card.path), 403);
  const closed = { ...initial, board: 'human_only' };
  await set(owner, false, closed, initial);
  for (const path of [ws.path, card.path, thread.path]){
    assert.equal(await client('GET', true, path), 403);
    assert.equal(await client('GET', false, path), 200);
  }
  await set(owner, false, { ...initial, board: 'collaborative' }, closed);
  assert.equal(await client('DELETE', true, card.path), 200);
  assert.equal((await ws.get()).data().agentPolicyBy, owner);
  console.log('Manager, stale update, delegated token and human Firestore checks passed.');
})().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
