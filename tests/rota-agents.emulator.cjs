// The agents' search and list_group_rota over two rotas that meet on the same day, with the real boldApi on the
// demo emulators: each rota's results are its own, under its own section and page, and the group meetings' as before.
// sh scripts/emulators.sh sets the emulators up; or, with functions/.secret.local and the copied files in place:
// npx firebase emulators:exec --only firestore,functions --project demo-bold-os "node tests/rota-agents.emulator.cjs"
const assert = require('node:assert/strict'), crypto = require('node:crypto');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw Error('Use the local demo-bold-os emulators.');
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-bold-os' }); const db = admin.firestore();

const EMAIL = 'internal@example.com', token = 'bold_rota_test_' + crypto.randomBytes(16).toString('hex');
async function api(path) {
  const r = await fetch('http://127.0.0.1:5001/demo-bold-os/europe-west2/boldApi/v1/' + path, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
}
const DATE = '2031-01-13';   // a Monday, for both
const slot = (id, seriesId, presenterSlackId, topic) => ({ id, data: { seriesId, meetingId: DATE, date: DATE, slotNumber: 1, presenterSlackId, topic, revision: 0 } });

(async () => {
  await db.doc('apiTokens/' + crypto.createHash('sha256').update(token).digest('hex')).set({ email: EMAIL, name: 'Ines Internal', label: 'Rota emulator test', prefix: token.slice(0, 12), write: false });
  await db.doc('members/' + EMAIL).set({ name: 'Ines Internal', category: 'internal' }, { merge: true });
  await db.doc('people/UROTA1').set({ name: 'Ines Internal', email: EMAIL, slackId: 'UROTA1' }, { merge: true });
  await db.doc('people/UROTA2').set({ name: 'Otto Other', email: 'other@example.com', slackId: 'UROTA2' }, { merge: true });
  const series = (page, title) => ({ title, page, kind: 'meeting', hidden: false, visibleTo: 'internal', organisers: [], meeting: { weekday: 1, time: '11:00', duration: 60, every: 1 } });
  await db.doc('eventSeries/rota-test-gm').set(series('group-meetings.html', 'Group meetings'));
  await db.doc('eventSeries/rota-test-rg').set(series('reading-group.html', 'Reading group'));
  // The group meetings' season names no series, as those from before there were several rotas.
  await db.doc('groupMeetingSeasons/rota-test-gm-season').set({ label: 'Zebrafinch term', publicationState: 'published' });
  await db.doc('groupMeetingSeasons/rota-test-rg-season').set({ label: 'Quokka term', publicationState: 'published', series: 'rota-test-rg' });
  await db.doc('groupMeetingSeasons/rota-test-rg-draft').set({ label: 'Axolotl term', publicationState: 'draft', series: 'rota-test-rg' });
  await db.doc('groupRotaMeetings/rota-test-gm-' + DATE).set({ series: 'rota-test-gm', seasonId: 'rota-test-gm-season', date: DATE, status: 'scheduled' });
  await db.doc('groupRotaMeetings/rota-test-rg-' + DATE).set({ series: 'rota-test-rg', seasonId: 'rota-test-rg-season', date: DATE, status: 'scheduled' });
  await db.doc('groupRotaMeetings/rota-test-rg-2031-01-20').set({ series: 'rota-test-rg', seasonId: 'rota-test-rg-draft', date: '2031-01-20', status: 'scheduled' });
  for (const s of [slot(DATE + '-slot-1', 'rota-test-gm', 'UROTA1', 'Wombat gradients'), slot('rota-test-rg-' + DATE + '-slot-1', 'rota-test-rg', 'UROTA2', 'Wombat attention'),
    { id: 'rota-test-rg-2031-01-20-slot-1', data: { seriesId: 'rota-test-rg', meetingId: '2031-01-20', date: '2031-01-20', slotNumber: 1, topic: 'Wombat drafts', revision: 0 } }])
    await db.doc('groupRotaSlots/' + s.id).set(s.data);

  const found = async (scope) => (await api('search?query=wombat' + (scope ? '&scope=' + scope : ''))).results || [];
  const brief = (list) => list.map((x) => [x.title, x.url.replace(/^.*\//, '')]);

  // The group meetings' section: its own slot, worded and linked as before.
  const gm = await found('rota');
  assert.deepEqual(brief(gm), [['Wombat gradients', 'group-meetings.html?date=' + DATE + '&slot=1']], JSON.stringify(gm));
  assert.match(JSON.stringify(gm), /Group meeting · 2031-01-13 · Slot 1/);

  // The reading group's: its published meeting's slot, never its draft season's.
  const rg = await found('reading-group');
  assert.deepEqual(brief(rg), [['Wombat attention', 'reading-group.html?date=' + DATE + '&slot=1']], JSON.stringify(rg));
  assert.match(JSON.stringify(rg), /Reading group · 2031-01-13 · Slot 1/);

  // Each rota is found by its own season's name, under its own page.
  assert.deepEqual(brief((await api('search?query=zebrafinch')).results), [['Group meetings', 'group-meetings.html']]);
  assert.deepEqual(brief((await api('search?query=quokka')).results), [['Reading group', 'reading-group.html']]);
  assert.deepEqual((await api('search?query=axolotl')).results, []);

  // Everywhere finds both, each once.
  const all = brief(await found('')).filter((x) => /Wombat/.test(x[0])).sort();
  assert.deepEqual(all, [['Wombat attention', 'reading-group.html?date=' + DATE + '&slot=1'], ['Wombat gradients', 'group-meetings.html?date=' + DATE + '&slot=1']]);

  // list_group_rota: the group meetings' with no rota named, the reading group's by its page.
  const listGm = await api('list_group_rota');
  assert.deepEqual(listGm.slots.map((s) => [s.id, s.presenter, s.topic]), [[DATE + '-slot-1', 'Ines Internal', 'Wombat gradients']]);
  assert.deepEqual(listGm.seasons.map((s) => s.label), ['Zebrafinch term']);
  assert.match(listGm.url, /group-meetings\.html$/);
  const listRg = await api('list_group_rota?rota=reading-group.html');
  assert.deepEqual(listRg.slots.map((s) => [s.id, s.presenter, s.topic]), [['rota-test-rg-' + DATE + '-slot-1', 'Otto Other', 'Wombat attention']]);
  assert.deepEqual(listRg.seasons.map((s) => s.label), ['Quokka term']);
  assert.match(listRg.slots[0].url, /reading-group\.html\?date=2031-01-13&slot=1$/);
  const bad = await fetch('http://127.0.0.1:5001/demo-bold-os/europe-west2/boldApi/v1/list_group_rota?rota=other.html', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(bad.status, 400, await bad.clone().text());

  // What waits on someone, from the page's own call: an open slot of the reading group that Otto asks to present
  // at, Otto putting himself forward for the pool, and that slot offered to Ines.
  const open = 'rota-test-rg-' + DATE + '-slot-2';
  await db.doc('groupRotaSlots/' + open).set({ seriesId: 'rota-test-rg', meetingId: DATE, date: DATE, slotNumber: 2, revision: 0 });
  await db.doc('groupRotaPools/rota-test-rg').set({ members: {}, nominations: { UROTA2: { at: 1 } }, requests: { [open]: { UROTA2: { at: 2, revision: 0 } } } });
  await db.doc('groupRotaOffers/rota-test-offer').set({ slotId: open, expectedRevision: 0, recipientSlackId: 'UROTA1', offeredBy: 'other@example.com', createdAt: 1, expiresAt: 4102444800000, status: 'pending', notificationState: 'sent' });
  // Ines doesn't organise it: her agent is given the slot offered to her, and nobody's requests.
  const mine = await api('list_group_rota?rota=reading-group.html');
  assert.deepEqual(mine.offers.map((o) => [o.id, o.slot_id, o.date, o.slot, o.for_you, 'to' in o]), [['rota-test-offer', open, DATE, 2, true, false]], JSON.stringify(mine.offers));
  assert.deepEqual(['requests' in mine, 'nominations' in mine], [false, false]);
  // The group meetings' rota has none of this, and the reading group's offer isn't on it.
  const gmWaiting = await api('list_group_rota');
  assert.deepEqual([gmWaiting.offers, 'requests' in gmWaiting], [[], false]);
  // Once she organises it, the requests and nominations its page shows her, by name and Slack id.
  await db.doc('eventSeries/rota-test-rg').update({ organisers: [EMAIL] });
  const organiser = await api('list_group_rota?rota=reading-group.html');
  assert.deepEqual(organiser.requests.map((r) => [r.slot_id, r.date, r.slot, r.slack_id, r.name]), [[open, DATE, 2, 'UROTA2', 'Otto Other']], JSON.stringify(organiser.requests));
  assert.deepEqual(organiser.nominations, [{ slack_id: 'UROTA2', name: 'Otto Other' }]);
  assert.deepEqual(organiser.offers.map((o) => [o.id, o.for_you, o.to.slack_id, o.message]), [['rota-test-offer', true, 'UROTA1', 'sent']]);
  assert.doesNotMatch(JSON.stringify(organiser), /@example\.com/, 'never an email address');
  assert.deepEqual((await api('list_group_rota?rota=reading-group.html&date=2031-01-20')).requests, []);
  await db.doc('eventSeries/rota-test-rg').update({ organisers: [] });

  console.log('Rota agents emulator test passed: search and list_group_rota keep two rotas apart, and say what waits on whom.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
