'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { logbookResolver } = require('../functions/logbook-resolver');

const email = 'pilot@example.invalid', subject = 'pilot-subject', projectId = 'direct_1';
const identity = { uid: 'firebase-user', subject, name: 'Pilot' };
const body = { subject, projectId };

function fixture(){
  const user = { uid: identity.uid, email, disabled: false, providerData: [
    { providerId: 'oidc.keycloak', uid: subject }, { providerId: 'oidc.slack', uid: 'U001' },
  ] };
  const card = { title: 'Pilot project', submittedBy: { email } };
  const ws = { agentParticipation: { board: 'read_only', logging: 'collaborative' }, cardId: projectId, title: card.title, members: [email], group: 'ongoing',
    venues: [{ cardId: projectId, boardId: null }] };
  const docs = {
    people: ['U001', { slackId: 'U001', email, name: identity.name }],
    members: [email, { email }], projects: [projectId, card], projectWorkspaces: [projectId, ws],
  };
  const attached = { cards: [], projects: [] };
  const calls = [];
  const ref = (collection) => ({
    doc: (id) => ({ collection, id }),
    where: (field, op, value) => ({ limit: (n) => ({ collection, field, op, value, n }) }),
  });
  const tx = {
    async get({ collection, id, field, op, value, n }){
      calls.push(collection);
      if (field){
        assert.deepEqual([field, op, value], ['projectId', '==', projectId]);
        const rows = attached[collection].slice(0, n);
        return { empty: !rows.length, docs: rows };
      }
      const [key, record] = docs[collection];
      return { id, exists: key === id && !!record, data: () => record };
    },
  };
  const db = {
    collection: ref, collectionGroup: ref,
    runTransaction(callback, opts){
      assert.deepEqual(opts, { readOnly: true });
      return callback(tx);
    },
  };
  const secret = randomBytes(32).toString('hex');
  const deps = {
    enabled: () => true, secret: () => secret, db,
    auth: () => ({ async getUsers(ids){
      calls.push(ids);
      return { users: [user] };
    } }),
    projectMembers: (c, joined) => [...new Set([c.submittedBy?.email, ...c.authorEmails || [], ...joined || []].filter(Boolean))],
  };
  const handler = logbookResolver(deps);
  async function send(payload, headers = {}, changes = {}){
    const request = {
      method: 'POST', query: {}, body: payload, is: (type) => type === 'application/json',
      get: (key) => ({ Authorization: 'Bearer ' + secret, ...headers })[key], ...changes,
    };
    const result = {};
    await handler(request, {
      set(k, v){ assert.deepEqual([k, v], ['Cache-Control', 'no-store']); },
      status(code){ result.status = code; return this; },
      json(data){ result.data = data; }, end(){},
    });
    return result;
  }
  return { send, deps, user, card, ws, docs, calls, attached };
}

test('resolve only the requested provider subject, with no project reads for identity alone', async () => {
  const { send, calls } = fixture();
  assert.deepEqual(await send({ subject }), { status: 200, data: identity });
  assert.deepEqual(calls, [[{ providerId: 'oidc.keycloak', providerUid: subject }], 'people', 'members']);
});

test('no Firebase access while disabled, unauthenticated, cross-origin or malformed', async () => {
  const { send, calls, deps } = fixture();
  for (const headers of [{ Authorization: '' }, { Authorization: 'Bearer ' + 'a'.repeat(64) }]){
    assert.deepEqual(await send(body, headers), { status: 401 });
  }
  for (const headers of [{ Cookie: 'session' }, { Origin: 'https://example.invalid' }, { 'Sec-Fetch-Site': 'same-origin' }]){
    assert.deepEqual(await send(body, headers), { status: 403 });
  }
  for (const method of ['GET', 'OPTIONS']) assert.deepEqual(await send(body, {}, { method }), { status: 405 });
  for (const payload of [null, {}, [], { subject: [] }, { subject: ' ' }, { ...body, issuer: 'other' },
    { ...body, uid: 'other' }, { ...body, projectId: '../other' }, { ...body, projectId: null }]){
    assert.deepEqual(await send(payload), { status: 400 });
  }
  assert.deepEqual(await send(body, {}, { query: { subject } }), { status: 400 });
  assert.deepEqual(await send(body, {}, { is: () => false }), { status: 400 });
  deps.secret = () => '';
  assert.deepEqual(await send(body), { status: 401 });
  deps.enabled = () => false;
  assert.deepEqual(await send(body), { status: 404 });
  assert.deepEqual(calls, []);
});

test('mismatched, ambiguous and revoked identities cannot read project records', async () => {
  for (const change of [
    ({ user }) => { user.providerData[0].uid = 'other'; },
    ({ user }) => { user.disabled = true; },
    ({ docs }) => { docs.people[1] = null; },
    ({ docs }) => { docs.members[1].agent = true; },
    ({ deps, user }) => { deps.auth = () => ({ getUsers: async () => ({ users: [user, user] }) }); },
  ]){
    const f = fixture();
    change(f);
    assert.deepEqual(await f.send(body), { status: 404 });
    assert.equal(f.calls.includes('projects'), false);
  }
});

test('only direct submitters or authors manage, joined members read and followers gain nothing', async () => {
  const { send, card, ws } = fixture();
  const expected = { agentParticipation: { board: 'read_only', logging: 'collaborative' }, id: projectId, member: true, manager: true, active: true, title: card.title };
  const check = async (changes) => assert.deepEqual(await send(body),
    { status: 200, data: { ...identity, project: { ...expected, ...changes } } });
  await check({});
  delete card.submittedBy;
  card.authorEmails = [email];
  await check({});
  delete card.authorEmails;
  ws.joined = [email];
  await check({ manager: false });
  ws.joined = [];
  assert.deepEqual(await send(body), { status: 404 }); // removal before sync
  ws.members = [];
  ws.followers = [email];
  await check({ manager: false, member: false, title: '' });
});

test('incomplete, conflicting, inherited or ambiguous workspace authority fails closed', async () => {
  for (const change of [
    ({ docs }) => { docs.projects[1] = null; },
    ({ ws }) => { delete ws.agentParticipation; },
    ({ ws }) => { ws.syncing = 1; },
    ({ ws }) => { ws.cardId = 'other'; },
    ({ ws }) => { ws.title = 'outdated'; },
    ({ ws }) => { ws.panInherited = [email]; },
    ({ card }) => { card.proposal = { status: 'proposed' }; },
    ({ card }) => { card.projectKind = 'pan'; },
    ({ attached }) => { attached.cards = [{ id: 'venue' }]; },
    ({ attached }) => { attached.projects = [{ id: 'other' }]; },
  ]){
    const f = fixture();
    change(f);
    assert.deepEqual(await f.send(body), { status: 404 });
  }
});

test('inactive projects disclose neither title nor privileges, dependency errors disclose nothing', async () => {
  const { ws, send, deps } = fixture();
  ws.pausedAt = 1;
  assert.deepEqual(await send(body), { status: 200, data: { ...identity,
    project: { agentParticipation: { board: 'read_only', logging: 'collaborative' }, id: projectId, member: false, manager: false, active: false, title: '' } } });
  deps.db.runTransaction = async () => { throw new Error('provider details'); };
  assert.deepEqual(await send(body), { status: 503 });
});
