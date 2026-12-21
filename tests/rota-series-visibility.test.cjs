const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/group-meetings.js'), 'utf8');

async function page(seriesHidden, admin, options = {}) {
  const handlers = {}, tabHandlers = {}, calls = [], confirms = [], urls = [];
  const body = {
    innerHTML: '', hidden: true,
    addEventListener: (event, fn) => { handlers[event] = fn; },
    querySelectorAll: () => [],
    setAttribute() {},
  };
  const tabButtons = ['upcoming', 'archive', 'info', 'organisers'].map(name => ({
    dataset: { tab: name }, classList: { toggle() {} }, setAttribute() {}, focus() {},
  }));
  const tabList = { addEventListener: (event, fn) => { tabHandlers[event] = fn; }, getBoundingClientRect: () => ({ top: 0 }) };
  const message = { textContent: '', hidden: false };
  const panel = { innerHTML: '', scrollIntoView() {} };
  const elements = {
    rotaBody: body, rotaMessage: message, rotaMeta: { textContent: '' },
    rotaSearch: { addEventListener() {} },
    rota: { style: {}, dataset: options.dataset || {} }, rotaPanel: panel,
  };
  const access = { admin, seriesHidden, seriesId: 'group-meetings-afb58e', eligible: true,
    registered: true, slackId: 'U1', people: [], swaps: [], ...(options.access || {}) };
  const document = {
    body: { appendChild() {} },
    createElement: () => ({ setAttribute() {}, hidden: true }),
    getElementById: id => elements[id],
    querySelector: selector => selector === '.rota-tabs' ? tabList : tabButtons[0],
    querySelectorAll: selector => selector === '.rota-tab' ? tabButtons : [],
  };
  // options.changes: what the changelog holds of rota slots (every rota's together).
  // The rota's changes as Firestore would answer: those matching every where() of the query, and the collection asked.
  const asked = [];
  const queryOf = (name, filters) => ({
    get: async () => ({ docs: (options.changes || []).filter(e => filters.every(([field, op, value]) => op === 'in' ? value.includes(e[field]) : e[field] === value)).map((e, i) => ({ id: 'c' + i, data: () => e })) }),
    where: (field, op, value) => queryOf(name, filters.concat([[field, op, value]])), orderBy: () => queryOf(name, filters), limit: () => queryOf(name, filters),
    doc: () => ({ get: async () => ({ exists: true, data: () => ({ description: options.description || '' }) }) }) });
  const firebase = {
    firestore: () => ({ collection: name => { asked.push(name); return queryOf(name, []); } }),
    app: () => ({ functions: () => ({ httpsCallable: name => async data => {
      calls.push({ name, data });
      if (name === 'groupRotaPage') return { data: { access, snapshot: options.snapshot || { meetings: [], slots: [], members: [], seasons: [] } } };
      if (name === 'eventSeries') return { data: { series: { hidden: false } } };
      if (name === 'moveMeeting' || name === 'groupRotaDeleteMeeting' || name === 'groupRotaAssign' || name === 'groupRotaDeleteSlot' || name === 'groupRotaTellAssigned' || name === 'groupRotaAnswerOffer' || name === 'groupRotaOfferShort') return { data: { ok: true } };
      throw Error('Unexpected callable: ' + name);
    } }) }),
  };
  const BOLD = {
    getAuth: () => ({}), getApp: () => ({}), escapeHtml: value => String(value || ''),
    onUser: fn => fn({ email: 'organiser@example.org' }),
    confirmAction: details => { confirms.push(details); return Promise.resolve(options.unticked ? { skip: options.unticked } : true); },
    confirmAlways: details => { confirms.push(details); return Promise.resolve(options.unticked ? { skip: options.unticked } : true); },
    switchTab: (_bar, _container, change) => change(),
    visibleLevels: () => ['public', 'everyone', 'associate', 'internal'],
  };
  const BoldMarkdown = { render: value => '<p>' + BOLD.escapeHtml(value) + '</p>' };
  const file = (options.dataset && options.dataset.rota) || 'group-meetings.html';
  const location = { search: options.search || '', href: 'https://example.org/' + file + (options.search || ''), pathname: '/' + file };
  const history = { replaceState: (_state, _title, url) => { urls.push(url); } };
  // A form's fields, as a test gives them (`__fields` on the form).
  class FormData { constructor(form) { this.form = form; } entries() { return Object.entries(this.form.__fields || {}); } }
  vm.runInNewContext(script, { document, firebase, BOLD, BoldMarkdown, URL, URLSearchParams, FormData,
    location, history, console, setTimeout });
  await new Promise(resolve => setImmediate(resolve));
  return { body, panel, handlers, tabHandlers, calls, confirms, urls, tabButtons, location, asked };
}

test('an organiser can release the hidden series from the rota', async () => {
  const p = await page(true, true);
  p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'organisers' } }) } });
  assert.match(p.body.innerHTML, /data-action="seriesVisibility"[^>]*>Release event series</);
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'seriesVisibility' }, closest: () => null,
  } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 1);
  assert.equal(p.confirms[0].always, true);
  assert.deepEqual(JSON.parse(JSON.stringify(p.calls.find(c => c.name === 'eventSeries').data)),
    { action: 'release', id: 'group-meetings-afb58e' });
});

test('a non-organiser has no Organisers tab or rota management panel', async () => {
  const p = await page(true, false, { search: '?tab=organisers' });
  assert.equal(p.tabButtons[3].hidden, true);
  assert.equal(p.tabButtons[0].tabIndex, 0);
  assert.doesNotMatch(p.body.innerHTML, /Rota management|data-action="seriesVisibility"/);
});

test('an organiser can hide a released series with the same confirmation', async () => {
  const p = await page(false, true);
  p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'organisers' } }) } });
  assert.match(p.body.innerHTML, /data-action="seriesVisibility"[^>]*>Hide event series</);
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'seriesVisibility' }, closest: () => null,
  } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[0].always, true);
  assert.ok(p.confirms[0].effects.some(e => /every meeting/.test(e)), 'says every meeting follows the series');
  assert.deepEqual(JSON.parse(JSON.stringify(p.calls.find(c => c.name === 'eventSeries').data)),
    { action: 'hide', id: 'group-meetings-afb58e' });
});

test('the Info tab shows site-edited series text and its edit control', async () => {
  const p = await page(false, true, { description: 'How our meetings work.' });
  p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'info' } }) } });
  assert.match(p.body.innerHTML, /How our meetings work\./);
  assert.match(p.body.innerHTML, /data-action="editSeries"[^>]*>Edit info</);
  assert.match(p.body.innerHTML, /Your participation/);
  assert.equal(p.urls[0], '/group-meetings.html?tab=info');
});

test('an organiser sees history and management together without a presentation tracker', async () => {
  const p = await page(false, true, { search: '?tab=organisers' });
  assert.equal(p.tabButtons[3].hidden, false);
  assert.match(p.body.innerHTML, /Rota management/);
  assert.match(p.body.innerHTML, /History/);
  assert.doesNotMatch(p.body.innerHTML, /Presentation tracker/);
});

test('the meeting editor offers a presentation slot count', async () => {
  const p = await page(false, true);
  p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'organisers' } }) } });
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'meeting' }, closest: () => null,
  } : null } });
  assert.match(p.panel.innerHTML, /name="slotCount" min="1" max="12" step="1" required value="3"/);
  assert.doesNotMatch(p.panel.innerHTML, /name="format"/);
  assert.match(p.panel.innerHTML, /Reducing the count removes only unclaimed, untouched presentation slots/);
});

test('choosing an existing date makes the Add meeting form explain the update', async () => {
  const date = '2099-02-02';
  const p = await page(false, true, { snapshot: {
    meetings: [{ date, seasonId: 's2', location: 'Seminar room' }],
    slots: [{ meetingId: date }, { meetingId: date }], members: [],
    seasons: [{ id: 's1', label: 'First' }, { id: 's2', label: 'Second' }],
  } });
  const notice = { textContent: '', hidden: true };
  const form = { id: 'rotaForm', dataset: { submit: 'SaveMeeting' }, querySelector: () => notice,
    elements: { seasonId: { value: 's1' }, slotCount: { value: 3 }, location: { value: 'Draft room' } } };
  p.handlers.input({ target: { form, name: 'date', value: date, readOnly: false } });
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /editing an existing meeting/);
  assert.deepEqual([form.elements.seasonId.value, form.elements.slotCount.value, form.elements.location.value], ['s2', 2, 'Seminar room']);
  p.handlers.input({ target: { form, name: 'date', value: '2099-02-09', readOnly: false } });
  assert.equal(notice.hidden, true);
  assert.deepEqual([form.elements.seasonId.value, form.elements.slotCount.value, form.elements.location.value], ['s1', 3, 'Draft room']);
});

test('changing between new meeting dates keeps the details already entered', async () => {
  const p = await page(false, true);
  const notice = { textContent: '', hidden: true };
  const form = { id: 'rotaForm', dataset: { submit: 'SaveMeeting' }, querySelector: () => notice,
    elements: { seasonId: { value: 'season' }, slotCount: { value: '2' }, location: { value: 'Seminar room' } } };
  p.handlers.input({ target: { form, name: 'date', value: '2099-02-02', readOnly: false } });
  p.handlers.input({ target: { form, name: 'date', value: '2099-02-09', readOnly: false } });
  assert.equal(notice.hidden, true);
  assert.deepEqual([form.elements.seasonId.value, form.elements.slotCount.value, form.elements.location.value], ['season', '2', 'Seminar room']);
});

test('an organiser can edit the slot count from a meeting without changing its date', async () => {
  const date = '2099-02-02';
  const p = await page(false, true, { snapshot: {
    meetings: [{ date, startTime: '11:00', status: 'scheduled', seasonId: 's1', location: 'Lab' }], seasons: [{ id: 's1', label: 'Season' }], members: [],
    slots: [{ id: 'one', meetingId: date, slotNumber: 1 }, { id: 'two', meetingId: date, slotNumber: 2 }],
  } });
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'meeting', date }, closest: () => null,
  } : null } });
  assert.match(p.panel.innerHTML, /name="date" required readonly value="2099-02-02"/);
  assert.match(p.panel.innerHTML, /name="slotCount" min="1" max="12" step="1" required value="2"/);
});

test('only organisers see meeting skip and remove controls, with removal limited to untouched slots', async () => {
  const date = '2099-02-02';
  const meeting = { date, startTime: '11:00', status: 'scheduled', origin: 'site' };
  const untouched = { id: 'open', meetingId: date, slotNumber: 1, origin: 'site', revision: 0, outcome: 'unconfirmed' };
  const snapshot = { meetings: [meeting], slots: [untouched], members: [], seasons: [] };
  const organiser = await page(false, true, { snapshot });
  assert.match(organiser.body.innerHTML, /data-action="skipMeeting" data-date="2099-02-02"[^>]*>Skip meeting</);
  assert.match(organiser.body.innerHTML, /data-action="deleteMeeting" data-date="2099-02-02"[^>]*>Remove meeting</);
  const viewer = await page(false, false, { snapshot });
  assert.doesNotMatch(viewer.body.innerHTML, /data-action="skipMeeting"|data-action="deleteMeeting"/);
  const assigned = await page(false, true, { snapshot: { ...snapshot, slots: [{ ...untouched, presenterSlackId: 'U2' }] } });
  assert.match(assigned.body.innerHTML, /data-action="deleteMeeting"[^>]*disabled title="Only a new meeting with untouched open slots can be removed"/);
});

test('skipping confirms the Calendar effect and targets one series occurrence', async () => {
  const date = '2099-02-02';
  const p = await page(false, true, { snapshot: { meetings: [{ date, startTime: '11:00', status: 'scheduled', origin: 'site' }], slots: [], members: [], seasons: [] } });
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'skipMeeting', date }, closest: () => null,
  } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(p.confirms[0].effects.some(effect => /Google.*email/.test(effect)));
  assert.ok(p.confirms[0].effects.some(effect => /outside BOLD.OS/.test(effect)));
  assert.deepEqual(JSON.parse(JSON.stringify(p.calls.find(call => call.name === 'moveMeeting').data)),
    { kind: 'series', id: 'group-meetings-afb58e', scope: 'once', date, to: { cancelled: true } });
});

test('skipping a moved meeting names its new date but cancels its original occurrence', async () => {
  const date = '2099-02-02', onDate = '2099-02-05';
  const p = await page(false, true, { snapshot: { meetings: [{ date, onDate, startTime: '11:00', status: 'scheduled', origin: 'site' }], slots: [], members: [], seasons: [] } });
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'skipMeeting', date }, closest: () => null,
  } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(p.confirms[0].title, /Thursday/);
  assert.doesNotMatch(p.confirms[0].title, /Monday/);
  assert.equal(p.calls.find(call => call.name === 'moveMeeting').data.date, date);
});

test('removing an untouched meeting confirms before deleting the meeting and its slots', async () => {
  const date = '2099-02-02';
  const p = await page(false, true, { snapshot: { meetings: [{ date, startTime: '11:00', status: 'scheduled', origin: 'site' }], slots: [], members: [], seasons: [] } });
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? {
    disabled: false, dataset: { action: 'deleteMeeting', date }, closest: () => null,
  } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(p.confirms[0].effects[0], /untouched open slots/);
  assert.deepEqual(JSON.parse(JSON.stringify(p.calls.find(call => call.name === 'groupRotaDeleteMeeting').data)), { date });
});

test('generic presentation slots can be claimed and swapped without format labels', async () => {
  const date = '2099-02-02';
  const openDate = '2099-02-09';
  const p = await page(false, false, { snapshot: {
    meetings: [{ date, startTime: '11:00', status: 'scheduled' }, { date: openDate, startTime: '11:00', status: 'scheduled' }], seasons: [], members: [],
    slots: [
      { id: 'open', meetingId: openDate, slotNumber: 1, presenterSlackId: '', revision: 0 },
      { id: 'theirs', meetingId: date, slotNumber: 2, presenterSlackId: 'U2', revision: 0 },
      { id: 'mine', meetingId: date, slotNumber: 3, presenterSlackId: 'U1', revision: 0 },
    ],
  } });
  assert.match(p.body.innerHTML, /data-action="claim" data-id="open">Claim slot/);
  assert.match(p.body.innerHTML, /data-action="swap" data-id="theirs"[^>]*aria-label="Request swap"/);
  assert.doesNotMatch(p.body.innerHTML, /Slot [123] · (Short|Long)/);
});

test('a BOLD discussion uses the regular slot layout and logo without presenter actions', async () => {
  const date = '2099-02-02';
  const slot = { id: 'discussion', meetingId: date, slotNumber: 2, slotType: 'discussion', topic: 'Outer Loop', origin: 'site', revision: 1 };
  const snapshot = { meetings: [{ date, startTime: '11:00', status: 'scheduled' }], slots: [slot], members: [], seasons: [] };
  const viewer = await page(false, false, { snapshot });
  assert.match(viewer.body.innerHTML, /class="rota-slot" id="slot-2099-02-02-2"/);
  assert.match(viewer.body.innerHTML, /assets\/img\/bold-discussion\.png/);
  assert.match(viewer.body.innerHTML, /<p class="rota-person">BOLD<\/p>/);
  assert.match(viewer.body.innerHTML, /<p class="rota-topic">Outer Loop<\/p>/);
  assert.doesNotMatch(viewer.body.innerHTML, /data-action="claim"|data-action="swap"|person\.html/);
  const organiser = await page(false, true, { snapshot });
  assert.match(organiser.body.innerHTML, /data-action="configureSlot" data-id="discussion"[^>]*>Edit discussion</);
});

test('an existing archive link opens the Archive tab', async () => {
  const p = await page(false, true, { search: '?archive=1' });
  assert.equal(p.tabButtons[1].tabIndex, 0);
  assert.match(p.body.innerHTML, /No past meetings yet/);
});

// Another rota's page (functions/rota-kinds.js): what pages/events/rotas.njk puts on #rota for the reading group.
const READING = { rota: 'reading-group.html', one: 'reading group', the: 'the reading group', about: 'the reading group' };
const click = (p, dataset) => p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? { disabled: false, dataset, closest: () => null } : null } });
const plain = value => JSON.parse(JSON.stringify(value));

test('the group meetings’ page names no rota in its calls, as before there were several', async () => {
  for (const dataset of [undefined, { rota: 'group-meetings.html', one: 'group meeting', the: 'the group meetings', about: 'group meetings', first: 'true' }]) {
    const p = await page(false, true, { dataset });
    assert.deepEqual(plain(p.calls.find(c => c.name === 'groupRotaPage').data), {});
  }
});

test('another rota’s page names itself in every call', async () => {
  const date = '2099-02-02';
  const p = await page(false, true, { dataset: READING, snapshot: { meetings: [{ date, startTime: '15:00', status: 'scheduled', origin: 'site' }], slots: [], members: [], seasons: [] } });
  assert.deepEqual(plain(p.calls.find(c => c.name === 'groupRotaPage').data), { rota: 'reading-group.html' });
  click(p, { action: 'deleteMeeting', date });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(p.calls.find(c => c.name === 'groupRotaDeleteMeeting').data), { rota: 'reading-group.html', date });
  // Skipping is the series' own (moveMeeting): by its id, not its rota.
  const q = await page(false, true, { dataset: READING, snapshot: { meetings: [{ date, startTime: '15:00', status: 'scheduled', origin: 'site' }], slots: [], members: [], seasons: [] } });
  click(q, { action: 'skipMeeting', date });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(q.calls.find(c => c.name === 'moveMeeting').data), { kind: 'series', id: 'group-meetings-afb58e', scope: 'once', date, to: { cancelled: true } });
});

test('another rota’s page speaks of itself and links back to itself', async () => {
  const p = await page(true, true, { dataset: READING, description: '' });
  p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'info' } }) } });
  assert.match(p.body.innerHTML, /<h2>About the reading group<\/h2>/);
  assert.match(p.body.innerHTML, /Information about the reading group has not been added yet\./);
  assert.equal(p.urls[0], '/reading-group.html?tab=info');
  click(p, { action: 'seriesVisibility' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[0].title, 'Release the reading group series?');
  click(p, { action: 'editSeries' });
  assert.equal(p.location.href, 'series.html?series=group-meetings-afb58e&edit=1&back=' + encodeURIComponent('reading-group.html?tab=info'));
  // The group meetings' own wording.
  const g = await page(true, true);
  g.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'info' } }) } });
  assert.match(g.body.innerHTML, /<h2>About group meetings<\/h2>/);
  assert.match(g.body.innerHTML, /Information about the group meetings has not been added yet\./);
  click(g, { action: 'seriesVisibility' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(g.confirms[0].title, 'Release the group meeting series?');
});

test('a rota’s History lists its own slots’ changes, linked to its own page, as far as the viewer sees its series', async () => {
  // What `rotaChangelog` holds: every rota's, each entry with its series and that series' audience.
  const changes = [
    { at: 4, series: 'rg', visibleTo: 'internal', date: '2099-01-05', slotNumber: 1, page: 'reading-group.html', note: 'Reading change', kind: 'edited' },
    { at: 3, series: 'rg', visibleTo: 'staff', date: '2099-01-12', slotNumber: 1, page: 'reading-group.html', note: 'Staff only', kind: 'edited' },
    { at: 2, series: 'gm', visibleTo: 'internal', date: '2099-01-05', slotNumber: 2, page: 'group-meetings.html', note: 'Group change', kind: 'edited' },
    { at: 1, series: 'gm', visibleTo: 'internal', date: '2099-01-12', slotNumber: 3, note: 'From before', kind: 'edited' }, // no page: the group meetings'
  ];
  const history = async (dataset, seriesId) => {
    const p = await page(false, true, { dataset, changes, search: '?tab=organisers', access: { seriesId } });
    await new Promise(resolve => setImmediate(resolve));
    // The list is drawn into the page's own element once loaded: draw the tab again to read it.
    p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'info' } }) } });
    p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: 'organisers' } }) } });
    assert.ok(p.asked.includes('rotaChangelog') && !p.asked.includes('changelog'), 'read from the rotas’ own changelog');
    return p.body.innerHTML;
  };
  const reading = await history(READING, 'rg');
  assert.match(reading, /href="reading-group\.html\?date=2099-01-05&slot=1"/);
  assert.match(reading, /Reading change/);
  // Another rota's, and what's for a group above the viewer's (the harness's viewer is BOLD-internal), aren't asked for.
  assert.doesNotMatch(reading, /Group change|From before|group-meetings\.html|Staff only/);
  const group = await history(undefined, 'gm');
  assert.match(group, /href="group-meetings\.html\?date=2099-01-05&slot=2"/);
  assert.match(group, /href="group-meetings\.html\?date=2099-01-12&slot=3"/);
  assert.match(group, /Group change/);
  assert.match(group, /From before/);
  assert.doesNotMatch(group, /Reading change|reading-group\.html/);
});

// An organiser's direct control (groupRotaAssign, groupRotaDeleteSlot), on any rota.
const controlDay = '2099-03-02';
const controlRoster = [{ slackId: 'U1', name: 'Me', eligible: true }, { slackId: 'U2', name: 'Zed', eligible: true }, { slackId: 'U3', name: 'Abe', eligible: true }, { slackId: 'U4', name: 'Left', eligible: false }];
const controlPage = (slots, admin = true, dataset, unticked) => page(false, admin, { dataset, unticked, access: { people: controlRoster },
  snapshot: { meetings: [{ date: controlDay, startTime: '11:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [],
    slots: slots.map((s, i) => ({ id: 'slot-' + (i + 1), meetingId: controlDay, date: controlDay, slotNumber: i + 1, revision: 1, outcome: 'unconfirmed', origin: 'site', ...s })) } });
const press = async (p, action, id) => {
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? { disabled: false, dataset: { action, id }, closest: () => null } : null } });
  await new Promise(resolve => setImmediate(resolve));
};
const sentTo = (p, name) => p.calls.filter(c => c.name === name).map(c => JSON.parse(JSON.stringify(c.data)));

test('an organiser sets, changes and clears a slot’s presenter on the group meetings, beside claiming', async () => {
  const p = await controlPage([{ presenterSlackId: '' }, { presenterSlackId: 'U2' }, { presenterSlackId: '', pendingActionId: 'offer-1' }]);
  const html = p.body.innerHTML;
  assert.match(html, /data-action="assign" data-id="slot-1">Set presenter</);
  assert.match(html, /data-action="assign" data-id="slot-2">Change presenter</);
  assert.match(html, /data-action="assign" data-id="slot-3" disabled title="A change is already pending">Set presenter</);
  // The open slot is still there to claim and to offer.
  assert.match(html, /data-action="claim" data-id="slot-1"/);
  assert.match(html, /data-action="offer" data-id="slot-1"/);
  // Its form: whoever presents on this rota and isn't on another slot that day, and a name for someone outside.
  await press(p, 'assign', 'slot-1');
  assert.match(p.panel.innerHTML, /data-submit="Assign" data-id="slot-1"/);
  assert.match(p.panel.innerHTML, /<option value="">Nobody<\/option><option value="U3">Abe<\/option><option value="U1">Me<\/option><\/select>/);
  assert.match(p.panel.innerHTML, /with nothing to accept/);
  p.handlers.submit({ preventDefault() {}, target: { id: 'rotaForm', dataset: { submit: 'Assign', id: 'slot-1' }, __fields: { presenterSlackId: 'U3', name: '' } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sentTo(p, 'groupRotaAssign'), [{ presenterSlackId: 'U3', name: '', slotId: 'slot-1', revision: 1 }]);
  // It asked first: they are told, unless the organiser unticks it. One person, so “Don’t ask me again” may skip it.
  assert.equal(p.confirms.length, 1);
  assert.ok(!p.confirms[0].always);
  assert.deepEqual(JSON.parse(JSON.stringify(p.confirms[0].effects)), [{ key: 'tell', text: 'Tell Abe they present on ' + p.confirms[0].title.replace(/^Change who presents on |\?$/g, '') }]);
  // Someone else's slot: they are chosen already, and a name typed in replaces them.
  await press(p, 'assign', 'slot-2');
  assert.match(p.panel.innerHTML, /<option value="U2" selected>Zed<\/option>/);
  p.handlers.submit({ preventDefault() {}, target: { id: 'rotaForm', dataset: { submit: 'Assign', id: 'slot-2' }, __fields: { presenterSlackId: 'U2', name: 'A Visitor' } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sentTo(p, 'groupRotaAssign')[1], { presenterSlackId: '', name: 'A Visitor', slotId: 'slot-2', revision: 1 });
  // Whoever was on it is told they no longer present; the visitor, outside the roster, isn't.
  assert.deepEqual(JSON.parse(JSON.stringify(p.confirms[1].effects)), [{ key: 'tell', text: 'Tell Zed they no longer present that day' }]);
});

test('who an organiser’s change tells: both people when one replaces another; nobody for themselves, the same person, or a meeting already held', async () => {
  const submit = async (p, id, fields) => { p.handlers.submit({ preventDefault() {}, target: { id: 'rotaForm', dataset: { submit: 'Assign', id }, __fields: fields } }); await new Promise(resolve => setImmediate(resolve)); };
  const p = await controlPage([{ presenterSlackId: 'U2' }, { presenterSlackId: 'U1' }, { presenterSlackId: '' }]);
  await submit(p, 'slot-1', { presenterSlackId: 'U3', name: '' });
  assert.match(p.confirms[0].effects[0].text, /^Tell Abe they present on .*, and Tell Zed they no longer present that day$/);
  // The same person again, the organiser putting themselves on, or taking themselves off: nobody to tell, nothing asked.
  await submit(p, 'slot-1', { presenterSlackId: 'U2', name: '' });
  await submit(p, 'slot-3', { presenterSlackId: 'U1', name: '' });
  await submit(p, 'slot-2', { presenterSlackId: '', name: '' });
  assert.equal(p.confirms.length, 1);
  assert.equal(sentTo(p, 'groupRotaAssign').length, 4);
  // Unticked: saved without telling them.
  const quiet = await controlPage([{ presenterSlackId: 'U2' }], true, undefined, { tell: true });
  await submit(quiet, 'slot-1', { presenterSlackId: 'U3', name: '' });
  assert.deepEqual(sentTo(quiet, 'groupRotaAssign'), [{ presenterSlackId: 'U3', name: '', slotId: 'slot-1', revision: 1, tell: false }]);
  // A meeting already held is the record: nothing asked.
  const past = await page(false, true, { search: '?tab=archive', access: { people: controlRoster }, snapshot: { meetings: [{ date: '2020-01-06', startTime: '11:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [],
    slots: [{ id: 'held-1', meetingId: '2020-01-06', date: '2020-01-06', slotNumber: 1, revision: 3, presenterSlackId: 'U2', outcome: 'presented', origin: 'site' }] } });
  await submit(past, 'held-1', { presenterSlackId: 'U3', name: '' });
  assert.equal(past.confirms.length, 0);
  assert.equal(sentTo(past, 'groupRotaAssign').length, 1);
});

test('whoever doesn’t organise the rota has no presenter or removal controls; another rota’s organiser has them on theirs', async () => {
  const member = await controlPage([{ presenterSlackId: '' }, { presenterSlackId: 'U2' }], false);
  assert.doesNotMatch(member.body.innerHTML, /data-action="assign"|data-action="deleteSlot"/);
  const reading = await controlPage([{ presenterSlackId: '' }], true, READING);
  assert.match(reading.body.innerHTML, /data-action="assign" data-id="slot-1">Set presenter</);
});

test('someone put on a slot by name isn’t marked as an unresolved account', async () => {
  const p = await controlPage([{ presenterSlackId: '', legacyName: 'A Visitor' }, { presenterSlackId: 'UGONE' }, { presenterSlackId: '', legacyName: 'Old Member', legacyMemberId: 'm1' }]);
  const slot = n => p.body.innerHTML.split('<article class="rota-slot"')[n];
  assert.match(slot(1), /A Visitor/);
  assert.doesNotMatch(slot(1), /unresolved account/);
  assert.match(slot(2), /unresolved account/);
  assert.match(slot(3), /unresolved account/);
});

test('an organiser removes a slot of a meeting to come: asked first when someone is on it or it has a history', async () => {
  const p = await controlPage([{ presenterSlackId: 'U2' }, { presenterSlackId: '', revision: 0 }, { presenterSlackId: '', pendingActionId: 'offer-1' }, { presenterSlackId: '', revision: 2 }]);
  const html = p.body.innerHTML;
  assert.match(html, /data-action="deleteSlot" data-id="slot-1">Remove slot</);
  assert.match(html, /data-action="deleteSlot" data-id="slot-3" disabled title="A swap or an offer is pending">Remove slot</);
  // Untouched: gone at once, as before.
  await press(p, 'deleteSlot', 'slot-2');
  assert.equal(p.confirms.length, 0);
  assert.deepEqual(sentTo(p, 'groupRotaDeleteSlot'), [{ slotId: 'slot-2' }]);
  // Someone is on it: it says who loses their slot, and that nobody is told.
  await press(p, 'deleteSlot', 'slot-1');
  assert.equal(p.confirms.length, 1);
  assert.match(p.confirms[0].title, /^Remove slot 1 on /);
  assert.deepEqual(JSON.parse(JSON.stringify(p.confirms[0].effects)), ['Take Zed off the rota for that date, with their talk', { key: 'tell', text: 'Tell Zed they no longer present that day' }]);
  assert.deepEqual(sentTo(p, 'groupRotaDeleteSlot')[1], { slotId: 'slot-1' });
  // Open, but changed before: asked too.
  await press(p, 'deleteSlot', 'slot-4');
  assert.deepEqual(JSON.parse(JSON.stringify(p.confirms[1].effects)), ['Remove this slot from the rota']);
});

test('a slot of a meeting already held is removed only while untouched', async () => {
  const past = await page(false, true, { search: '?tab=archive', access: { people: controlRoster }, snapshot: { meetings: [{ date: '2020-01-06', startTime: '11:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [],
    slots: [{ id: 'held-1', meetingId: '2020-01-06', date: '2020-01-06', slotNumber: 1, revision: 3, presenterSlackId: 'U2', outcome: 'presented', origin: 'site' },
      { id: 'held-2', meetingId: '2020-01-06', date: '2020-01-06', slotNumber: 2, revision: 0, presenterSlackId: '', outcome: 'unconfirmed', origin: 'site' }] } });
  assert.doesNotMatch(past.body.innerHTML, /data-action="deleteSlot" data-id="held-1"/);
  assert.match(past.body.innerHTML, /data-action="deleteSlot" data-id="held-2"/);
  assert.match(past.body.innerHTML, /data-action="assign" data-id="held-1">Change presenter</);
});

test('a change made without telling is offered on its meeting, to tell them later', async () => {
  const meeting = { date: controlDay, startTime: '11:00', status: 'scheduled', origin: 'site',
    untold: { 1: { on: 'U3', off: 'U2' }, 2: { on: 'U2', off: '' }, 3: { on: '', off: 'U1' }, 4: { on: 'U4', off: '' } } };
  const slot = (n, presenterSlackId) => ({ id: 'slot-' + n, meetingId: controlDay, date: controlDay, slotNumber: n, revision: 2, outcome: 'unconfirmed', origin: 'site', presenterSlackId });
  // Slot 2's quietly-assigned presenter has since left it; slot 3's change was the organiser's own; slot 4's is still on it.
  const snapshot = { meetings: [meeting], members: [], seasons: [], slots: [slot(1, 'U3'), slot(2, ''), slot(3, ''), slot(4, 'U4')] };
  const p = await page(false, true, { access: { people: controlRoster }, snapshot });
  assert.match(p.body.innerHTML, /data-action="tellPending" data-date="2099-03-02">Tell 3 people of the changes</);
  p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? { disabled: false, dataset: { action: 'tellPending', date: controlDay }, closest: () => null } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(p.confirms[0].effects)).map(e => e.replace(/ on (Mon|Monday).*$/, '')), ['Tell Abe they present', 'Tell Zed they no longer present that day', 'Tell Left they present']);
  assert.deepEqual(sentTo(p, 'groupRotaTellAssigned'), [{ date: controlDay }]);
  // Nothing left untold, or not an organiser: no such button.
  const none = await controlPage([{ presenterSlackId: 'U2' }]);
  assert.doesNotMatch(none.body.innerHTML, /data-action="tellPending"/);
  const member = await page(false, false, { access: { people: controlRoster }, snapshot });
  assert.doesNotMatch(member.body.innerHTML, /data-action="tellPending"/);
});

test('a slot offered to you is answered on the rota: Accept and Decline on the slot and at the top', async () => {
  const slot = { id: 'slot-1', meetingId: controlDay, date: controlDay, slotNumber: 1, revision: 0, outcome: 'unconfirmed', origin: 'site', presenterSlackId: '', pendingActionId: 'offer-1' };
  const snapshot = { meetings: [{ date: controlDay, onDate: '2099-03-03', startTime: '11:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [], slots: [slot] };
  const mine = await page(false, false, { access: { people: controlRoster, offers: [{ id: 'offer-1', slotId: 'slot-1', mine: true }] }, snapshot });
  // At the top, by the day the meeting is on; and on the slot itself, in place of Claim slot.
  assert.match(mine.body.innerHTML, /<h2>Offered to you<\/h2><ul><li>Tuesday[^<]*2099, Slot 1 · <button[^>]*data-action="answerOffer" data-decision="accept" data-id="offer-1">Accept<\/button> · <button[^>]*data-decision="decline" data-id="offer-1">Decline</);
  assert.match(mine.body.innerHTML, /<p class="rota-offer">Offered to you\. <button[^>]*data-decision="accept"/);
  assert.doesNotMatch(mine.body.innerHTML, /data-action="claim"/);
  for (const decision of ['accept', 'decline']) {
    const p = await page(false, false, { access: { people: controlRoster, offers: [{ id: 'offer-1', slotId: 'slot-1', mine: true }] }, snapshot });
    p.handlers.click({ target: { closest: selector => selector === '[data-action]' ? { disabled: false, dataset: { action: 'answerOffer', id: 'offer-1', decision }, closest: () => null } : null } });
    await new Promise(resolve => setImmediate(resolve));
    // Their own answer: nobody is messaged, so nothing to confirm.
    assert.equal(p.confirms.length, 0);
    assert.deepEqual(sentTo(p, 'groupRotaAnswerOffer'), [{ id: 'offer-1', decision }]);
  }
  // Someone it isn't for sees an open slot held for another, with nothing to answer.
  const other = await page(false, false, { access: { people: controlRoster, offers: [] }, snapshot });
  assert.doesNotMatch(other.body.innerHTML, /Offered to|answerOffer/);
});

test('an organiser sees whom an offer awaits and what became of its Slack message', async () => {
  const slot = { id: 'slot-1', meetingId: controlDay, date: controlDay, slotNumber: 1, revision: 0, outcome: 'unconfirmed', origin: 'site', presenterSlackId: '', pendingActionId: 'offer-1' };
  const snapshot = { meetings: [{ date: controlDay, startTime: '11:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [], slots: [slot] };
  const said = { sent: /Offered to Zed, awaiting their answer: sent on Slack too\./, pilot: /awaiting their answer: in pilot, so the Slack message went to its testers only\./,
    site: /awaiting their answer: on BOLD\.OS only, as they have these Slack messages off\./, failed: /awaiting their answer: the Slack message failed, so it’s on BOLD\.OS only\./, uncertain: /the Slack message may not have arrived\./ };
  for (const state of Object.keys(said)) {
    const p = await page(false, true, { access: { people: controlRoster, offers: [{ id: 'offer-1', slotId: 'slot-1', mine: false, recipientSlackId: 'U2', notificationState: state }] }, snapshot });
    assert.match(p.body.innerHTML, said[state]);
    assert.match(p.body.innerHTML, /data-action="cancelOffer" data-pending="offer-1">Withdraw offer</);
    // It isn't theirs to answer.
    assert.doesNotMatch(p.body.innerHTML, /answerOffer|Offered to you/);
  }
  // Offered to the organiser themselves: theirs to answer like anyone's.
  const own = await page(false, true, { access: { people: controlRoster, offers: [{ id: 'offer-1', slotId: 'slot-1', mine: true, recipientSlackId: 'U1', notificationState: 'pilot' }] }, snapshot });
  assert.match(own.body.innerHTML, /<p class="rota-offer">Offered to you\. /);
});
