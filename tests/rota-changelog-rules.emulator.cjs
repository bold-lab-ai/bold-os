// The rotas' changelog (rotaChangelog): an entry is read by whoever sees its series, and nobody writes one.
// Against the Firestore emulator with the rules loaded, as tests/group-rota-rules.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-changelog-rules.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-rota-changelog';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();
const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email, provider = 'oidc.slack') => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: email, user_id: email, email,
    firebase: { identities: { [provider]: [email] }, sign_in_provider: provider } }) + '.';
};
const auth = token => (token ? { Authorization: 'Bearer ' + token } : {});
const get = (id, token) => fetch(root + '/rotaChangelog/' + id, { headers: auth(token) });
const write = (id, token) => fetch(root + '/rotaChangelog/' + id, { method: 'PATCH', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { visibleTo: { stringValue: 'public' } } }) });
// The pages' query: this series' entries (or every rota's, no series) among the levels given, newest first.
const list = async (token, levels, series) => {
  const filters = [{ fieldFilter: { field: { fieldPath: 'visibleTo' }, op: 'IN', value: { arrayValue: { values: levels.map(stringValue => ({ stringValue })) } } } }]
    .concat(series ? [{ fieldFilter: { field: { fieldPath: 'series' }, op: 'EQUAL', value: { stringValue: series } } }] : []);
  const where = levels.length ? { compositeFilter: { op: 'AND', filters } } : undefined;
  const r = await fetch(root + ':runQuery', { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'rotaChangelog' }], ...(where ? { where } : {}), orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }] } }) });
  const rows = await r.json();
  return r.status !== 200 || (Array.isArray(rows) && rows.some(x => x.error)) ? 'refused' : rows.filter(x => x.document).map(x => x.document.name.split('/').pop()).sort();
};
(async () => {
  // Events are seen from BOLD-associate up (not by Everyone: then every level is everyone's).
  await db.collection('settings').doc('access').set({ pages: { events: { view: 'associate', edit: 'internal' } } });
  await db.collection('roles').doc('admins').set({ emails: [] });
  await db.collection('roles').doc('pis').set({ emails: ['pi@example.org'] });
  for (const [who, category] of [['pan', 'pan'], ['associate', 'associate'], ['internal', 'internal'], ['staff', 'staff']]) await db.collection('members').doc(who + '@example.org').set({ category });
  const entry = (series, visibleTo, at) => ({ collection: 'groupRotaSlots', series, visibleTo, at, title: 'A slot', kind: 'edited' });
  await db.collection('rotaChangelog').doc('open').set(entry('rg', 'associate', 3));
  await db.collection('rotaChangelog').doc('inner').set(entry('gm', 'internal', 2));
  await db.collection('rotaChangelog').doc('staffs').set(entry('gm', 'staff', 1));
  const { visibleTo, ...unnamed } = entry('gm', 'internal', 0);
  await db.collection('rotaChangelog').doc('unnamed').set(unnamed);   // no audience named: nobody's
  const pan = jwt('pan@example.org'), associate = jwt('associate@example.org'), internal = jwt('internal@example.org'), staff = jwt('staff@example.org'), pi = jwt('pi@example.org');
  const github = jwt('internal@example.org', 'github.com');
  const UP_TO = { associate: ['public', 'everyone', 'associate'], internal: ['public', 'everyone', 'associate', 'internal'], staff: ['public', 'everyone', 'associate', 'internal', 'staff'] };
  const ALL = [...UP_TO.staff, 'exec'];

  // One entry: read by whoever sees its series.
  const reads = [
    ['signed out', null, { open: 403, inner: 403, staffs: 403, unnamed: 403 }],
    ['signed in with GitHub alone', github, { open: 403, inner: 403, staffs: 403, unnamed: 403 }],
    ['PAN-BOLD, who doesn’t see Events', pan, { open: 403, inner: 403, staffs: 403, unnamed: 403 }],
    ['BOLD-associate', associate, { open: 200, inner: 403, staffs: 403, unnamed: 403 }],
    ['BOLD-internal', internal, { open: 200, inner: 200, staffs: 403, unnamed: 403 }],
    ['BOLD-staff', staff, { open: 200, inner: 200, staffs: 200, unnamed: 403 }],
    ['a PI', pi, { open: 200, inner: 200, staffs: 200, unnamed: 403 }],
  ];
  for (const [who, token, want] of reads) for (const [id, status] of Object.entries(want)) assert.equal((await get(id, token)).status, status, who + ' reading ' + id);

  // A list: allowed only among the levels the reader has; then it holds those entries, each rota's its own.
  assert.deepEqual(await list(associate, UP_TO.associate), ['open']);
  assert.deepEqual(await list(internal, UP_TO.internal), ['inner', 'open']);
  assert.deepEqual(await list(internal, UP_TO.internal, 'gm'), ['inner']);
  assert.deepEqual(await list(staff, UP_TO.staff, 'gm'), ['inner', 'staffs']);
  assert.deepEqual(await list(pi, ALL), ['inner', 'open', 'staffs']);
  // Asking for more than they see, or for everything, is refused whole.
  assert.equal(await list(associate, UP_TO.internal), 'refused');
  assert.equal(await list(internal, UP_TO.staff, 'gm'), 'refused');
  assert.equal(await list(internal, []), 'refused');
  assert.equal(await list(pi, []), 'refused');
  assert.equal(await list(pan, ['public', 'everyone']), 'refused');
  assert.equal(await list(null, ['public']), 'refused');

  // Nobody writes one: the server's alone.
  for (const token of [associate, internal, staff, pi]) assert.equal((await write('open', token)).status, 403);

  // The entries from before (in the site's changelog) are moved by scripts/migrate-rota-changelog.cjs: a dry run
  // changes nothing; applied, each is in rotaChangelog with its series and audience, and gone from the changelog.
  const { migrate } = require('../scripts/migrate-rota-changelog.cjs');
  await db.collection('eventSeries').doc('gm-series').set({ page: 'group-meetings.html', kind: 'meeting', hidden: false, visibleTo: 'associate' });
  await db.collection('changelog').doc('old-rota').set({ collection: 'groupRotaSlots', docId: 'gone-slot', at: 5, title: 'Group meeting 2099-01-05, slot 1', kind: 'edited' });
  await db.collection('changelog').doc('old-guide').set({ collection: 'guides', docId: 'a-guide', at: 6, title: 'A guide', kind: 'edited' });
  const held = async (name, id) => (await db.collection(name).doc(id).get()).data();
  assert.deepEqual(await migrate(db, false, () => {}), { moved: 1 });
  assert.deepEqual([!!(await held('changelog', 'old-rota')), await held('rotaChangelog', 'old-rota')], [true, undefined]);
  assert.deepEqual(await migrate(db, true, () => {}), { moved: 1 });
  assert.deepEqual([await held('changelog', 'old-rota'), (await held('rotaChangelog', 'old-rota')).series, (await held('rotaChangelog', 'old-rota')).visibleTo], [undefined, 'gm-series', 'associate']);
  assert.ok(await held('changelog', 'old-guide'), 'the rest of the changelog is left alone');
  assert.equal((await get('old-rota', associate)).status, 200);
  assert.deepEqual(await migrate(db, true, () => {}), {});   // run again: nothing left to move

  console.log('rotaChangelog rules: an entry is read by whoever sees its series; lists ask only for the reader’s levels; no client writes. Passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
