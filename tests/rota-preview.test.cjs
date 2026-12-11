const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const builder = fs.readFileSync(path.join(__dirname, '../scripts/build-rota-preview.mjs'), 'utf8');
const mock = builder.match(/\+ String\.raw`([\s\S]*?)`;/)?.[1];
assert.ok(mock, 'the preview builder contains its local data mock');
const fixture = {
  groupMeetings: [
    ['2026-11-16', { date: '2026-11-16', startTime: '11:00', status: 'scheduled' }],
    ['2026-11-09', { date: '2026-11-09', startTime: '11:00', status: 'scheduled' }],
  ],
  groupRotaSlots: [
    ['open-long', { meetingId: '2026-11-16', format: 'long', presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', revision: 0 }],
    ['assigned-short', { meetingId: '2026-11-09', format: 'short', presenterSlackId: 'preview-other', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', revision: 0 }],
    ['open-short', { meetingId: '2026-11-09', format: 'short', presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', revision: 0 }],
    ['second-open-short', { meetingId: '2026-11-09', format: 'short', presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', revision: 0 }],
  ],
  people: [['preview-sam', { name: 'Samuel Simons' }], ['preview-other', { name: 'Other speaker' }]],
  projectWorkspaces: [],
  groupRotaMembers: [],
  groupMeetingSeasons: [['s1', { label: 'Preview season', regularTime: '11:00' }]],
};
const source = 'const data = ' + JSON.stringify(fixture) + ';\nconst localPhotos = new Set();\n' + mock;

class PreviewDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-10-28T12:00:00Z'])); }
}

function boot(storage, search = '') {
  const listeners = {};
  const context = vm.createContext({
    window: {}, document: { addEventListener: (event, handler) => { listeners[event] = handler; } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    Date: PreviewDate, Promise, URL, URLSearchParams, setTimeout,
    location: { origin: 'http://localhost:8137', search },
  });
  vm.runInContext(source, context);
  return {
    call: name => context.window.previewFirebase.app().functions().httpsCallable(name),
    slot: id => vm.runInContext('data.groupRotaSlots.find(([slotId]) => slotId === ' + JSON.stringify(id) + ')[1]', context),
    snapshot: async () => (await context.window.previewFirebase.app().functions().httpsCallable('groupRotaSnapshot')()).data,
    location: context.location,
    clickLink: (href, isSlides) => {
      let prevented = false;
      const link = { href, hasAttribute: attribute => attribute === 'data-rota-slides-link' && isSlides };
      listeners.click({ target: { closest: () => link }, preventDefault: () => { prevented = true; } });
      return prevented;
    },
  };
}

test('organisers can add meetings and change untouched presentation slots locally', async () => {
  const storage = new Map();
  const date = '2026-12-14';
  const preview = boot(storage, '?view=organisers');
  assert.equal((await preview.call('groupRotaAccess')()).data.admin, true);
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2, location: 'Lab' });
  let snapshot = await preview.snapshot();
  assert.equal(snapshot.meetings.find(meeting => meeting.startDate === date).location, 'Lab');
  assert.equal(snapshot.slots.filter(slot => slot.meetingId === date).length, 2);

  const reloaded = boot(storage, '?view=organisers');
  assert.equal((await reloaded.snapshot()).slots.filter(slot => slot.meetingId === date).length, 2);
  await reloaded.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 3, location: 'New room' });
  await reloaded.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2, location: 'New room' });
  snapshot = await boot(storage, '?view=organisers').snapshot();
  assert.equal(snapshot.meetings.find(meeting => meeting.startDate === date).location, 'New room');
  assert.deepEqual(Array.from(snapshot.slots.filter(slot => slot.meetingId === date).map(slot => slot.slotNumber)), [1, 2]);
  storage.clear();
  assert.equal((await boot(storage, '?view=organisers').snapshot()).meetings.some(meeting => meeting.startDate === date), false);
});

test('meeting edits require organiser mode and preserve claimed slots', async () => {
  const storage = new Map();
  const date = '2026-12-14';
  await assert.rejects(boot(storage).call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2 }));
  const preview = boot(storage, '?view=organisers');
  await assert.rejects(preview.call('groupRotaSaveMeeting')({ date: '2026-12-15', seasonId: 's1', slotCount: 2 }));
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2 });
  await preview.call('groupRotaClaim')({ slotId: date + '-slot-2' });
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 1 });
  assert.deepEqual(Array.from((await preview.snapshot()).slots.filter(slot => slot.meetingId === date).map(slot => slot.slotNumber)), [2]);
  await assert.rejects(preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 0 }));
});

test('organisers can skip a meeting locally while keeping its slots and record', async () => {
  const storage = new Map();
  const date = '2026-12-14';
  const preview = boot(storage, '?view=organisers');
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2 });
  await assert.rejects(boot(storage).call('moveMeeting')({ kind: 'series', id: 'preview-group-meetings', scope: 'once', date, to: { cancelled: true } }));
  await preview.call('moveMeeting')({ kind: 'series', id: 'preview-group-meetings', scope: 'once', date, to: { cancelled: true } });
  const snapshot = await boot(storage, '?view=organisers').snapshot();
  assert.equal(snapshot.meetings.find(meeting => meeting.date === date).status, 'skipped');
  assert.equal(snapshot.slots.filter(slot => slot.meetingId === date).length, 2);
  await assert.rejects(preview.call('moveMeeting')({ kind: 'series', id: 'preview-group-meetings', scope: 'once', date, to: { cancelled: true } }));
});

test('organisers can remove only newly added meetings with untouched slots', async () => {
  const storage = new Map();
  const date = '2026-12-14';
  const preview = boot(storage, '?view=organisers');
  await assert.rejects(preview.call('groupRotaDeleteMeeting')({ date: '2026-11-16' }));
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2 });
  await assert.rejects(boot(storage).call('groupRotaDeleteMeeting')({ date }));
  await preview.call('groupRotaClaim')({ slotId: date + '-slot-1' });
  await assert.rejects(preview.call('groupRotaDeleteMeeting')({ date }));
  await preview.call('groupRotaRecuse')({ slotId: date + '-slot-1', revision: 1, reason: 'Unavailable' });
  await assert.rejects(preview.call('groupRotaDeleteMeeting')({ date }));
  const other = '2026-12-21';
  await preview.call('groupRotaSaveMeeting')({ date: other, seasonId: 's1', slotCount: 2 });
  await preview.call('groupRotaDeleteMeeting')({ date: other });
  const snapshot = await boot(storage, '?view=organisers').snapshot();
  assert.equal(snapshot.meetings.some(meeting => meeting.date === other), false);
  assert.equal(snapshot.slots.some(slot => slot.meetingId === other), false);
});

test('BOLD discussion slots keep their title locally and cannot be claimed', async () => {
  const storage = new Map();
  const date = '2026-12-14';
  const preview = boot(storage, '?view=organisers');
  await preview.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 3 });
  const id = date + '-slot-2';
  await assert.rejects(boot(storage).call('groupRotaConfigureSlot')({ slotId: id, revision: 0, slotType: 'discussion', topic: 'Outer Loop' }));
  await assert.rejects(preview.call('groupRotaConfigureSlot')({ slotId: id, revision: 0, slotType: 'discussion', topic: '' }));
  await preview.call('groupRotaConfigureSlot')({ slotId: id, revision: 0, slotType: 'discussion', topic: 'Outer Loop' });
  const reloaded = boot(storage, '?view=organisers');
  assert.equal(reloaded.slot(id).slotType, 'discussion');
  assert.equal(reloaded.slot(id).topic, 'Outer Loop');
  await assert.rejects(reloaded.call('groupRotaClaim')({ slotId: id }));
  await reloaded.call('groupRotaSaveMeeting')({ date, seasonId: 's1', slotCount: 2 });
  assert.equal(reloaded.slot(id).slotType, 'discussion');
  await reloaded.call('groupRotaConfigureSlot')({ slotId: id, revision: 1, slotType: 'presentation' });
  assert.equal(reloaded.slot(id).topic, '');
  await reloaded.call('groupRotaClaim')({ slotId: id });
  const other = date + '-slot-1';
  await assert.rejects(reloaded.call('groupRotaConfigureSlot')({ slotId: id, revision: 3, slotType: 'discussion', topic: 'One Of' }));
  await reloaded.call('groupRotaConfigureSlot')({ slotId: other, revision: 0, slotType: 'discussion', topic: 'One Of' });
  await reloaded.call('groupRotaDeleteSlot')({ slotId: other });
  assert.equal((await boot(storage, '?view=organisers').snapshot()).slots.some(slot => slot.id === other), false);
});

test('claim and talk edits stay local and survive a preview reload', async () => {
  const storage = new Map();
  const preview = boot(storage);
  const slotId = 'open-long';
  const access = (await preview.call('groupRotaAccess')()).data;
  assert.equal(access.preview, true);
  await preview.call('groupRotaClaim')({ slotId });
  const claimed = preview.slot(slotId);
  assert.equal(claimed.presenterSlackId, access.slackId);
  assert.equal(claimed.topic, '');
  await preview.call('groupRotaEdit')({ slotId, revision: claimed.revision, topic: 'A local test talk', slidesUrl: 'https://example.invalid/slides', projectId: 'local-example-project' });
  const reloaded = boot(storage).slot(slotId);
  assert.equal(reloaded.topic, 'A local test talk');
  assert.equal(reloaded.slidesUrl, 'https://example.invalid/slides');
  assert.equal(reloaded.projectId, 'local-example-project');
  assert.equal(reloaded.presenterSlackId, access.slackId);
  storage.clear();
  assert.equal(boot(storage).slot(slotId).presenterSlackId, '');
});

test('the preview rejects invalid or unavailable local actions', async () => {
  const preview = boot(new Map());
  await assert.rejects(preview.call('groupRotaClaim')({ slotId: 'assigned-short' }));
  await preview.call('groupRotaClaim')({ slotId: 'open-long' });
  await assert.rejects(preview.call('groupRotaClaim')({ slotId: 'open-long' }));
  const slot = preview.slot('open-long');
  await assert.rejects(preview.call('groupRotaEdit')({ slotId: 'open-long', revision: slot.revision, topic: 'Talk', slidesUrl: 'http://example.invalid', projectId: '' }));
  await assert.rejects(preview.call('groupRotaRecuse')({ slotId: 'open-long' }));
});

test('an open legacy slot can be claimed, but only one slot per meeting', async () => {
  const preview = boot(new Map());
  const access = (await preview.call('groupRotaAccess')()).data;
  await preview.call('groupRotaClaim')({ slotId: 'open-short' });
  assert.equal(preview.slot('open-short').presenterSlackId, access.slackId);
  await assert.rejects(preview.call('groupRotaClaim')({ slotId: 'second-open-short' }));
});

test('declining a claimed slot opens it again and persists locally', async () => {
  const storage = new Map();
  const preview = boot(storage);
  await preview.call('groupRotaClaim')({ slotId: 'open-long' });
  const claimed = preview.slot('open-long');
  await preview.call('groupRotaEdit')({ slotId: 'open-long', revision: claimed.revision, topic: 'Local talk', slidesUrl: 'https://example.invalid/slides', projectId: 'local-example-project' });
  const edited = preview.slot('open-long');
  await preview.call('groupRotaRecuse')({ slotId: 'open-long', revision: edited.revision, reason: 'Cannot attend' });
  const reopened = boot(storage).slot('open-long');
  assert.equal(reopened.presenterSlackId, '');
  assert.equal(reopened.topic, '');
  assert.equal(reopened.slidesUrl, '');
  assert.equal(reopened.projectId, '');
});

test('the preview allows saved HTTPS slides to open on click', () => {
  const preview = boot(new Map());
  assert.equal(preview.clickLink('https://example.invalid/slides', true), false);
  assert.equal(preview.clickLink('https://example.invalid/other', false), true);
});

test('the preview opens its example project locally', () => {
  const preview = boot(new Map());
  assert.equal(preview.clickLink('http://localhost:8137/project.html#id=local-example-project', false), true);
  assert.equal(preview.location.href, 'group-meetings-project-preview.html');
});
