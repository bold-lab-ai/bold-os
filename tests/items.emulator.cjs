// The items of every collection on the base (functions/list-items.js, firestore.rules), against the demo emulators. Never contacts production.
// npx firebase emulators:exec --only firestore,functions,storage --project demo-bold-os "node tests/items.emulator.cjs"
const assert = require('node:assert/strict');
if (process.env.GCLOUD_PROJECT !== 'demo-bold-os' || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) throw Error('Use the local demo-bold-os emulators.');
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-bold-os', storageBucket: 'demo-bold-os.appspot.com' });
const db = admin.firestore(), bucket = admin.storage().bucket();
const lists = require('../functions/collections.js');
function jwt(email, slack = true) {
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ aud: 'demo-bold-os', iss: 'https://securetoken.google.com/demo-bold-os', sub: email, user_id: email, email, name: email.split('@')[0], iat: now, exp: now + 3600,
    firebase: { identities: { [slack ? 'oidc.slack' : 'google.com']: [email] }, sign_in_provider: slack ? 'oidc.slack' : 'google.com' } }) + '.';
}
async function call(email, data, slack = true) {
  const r = await fetch('http://127.0.0.1:5001/demo-bold-os/europe-west2/listItems', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt(email, slack) }, body: JSON.stringify({ data }) });
  const b = await r.json();
  return r.status === 200 ? b.result : { refused: b.error.message };
}
const rules = async (path, method, email, body) => (await fetch('http://127.0.0.1:8080/v1/projects/demo-bold-os/databases/(default)/documents/' + path, { method, headers: { ...(email ? { Authorization: 'Bearer ' + jwt(email) } : {}), 'Content-Type': 'application/json' },
  body: body ? JSON.stringify({ fields: body }) : undefined })).status;
const ok = (r, what) => { assert.ok(!r.refused, what + ': ' + r.refused); return r; }, no = (r, re, what) => assert.match(r.refused || 'ALLOWED', re, what);

(async () => {
  const PI = 'pi@example.com', ANA = 'ana@example.com', BEN = 'ben@example.com', PAN = 'pan@example.com';
  await db.doc('roles/pis').set({ emails: [PI] }); await db.doc('roles/admins').set({ emails: [] });
  for (const e of [ANA, BEN]) await db.doc('members/' + e).set({ category: 'internal' });
  await db.doc('members/' + PAN).set({ category: 'pan' });

  // Every collection: read with its page's View, written by nobody but the server.
  for (const d of lists.all.filter((l) => l.own)) {
    const s = d.stores[0].store;
    await db.doc(s + '/x').set({ [d.titled.key]: 'X' }); await db.doc(s + '/x/versions/v').set({ at: 1 });
    assert.equal(await rules(s + '/x', 'GET', ANA), 200, s + ' read'); assert.equal(await rules(s + '/x/versions/v', 'GET', ANA), 200, s + ' history read');
    assert.equal(await rules(s + '/x', 'GET', PAN), 403, s + ' read below its View'); assert.equal(await rules(s + '/x', 'GET'), 403, s + ' signed out');
    for (const [m, p] of [['PATCH', s + '/x'], ['DELETE', s + '/x'], ['POST', s + '?documentId=y']]) assert.equal(await rules(p, m, PI, m === 'DELETE' ? null : { title: { stringValue: 'z' } }), 403, s + ' ' + m);
    await db.doc(s + '/x').delete();
  }

  // owner: whoever added it, PIs and admins.
  const e = ok(await call(ANA, { action: 'add', store: 'experiments', after: { title: 'Paralax', summary: 'A game' } }), 'add');
  let x = (await db.doc('experiments/' + e.id).get()).data();
  assert.equal(x.createdBy, ANA); assert.ok(x.probation.until > Date.now());
  no(await call(BEN, { action: 'save', store: 'experiments', id: e.id, after: { title: 'Mine' } }), /propose/, 'someone else saves');
  ok(await call(ANA, { action: 'save', store: 'experiments', id: e.id, after: { title: 'Paralax', tryUrl: 'https://p.example' } }), 'its author saves');
  no(await call(ANA, { action: 'save', store: 'experiments', id: e.id, after: { title: 'Paralax', tryUrl: 'http://p.example' } }), /https/, 'http');
  assert.deepEqual((await db.collection('experiments/' + e.id + '/versions').get()).docs.map((d) => d.data().kind).sort(), ['created', 'edited']);
  no(await call(ANA, { action: 'object', store: 'experiments', id: e.id, reason: 'x' }), /You added it/, 'judging your own');
  ok(await call(BEN, { action: 'object', store: 'experiments', id: e.id, reason: 'Broken' }), 'object');
  assert.equal((await db.doc('experiments/' + e.id).get()).exists, false);

  // edit: whoever has the page's Edit.
  const after = { name: 'EPSRC', contribution: 'A grant', status: 'active', ackScope: 'lab', ackTemplate: 'Supported by EPSRC' };
  const p = ok(await call(ANA, { action: 'add', store: 'partnerships', after }), 'add a partnership');
  x = (await db.doc('partnerships/' + p.id).get()).data(); assert.deepEqual(x.ack, { scope: 'lab', grantId: '', template: 'Supported by EPSRC' });
  ok(await call(BEN, { action: 'save', store: 'partnerships', id: p.id, after: { ...after, status: 'inactive', ackScope: '' } }), 'someone else saves a partnership');
  x = (await db.doc('partnerships/' + p.id).get()).data(); assert.equal(x.ack, null); assert.equal(x.status, 'inactive'); assert.equal(x.createdBy, ANA);
  no(await call(PAN, { action: 'save', store: 'partnerships', id: p.id, after }), /and above/, 'below its Edit');
  ok(await call(BEN, { action: 'remove', store: 'partnerships', id: p.id }), 'remove');

  // A server: its id asked for, its numbers its own, a manual status.
  const srv = { name: 'Node 1', gpuModel: 'A40', expectedGpus: 8, staleMinutes: 10, overloadPct: 90 };
  no(await call(ANA, { action: 'add', store: 'gpuServers', id: 'Bad Id', after: srv }), /lowercase/, 'a bad id'); no(await call(ANA, { action: 'add', store: 'gpuServers', after: { ...srv, expectedGpus: 99 } }), /between 1 and 64/, 'too many GPUs');
  ok(await call(ANA, { action: 'add', store: 'gpuServers', id: 'node-1', after: srv }), 'add a server'); no(await call(BEN, { action: 'add', store: 'gpuServers', id: 'node-1', after: srv }), /already/, 'the same id');
  no(await call(BEN, { action: 'save', store: 'gpuServers', id: 'node-1', after: { ...srv, telemetry: {} } }), /has no “telemetry”/, 'telemetry given'); no(await call(PAN, { action: 'act', act: 'status', store: 'gpuServers', id: 'node-1', state: 'ok' }), /and above/, 'a status, below Edit');
  ok(await call(BEN, { action: 'act', act: 'status', store: 'gpuServers', id: 'node-1', state: 'ok', free: 3 }), 'a manual status'); no(await call(BEN, { action: 'act', act: 'constructor', store: 'gpuServers', id: 'node-1' }), /Unknown/, 'no such act');
  x = (await db.doc('gpuServers/node-1').get()).data(); assert.equal(x.telemetry.gpus.filter((g) => !g.processes).length, 3); assert.equal(x.telemetry.source, 'manual');
  ok(await call(BEN, { action: 'save', store: 'gpuServers', id: 'node-1', after: { ...srv, maintenance: true, maintenanceNote: 'Drivers' } }), 'maintenance'); x = (await db.doc('gpuServers/node-1').get()).data(); assert.equal(x.maintenance, true); assert.ok(x.telemetry, 'a save keeps its numbers');
  assert.ok((await db.collection('gpuServers/node-1/versions').get()).docs.every((d) => !d.data().data.telemetry), 'its history hasn’t its numbers');
  await db.doc('gpuTokens/abc').set({ label: 'k' }); assert.equal(await rules('gpuTokens/abc', 'GET', PI), 403, 'a PI reads a key’s hash');

  // own: an event. Hidden till it's released, which starts its days; its series' organisers change it too.
  const party = { title: 'Party', startDate: '2027-07-01', visibleTo: 'internal', inviteGroup: 'none' };
  const ev = ok(await call(ANA, { action: 'add', store: 'events', after: party }), 'add an event').id, evd = async () => (await db.doc('events/' + ev).get()).data();
  assert.equal((await evd()).hidden, true); assert.equal((await evd()).probation.until, undefined); assert.equal(await rules('events/' + ev, 'GET', BEN), 403, 'a hidden event, to someone else');
  assert.equal(await rules('events/' + ev + '/versions/' + (await db.collection('events/' + ev + '/versions').get()).docs[0].id, 'GET', BEN), 403, 'its history'); assert.equal((await db.collection('changelog').where('docId', '==', ev).get()).size, 0, 'a hidden event isn’t in the changelog');
  no(await call(BEN, { action: 'act', act: 'release', store: 'events', id: ev }), /Only whoever added it/, 'someone else releases it'); no(await call(BEN, { action: 'save', store: 'events', id: ev, after: party }), /Only whoever added it/, 'someone else saves it');
  ok(await call(ANA, { action: 'act', act: 'release', store: 'events', id: ev }), 'release'); for (let i = 0; i < 40 && !(await evd()).probation.until; i++) await new Promise((r) => setTimeout(r, 250));
  assert.ok((await evd()).probation.until > Date.now(), 'its days start as it’s released'); assert.equal(await rules('events/' + ev, 'GET', BEN), 200, 'released, read');
  await db.doc('events/' + ev).update({ days: [{ date: '2027-07-01' }], series: 's1', visibleTo: 'associate' }); await db.doc('eventSeries/s1').set({ id: 's1', title: 'S', organisers: [BEN], hidden: false, visibleTo: 'associate' });
  ok(await call(BEN, { action: 'save', store: 'events', id: ev, after: { ...party, title: 'Big party', visibleTo: 'exec' } }), 'its series’ organiser saves it');
  x = await evd(); assert.equal(x.title, 'Big party'); assert.equal(x.visibleTo, 'associate', 'who sees it stays its series’'); assert.equal(x.days.length, 1, 'its programme stays'); assert.ok(!(await db.collection('events/' + ev + '/versions').get()).docs.some((d) => d.data().data.days), 'and isn’t its history’s');
  const patch = (who, f, v) => fetch('http://127.0.0.1:8080/v1/projects/demo-bold-os/databases/(default)/documents/events/' + ev + '?updateMask.fieldPaths=' + f, { method: 'PATCH', headers: { Authorization: 'Bearer ' + jwt(who), 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { [f]: v } }) }).then((r) => r.status);
  assert.equal(await patch(ANA, 'days', { arrayValue: { values: [] } }), 200, 'its programme, by its page'); assert.equal(await patch(ANA, 'hidden', { booleanValue: true }), 403, 'hiding it past the server'); assert.equal(await patch(PI, 'title', { stringValue: 'x' }), 403, 'a title past the server'); assert.equal(await patch(BEN, 'probation', { nullValue: null }), 403, 'its probation');

  // An event series: its organisers', whoever added it. Its kinds swap what they have; its history hasn't what Google said or who joined.
  const meets = { kind: 'meeting', title: 'Reading', visibleTo: 'internal', meeting: { day: 'TH', time: '15:00', minutes: 60, every: 1 }, invite: { mode: 'join' }, organisers: [BEN] };
  const se = ok(await call(ANA, { action: 'add', store: 'eventSeries', after: meets }), 'add a series').id, sed = async () => (await db.doc('eventSeries/' + se).get()).data(), S = { store: 'eventSeries', id: se };
  assert.deepEqual((await sed()).organisers, [BEN, ANA]); assert.equal((await db.collection('eventSeries/' + se + '/versions').get()).size, 1, 'its first version');
  ok(await call(BEN, { action: 'save', ...S, after: { ...meets, title: 'Reading group' } }), 'an organiser saves it'); assert.equal((await sed()).title, 'Reading group');
  no(await call(ANA, { action: 'save', ...S, after: meets }), /Only its organisers/, 'whoever added it, no longer an organiser');
  no(await call(BEN, { action: 'save', ...S, after: { ...meets, requiredFor: 'internal' } }), /Only PIs and admins/, 'an organiser makes it required'); no(await call(BEN, { action: 'save', ...S, after: { ...meets, visibleTo: 'exec', invite: { mode: 'group', group: 'internal' } } }), /can’t see it|can.t see it/, 'invites who can’t see it');
  ok(await call(BEN, { action: 'act', act: 'release', ...S }), 'release a series'); x = await sed(); assert.equal(x.hidden, false); assert.ok(x.probation.until > Date.now(), 'its days start'); assert.ok(x.error, 'Google Calendar was asked (none here)');
  ok(await call(BEN, { action: 'act', act: 'pause', ...S }), 'pause'); assert.ok((await sed()).pausedAt); ok(await call(BEN, { action: 'act', act: 'resume', ...S }), 'resume'); assert.equal((await sed()).pausedAt, undefined);
  await db.doc('eventSeries/' + se).update({ joined: [ANA], guests: [ANA] }); await db.doc('events/' + se + '-1').set({ slug: se + '-1', series: se, title: 'One', startDate: '2027-01-01', hidden: false, visibleTo: 'internal' });
  ok(await call(BEN, { action: 'save', ...S, after: { kind: 'editions', title: 'Reading group', visibleTo: 'associate', cadence: { every: 1, unit: 'month' }, inviteGroup: 'none', organisers: [BEN] } }), 'becomes one with occurrences');
  x = await sed(); assert.equal(x.meeting, undefined); assert.equal(x.cadence.unit, 'month'); assert.equal((await db.doc('events/' + se + '-1').get()).data().visibleTo, 'associate', 'its occurrences follow who sees it');
  no(await call(BEN, { action: 'act', act: 'pause', ...S }), /Google Calendar invite is paused/, 'pause one without an invite');
  for (const v of (await db.collection('eventSeries/' + se + '/versions').get()).docs) assert.ok(!['joined', 'guests', 'error', 'probation', 'eventId'].some((k) => k in v.data().data), 'its history');
  assert.equal(await rules('eventSeries/' + se, 'PATCH', BEN, { title: { stringValue: 'z' } }), 403, 'a series past the server'); assert.equal(await rules('eventSeries/' + se, 'DELETE', PI), 403);
  ok(await call(BEN, { action: 'remove', ...S }), 'remove a series'); assert.equal(await sed(), undefined); assert.equal((await db.doc('events/' + se + '-1').get()).data().series, undefined, 'its occurrences stay, as events of their own');

  // The group meetings' series, with a Google Calendar invitation of its own: changed as any, but it stays weekly, and it isn't removed.
  const rota = { ...meets, title: 'Group', meeting: { ...meets.meeting, link: 'https://meet.google.com/abc' }, invite: { mode: 'group', group: 'internal' } }, G = { store: 'eventSeries', id: 'rota' };
  await db.doc('eventSeries/rota').set({ id: 'rota', ...rota, page: 'group-meetings.html', ownInvite: true, hidden: false });
  ok(await call(BEN, { action: 'save', ...G, after: { ...rota, description: 'How they work' } }), 'the rota’s series saved'); x = (await db.doc('eventSeries/rota').get()).data();
  assert.equal(x.description, 'How they work'); assert.equal(x.ownInvite, true); assert.equal(x.page, 'group-meetings.html'); assert.equal(x.error, undefined, 'Google Calendar isn’t asked');
  no(await call(BEN, { action: 'save', ...G, after: { ...rota, meeting: { ...rota.meeting, every: 2 } } }), /Keep the group meetings weekly/, 'every other week'); no(await call(BEN, { action: 'save', ...G, after: { kind: 'editions', title: 'Group', visibleTo: 'internal', cadence: { every: 1, unit: 'week' }, inviteGroup: 'none', organisers: [BEN] } }), /Keep the group meetings weekly/, 'without its invitation');
  no(await call(PI, { action: 'remove', ...G }), /Hide it instead/, 'removed');

  // Kept by a server function of its own (Projects, the Problem Bank): never added or changed here.
  await db.doc('problemBank/p1').set({ title: 'P', createdBy: ANA }); await db.doc('projects/p1').set({ title: 'P' });
  for (const store of ['problemBank', 'projects']) {
    no(await call(PI, { action: 'add', store, after: { title: 'x' } }), /its own page/, store + ' added'); no(await call(PI, { action: 'save', store, id: 'p1', after: { title: 'x' } }), /own page/, store + ' saved');
    no(await call(PI, { action: 'remove', store, id: 'p1' }), /own page/, store + ' removed'); no(await call(PI, { action: 'act', act: 'release', store, id: 'p1' }), /Unknown action/, store + ' released'); no(await call(PI, { action: 'object', store, id: 'p1', reason: 'x' }), /probation is over/, store + ' objected to');
  }
  assert.equal(await rules('problemBank/p1', 'GET', PI), 403, 'the Problem Bank, read past its function');

  // staff: PIs and admins; an order set by hand; a file.
  no(await call(ANA, { action: 'add', store: 'serviceDesk', after: { title: 'A' } }), /Only PIs/, 'a member adds a card');
  no(await call(PI, { action: 'add', store: 'serviceDesk', after: { title: 'A' } }, false), /./, 'without Slack');
  const ids = []; for (const t of ['A', 'B', 'C']) ids.push(ok(await call(PI, { action: 'add', store: 'serviceDesk', after: { title: t } }), 'add ' + t).id);
  const order = async () => (await db.collection('serviceDesk').orderBy('order').get()).docs.map((d) => d.data().title + d.data().order).join();
  assert.equal(await order(), 'A1,B2,C3');
  ok(await call(PI, { action: 'move', store: 'serviceDesk', id: ids[2], up: true }), 'move'); assert.equal(await order(), 'A1,C2,B3');
  ok(await call(PI, { action: 'move', store: 'serviceDesk', id: ids[0], up: true }), 'move the first up'); assert.equal(await order(), 'A1,C2,B3');
  no(await call(ANA, { action: 'move', store: 'serviceDesk', id: ids[0] }), /Only PIs/, 'a member moves'); no(await call(PI, { action: 'move', store: 'partnerships', id: ids[0] }), /isn’t on the list/, 'another list');
  const zip = Buffer.from('PK a template').toString('base64'), up = { action: 'upload', store: 'serviceDesk', id: ids[0], field: 'file', name: 'BOLD template.zip', file: zip };
  no(await call(ANA, up), /Only PIs/, 'a member uploads'); no(await call(PI, { ...up, field: 'title' }), /no such file/, 'another field'); no(await call(PI, { ...up, name: 'run.sh' }), /Use a .zip/, 'a script');
  ok(await call(PI, up), 'upload');
  const file = (await db.doc('serviceDesk/' + ids[0]).get()).data().file; assert.equal(file.name, 'BOLD-template.zip');
  assert.equal((await bucket.file(file.path).download())[0].toString(), 'PK a template');
  ok(await call(PI, { action: 'save', store: 'serviceDesk', id: ids[0], after: { title: 'A2' } }), 'save'); assert.equal((await db.doc('serviceDesk/' + ids[0]).get()).data().file.name, 'BOLD-template.zip', 'a save keeps its file');
  const l = await call(ANA, { action: 'link', store: 'serviceDesk', id: ids[0], field: 'file' });   // the emulator can't sign links: allowed, then internal
  assert.ok(l.url || /internal/i.test(l.refused), l.refused); no(await call(PAN, { action: 'link', store: 'serviceDesk', id: ids[0], field: 'file' }), /can’t see/, 'below its View');
  ok(await call(PI, { action: 'remove', store: 'serviceDesk', id: ids[0] }), 'remove'); assert.equal((await bucket.file(file.path).exists())[0], false, 'its file goes with it');
  console.log('Items: all checks passed.');
  await admin.app().delete();
})().catch(e => { console.error(e); process.exitCode = 1; });
