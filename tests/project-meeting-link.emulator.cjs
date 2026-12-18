// With the Firestore emulator only, on a fresh demo-bold-os database.
//
// A project's meeting keeps its own link (an existing Meet, Zoom or Teams address) or lets BOLD.OS
// make a Google Meet. Taking the link out of the meeting must really clear it: the workspace's
// `save()` is a set with merge, which deep-merges a map field and would keep the link (and the end
// date) the form left out. The meeting is written whole instead, so what's left out goes.
const assert = require('node:assert/strict');
const host = process.env.FIRESTORE_EMULATOR_HOST, project = process.env.GCLOUD_PROJECT;
if (!/^127\.0\.0\.1:\d+$/.test(host || '') || project !== 'demo-bold-os') throw Error('Use the local demo-bold-os Firestore emulator.');
process.env.FUNCTIONS_EMULATOR = 'true'; // Slack goes to the emulator outbox; Google isn't connected, so its calls fail and are recorded as an error.
process.env.SLACK_BOT_TOKEN = 'outbox';
const { projectWorkspace } = require('../functions/index');
const admin = require('../functions/node_modules/firebase-admin');
const db = admin.firestore();
const owner = 'owner@example.invalid';
const pid = 'card-meeting-link-' + Date.now();
const ws = db.doc('projectWorkspaces/' + pid);
const baseMeeting = { day: 'TH', time: '19:00', minutes: 45, every: 1 };
function token(email){ return { email, name: email.split('@')[0], firebase: { sign_in_provider: 'oidc.slack', identities: { 'oidc.slack': [email] } } }; }
const meeting = (who, id, m) => projectWorkspace.run({ auth: { uid: who, token: token(who) }, data: { action: 'meeting', id: id, meeting: m } });
const doc = () => (async () => (await ws.get()).data())();

(async () => {
  await Promise.all([
    db.doc('projects/' + pid).set({ title: 'Simulator', submittedBy: { email: owner }, authorEmails: [] }),
    ws.set({ members: [owner], joined: [], noDocs: true,
      meeting: Object.assign({}, baseMeeting, { link: 'https://zoom/own-link' }),
      eventId: 'ev-1', eventLink: 'https://calendar.example/ev-1', meetUrl: 'https://zoom/own-link' }),
    db.doc('roles/pis').set({ emails: [] }), db.doc('roles/admins').set({ emails: [] }),
    db.doc('members/' + owner).set({ category: 'internal' }),
  ]);

  // It starts with its own link.
  assert.equal((await doc()).meeting.link, 'https://zoom/own-link');

  // Taking the link out clears it (and the rest of the meeting is kept).
  await meeting(owner, pid, Object.assign({}, baseMeeting));
  let m = (await doc()).meeting;
  assert.equal(m.link, undefined, 'the own link is cleared');
  assert.deepEqual({ day: m.day, time: m.time, minutes: m.minutes, every: m.every }, baseMeeting);

  // A new own link is kept, and it can be cleared again.
  await meeting(owner, pid, Object.assign({}, baseMeeting, { link: 'https://meet/other' }));
  assert.equal((await doc()).meeting.link, 'https://meet/other');
  await meeting(owner, pid, Object.assign({}, baseMeeting, { until: '2027-01-01' }));
  m = (await doc()).meeting;
  assert.equal(m.link, undefined, 'the own link is cleared again');
  assert.equal(m.until, '2027-01-01', 'what the form keeps is kept');

  // A meeting that never had a link stays without one, and an end date is dropped too.
  await meeting(owner, pid, Object.assign({}, baseMeeting));
  m = (await doc()).meeting;
  assert.equal(m.link, undefined);
  assert.equal(m.until, undefined, 'the end date is dropped when the form leaves it out');

  // A project with no meeting yet gets its first one (setUpProject's path): it's written, not refused for missing the field.
  const pid2 = 'card-meeting-first-' + Date.now();
  await Promise.all([
    db.doc('projects/' + pid2).set({ title: 'Fresh', submittedBy: { email: owner }, authorEmails: [] }),
    db.doc('projectWorkspaces/' + pid2).set({ members: [owner], joined: [], noDocs: true }),
  ]);
  await meeting(owner, pid2, Object.assign({}, baseMeeting, { link: 'https://zoom/first' }));
  m = (await db.doc('projectWorkspaces/' + pid2).get()).data().meeting;
  assert.equal(m.link, 'https://zoom/first', 'a first meeting is set');
  assert.deepEqual({ day: m.day, time: m.time, minutes: m.minutes, every: m.every }, baseMeeting);

  console.log('Passed: a project meeting\'s own link and end date really change when saved.');
})().catch((err) => { console.error(err); process.exit(1); });
