// A rota's history and its series' form, with the real functions (historyGroupRotaSlots, eventSeries) on the demo emulators:
// - a change to a slot is listed in the site's changelog under its rota's name and page, a declined slot without
//   who declined it, and nothing of a meeting whose season is still a draft;
// - a rota's series is saved from its form while it stays a weekly meeting, and refused otherwise.
// sh scripts/emulators.sh sets the emulators up; or, with functions/.secret.local and the copied files in place:
// npx firebase emulators:exec --only firestore,functions --project demo-bold-os "node tests/rota-history.emulator.cjs"
const assert = require('node:assert/strict');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw Error('Use the local demo-bold-os emulators.');
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-bold-os' }); const db = admin.firestore();

function jwt(email) {
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ aud: 'demo-bold-os', iss: 'https://securetoken.google.com/demo-bold-os', sub: email, user_id: email, email, email_verified: true, iat: now, exp: now + 3600,
    firebase: { identities: { 'oidc.slack': [email] }, sign_in_provider: 'oidc.slack' } }) + '.';
}
async function call(name, email, data) {
  const r = await fetch('http://127.0.0.1:5001/demo-bold-os/europe-west2/' + name, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt(email) }, body: JSON.stringify({ data }) });
  return r.json();
}
const sleep = ms => new Promise(done => setTimeout(done, ms));
// The changelog's entries for a slot, once there are `count` of them (the trigger runs after the write).
async function entries(docId, count) {
  for (let i = 0; i < 120; i++) {
    const found = (await db.collection('rotaChangelog').where('docId', '==', docId).get()).docs.map(d => d.data());
    if (found.length >= count) return found.sort((a, b) => a.at - b.at);
    await sleep(500);
  }
  throw Error('No changelog entry for ' + docId + ' after a minute.');
}
async function versions(docId, count) {
  for (let i = 0; i < 120; i++) {
    if ((await db.collection('groupRotaSlots').doc(docId).collection('versions').get()).size >= count) return;
    await sleep(500);
  }
  throw Error('No version of ' + docId + ' after a minute.');
}

(async () => {
  const PI = 'pi@example.com', rg = 'reading-group-history', day = '2099-01-05', draftDay = '2099-01-12';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('members/' + PI).set({ email: PI, name: 'Pat PI', category: 'exec' });
  await db.doc('people/UPI').set({ email: PI, slackId: 'UPI', name: 'Pat PI' });
  // `ownInvite`: no Google Calendar invite of BOLD.OS's, so saving it reaches nothing outside.
  const series = { id: rg, kind: 'meeting', title: 'Reading group', description: '', visibleTo: 'internal', hidden: false, ownInvite: true, page: 'reading-group.html',
    meeting: { day: 'MO', time: '15:00', minutes: 60, every: 1 }, invite: { mode: 'group', group: 'internal' }, organisers: [PI], joined: [], createdBy: PI };
  await db.doc('eventSeries/' + rg).set(series);
  await db.doc('groupMeetingSeasons/history-published').set({ series: rg, label: 'Published', publicationState: 'published' });
  await db.doc('groupMeetingSeasons/history-draft').set({ series: rg, label: 'Draft', publicationState: 'draft' });
  await db.doc('groupRotaMeetings/' + rg + '-' + day).set({ series: rg, date: day, seasonId: 'history-published', status: 'scheduled', origin: 'site' });
  await db.doc('groupRotaMeetings/' + rg + '-' + draftDay).set({ series: rg, date: draftDay, seasonId: 'history-draft', status: 'scheduled', origin: 'site' });
  const slot = (date, extra) => ({ seriesId: rg, meetingId: date, date, slotNumber: 1, presenterSlackId: 'UPI', topic: '', projectId: '', slidesUrl: '', outcome: 'unconfirmed', revision: 0, origin: 'site', updatedBy: PI, updatedAt: Date.now(), ...extra });

  // A slot of a published season: listed under its rota's name, with its page for the link.
  const id = rg + '-' + day + '-slot-1';
  await db.doc('groupRotaSlots/' + id).set(slot(day, { changeNote: 'Open slot claimed' }));
  const first = (await entries(id, 1))[0];
  assert.equal(first.title, 'Reading group ' + day + ', slot 1');
  assert.equal(first.page, 'reading-group.html');
  // Kept apart from the site's changelog, with its series and that series' audience: read by whoever sees it.
  assert.deepEqual([first.collection, first.series, first.visibleTo], ['groupRotaSlots', rg, 'internal']);
  assert.equal((await db.collection('changelog').where('docId', '==', id).get()).size, 0);
  assert.equal(first.date, day);
  assert.equal(first.slotNumber, 1);
  assert.equal(first.note, 'Open slot claimed');
  assert.equal(first.kind, 'created');
  assert.equal(first.by.email, PI);
  // Declined: listed, without who declined it.
  await db.doc('groupRotaSlots/' + id).update({ presenterSlackId: '', revision: 1, changeNote: 'Slot opened', updatedAt: Date.now() });
  const second = (await entries(id, 2))[1];
  assert.equal(second.note, 'Slot opened');
  assert.equal(second.by, null);

  // A slot of a draft season: its version is kept, the changelog says nothing of it.
  const hiddenId = rg + '-' + draftDay + '-slot-1';
  await db.doc('groupRotaSlots/' + hiddenId).set(slot(draftDay, { changeNote: 'Open slot created' }));
  await versions(hiddenId, 1);
  await sleep(2000);
  assert.equal((await db.collection('rotaChangelog').where('docId', '==', hiddenId).get()).size + (await db.collection('changelog').where('docId', '==', hiddenId).get()).size, 0);

  // Its series' form: saved while it stays a weekly meeting (its page kept), refused every two weeks.
  const form = { action: 'save', id: rg, kind: 'meeting', title: 'BOLD Reading Group', description: 'Papers, every week.', visibleTo: 'internal',
    meeting: series.meeting, invite: series.invite, organisers: [PI] };
  const saved = await call('eventSeries', PI, form);
  assert.equal(saved.error, undefined, JSON.stringify(saved.error));
  assert.equal(saved.result.series.title, 'BOLD Reading Group');
  assert.equal((await db.doc('eventSeries/' + rg).get()).data().page, 'reading-group.html');
  const refused = await call('eventSeries', PI, { ...form, meeting: { ...series.meeting, every: 2 } });
  assert.equal(refused.error && refused.error.message, 'Keep the reading group weekly, at a set day and time.');
  assert.equal((await db.doc('eventSeries/' + rg).get()).data().meeting.every, 1);
  const kept = await call('eventSeries', PI, { action: 'delete', id: rg });
  assert.equal(kept.error && kept.error.message, 'The rota series has meetings and assignments. Hide it instead.');
  assert.equal((await db.doc('eventSeries/' + rg).get()).exists, true);
  console.log('Rota history in the changelog, and its series’ form: passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
