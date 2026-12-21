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
    rota: { style: {}, dataset: options.dataset || {} }, rotaPanel: panel, rotaAnnounceCopy: { innerHTML: '' },
  };
  const access = { admin, seriesHidden, seriesId: 'group-meetings-afb58e', eligible: true,
    registered: true, slackId: 'U1', people: options.people || [], swaps: [], ...(options.pool ? { pool: options.pool } : {}), ...(options.declines ? { declines: options.declines } : {}), ...(options.access || {}) };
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
      if (name === 'moveMeeting' || name === 'groupRotaDeleteMeeting' || name === 'groupRotaPool' || name === 'groupRotaAsk' || name === 'groupRotaShift' || name === 'groupRotaDraft' || name === 'groupRotaRecuse' || name === 'groupRotaAssign' || name === 'groupRotaDeleteSlot' || name === 'groupRotaTellAssigned' || name === 'groupRotaAnswerOffer' || name === 'groupRotaOfferShort') return { data: { ok: true } };
      throw Error('Unexpected callable: ' + name);
    } }) }),
  };
  const BOLD = {
    getAuth: () => ({}), getApp: () => ({}), escapeHtml: value => String(value || ''),
    onUser: fn => fn({ email: 'organiser@example.org' }),
    confirmAction: details => { confirms.push(details); return Promise.resolve(options.unticked ? { skip: options.unticked } : true); },
    confirmAlways: details => { confirms.push(details); return Promise.resolve(options.unticked ? { skip: options.unticked } : true); },
    switchTab: (_bar, _container, change) => change(),
    copyBoxHtml: text => '<div class="copy-box"><pre><code>' + text + '</code></pre></div>',
    visibleLevels: () => ['public', 'everyone', 'associate', 'internal'],
  };
  const BoldMarkdown = { render: value => '<p>' + BOLD.escapeHtml(value) + '</p>' };
  const file = (options.dataset && options.dataset.rota) || 'group-meetings.html';
  const location = { search: options.search || '', href: 'https://example.org/' + file + (options.search || ''), pathname: '/' + file };
  const history = { replaceState: (_state, _title, url) => { urls.push(url); } };
  // A form's fields, as a test gives them (`__fields` on the form).
  class FormData { constructor(form) { this.form = form; } entries() { return Object.entries(this.form.__fields || {}); } }
  vm.runInNewContext(script, { document, firebase, BOLD, BoldMarkdown, BoldRotas: require('../functions/rota-kinds'), URL, URLSearchParams, FormData,
    location, history, console, setTimeout });
  await new Promise(resolve => setImmediate(resolve));
  return { body, panel, handlers, tabHandlers, calls, confirms, urls, tabButtons, location, elements, asked };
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

// A paper rota's page (rota-kinds.js `paper`: the reading group): a slot is a paper.
const PAPER_PAGE = { ...READING, paper: 'true' };
const paperDay = '2099-03-02';
const paperSnapshot = slots => ({ meetings: [{ date: paperDay, startTime: '15:00', status: 'scheduled', origin: 'site' }], members: [], seasons: [],
  slots: slots.map((s, i) => ({ id: 'slot-' + (i + 1), meetingId: paperDay, date: paperDay, slotNumber: i + 1, revision: 1, outcome: 'unconfirmed', ...s })) });
const FULL = { topic: 'A paper title', paperUrl: 'https://example.org/paper', abstract: 'What it finds.', why: 'It bears on our work.' };

test('a paper rota shows each slot’s paper: its link, why it was chosen and its abstract', async () => {
  const p = await page(false, false, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U2', ...FULL }]) });
  const html = p.body.innerHTML;
  assert.match(html, /<p class="rota-topic">A paper title<\/p>/);
  assert.match(html, /<a data-rota-paper-link href="https:\/\/example\.org\/paper" target="_blank" rel="noopener">Paper /);
  assert.match(html, /<p class="rota-why">It bears on our work\.<\/p>/);
  assert.match(html, /<details class="rota-abstract"><summary>Abstract<\/summary><div class="md-desc"><p>What it finds\.<\/p><\/div><\/details>/);
  assert.doesNotMatch(html, /Slides|Project|data-action="edit"/);
});

test('someone else’s slot with no paper yet says so, and offers nothing to fill in', async () => {
  const p = await page(false, false, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U2' }]) });
  assert.match(p.body.innerHTML, /<p class="rota-topic">Paper to come<\/p>/);
  assert.doesNotMatch(p.body.innerHTML, /rota-why|rota-abstract|Add link|Add abstract|Topic to come/);
});

test('the presenter is asked for what’s missing of their paper, each opening its field', async () => {
  const p = await page(false, false, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U1' }]) });
  const html = p.body.innerHTML;
  for (const [field, label] of [['topic', 'Add paper title'], ['paperUrl', 'Add link'], ['why', 'Add why you chose it'], ['abstract', 'Add abstract']])
    assert.match(html, new RegExp('class="rota-field-button is-missing" data-action="edit" data-focus="' + field + '" data-id="slot-1" aria-label="' + label + '">' + label + '<'), field);
  assert.doesNotMatch(html, /Add slides|Add project|Add title</);
  // Once given, each is shown, and the presenter's own title and reason still open the form.
  const q = await page(false, false, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U1', ...FULL }]) });
  assert.match(q.body.innerHTML, /data-focus="topic" data-id="slot-1" aria-label="Edit title">A paper title</);
  assert.match(q.body.innerHTML, /data-focus="why" data-id="slot-1" aria-label="Edit reason">It bears on our work\.</);
  assert.doesNotMatch(q.body.innerHTML, /is-missing/);
});

test('a paper rota’s form asks for the paper: title, link, abstract and why, and no project or slides', async () => {
  const p = await page(false, false, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U1', ...FULL }]) });
  click(p, { action: 'edit', id: 'slot-1' });
  const form = p.panel.innerHTML;
  assert.match(form, /<h2>Edit paper<\/h2><form id="rotaForm" data-submit="Edit" data-id="slot-1"/);
  assert.match(form, /<input name="topic" maxlength="300" value="A paper title">/);
  assert.match(form, /<input name="paperUrl" type="url" maxlength="2000" value="https:\/\/example\.org\/paper"/);
  // The abstract is a Markdown field; neither it nor the reason takes @ tags, as both go into the announcement.
  assert.match(form, /<textarea name="abstract" class="md-field no-tags" maxlength="5000" rows="6">What it finds\.<\/textarea>/);
  assert.match(form, /<textarea name="why" class="no-tags rota-short" maxlength="600" rows="2" placeholder="1–2 sentences that explain why you like this paper">It bears on our work\.<\/textarea>/);
  assert.doesNotMatch(form, /name="projectId"|name="slidesUrl"|name="auditNote"/);
  // An organiser correcting someone else's gives a note, as for a talk.
  const o = await page(false, true, { dataset: PAPER_PAGE, snapshot: paperSnapshot([{ presenterSlackId: 'U2', ...FULL }]) });
  assert.match(o.body.innerHTML, /data-action="edit" data-id="slot-1">Edit paper</);
  click(o, { action: 'edit', id: 'slot-1' });
  assert.match(o.panel.innerHTML, /<h2>Edit paper<\/h2>.*name="auditNote" required/);
});

test('the group meetings’ slots and form are as they were, whatever a slot carries', async () => {
  // Even a slot that somehow had a paper's fields shows none of them here.
  const p = await page(false, false, { snapshot: paperSnapshot([{ presenterSlackId: 'U1', topic: 'A talk', ...{ paperUrl: FULL.paperUrl, abstract: 'x', why: 'y' } }, { presenterSlackId: 'U2' }]) });
  const html = p.body.innerHTML;
  assert.match(html, /data-focus="slidesUrl" data-id="slot-1" aria-label="Add slides">Add slides</);
  assert.match(html, /data-focus="projectId" data-id="slot-1" aria-label="Add project">Add project</);
  assert.match(html, /data-focus="topic" data-id="slot-1" aria-label="Edit title">A talk</);
  assert.match(html, /<p class="rota-topic">Topic to come<\/p>/);
  assert.doesNotMatch(html, /rota-why|rota-abstract|data-rota-paper-link|Paper/);
  click(p, { action: 'edit', id: 'slot-1' });
  assert.match(p.panel.innerHTML, /<h2>Edit talk<\/h2>.*<input name="topic" maxlength="140" value="A talk">.*name="projectId".*name="slidesUrl"/);
  assert.doesNotMatch(p.panel.innerHTML, /name="paperUrl"|name="abstract"|name="why"/);
});

// Where organisers set the presenters (rota-kinds.js `pool`, `ask`: the reading group).
const ASSIGN_PAGE = { ...PAPER_PAGE, pool: 'true', ask: 'true' };
const roster = [{ slackId: 'U1', name: 'Me' }, { slackId: 'U2', name: 'Zed' }, { slackId: 'U3', name: 'Abe' }];
// dataset null: the group meetings' page.
async function organiserPage(slots, admin = true, dataset = ASSIGN_PAGE) {
  return page(false, admin, { dataset, people: roster, snapshot: paperSnapshot(slots) });
}

test('an organiser of such a rota can set, change and move each slot’s presenter', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2', ...FULL }, {}, { legacyName: 'A Guest' }]);
  const html = p.body.innerHTML;
  assert.match(html, /data-action="assign" data-id="slot-1">Change presenter</);
  assert.match(html, /data-action="move" data-id="slot-1">Move presenter</);
  assert.match(html, /data-action="assign" data-id="slot-2">Set presenter</);
  assert.doesNotMatch(html, /data-action="move" data-id="slot-2"/, 'an open slot has nobody to move');
  // A guest by name is no unresolved account here.
  assert.match(html, /<p class="rota-person">A Guest<\/p>/);
  assert.match(html, /<a href="person\.html\?id=U2">Zed<\/a>/);
  assert.doesNotMatch(html, /unresolved account/);
});

test('whoever isn’t an organiser gets neither control; the group meetings’ organisers set presenters, and don’t move them', async () => {
  const slots = [{ presenterSlackId: 'U2', ...FULL }, {}, { legacyName: 'A Guest' }];
  assert.doesNotMatch((await organiserPage(slots, false)).body.innerHTML, /data-action="assign"|data-action="move"/);
  const group = (await organiserPage(slots, true, null)).body.innerHTML;
  assert.match(group, /data-action="assign" data-id="slot-1">Change presenter</);
  assert.doesNotMatch(group, /data-action="move"/);
  // A guest by name is no unresolved account on any rota; someone imported with an id that matches nobody is.
  assert.match(group, /<p class="rota-person">A Guest<\/p>/);
  const imported = (await organiserPage([{ legacyMemberId: 'old-1', legacyName: 'Old Member' }], true, null)).body.innerHTML;
  assert.match(imported, /Old Member <span class="rota-muted">\(unresolved account\)<\/span>/);
});

test('an organiser who presents keeps Decline on their own slot, with the organiser’s controls beside it', async () => {
  const html = (await organiserPage([{ presenterSlackId: 'U1', ...FULL }])).body.innerHTML;
  assert.match(html, /data-action="recuse" data-id="slot-1"/);
  assert.match(html, /data-action="assign" data-id="slot-1">Change presenter</);
});

test('a pending swap or offer greys both controls out, with why', async () => {
  const html = (await organiserPage([{ presenterSlackId: 'U2', pendingActionId: 'x' }])).body.innerHTML;
  assert.match(html, /data-action="assign" data-id="slot-1" disabled title="A change is already pending">/);
  assert.match(html, /data-action="move" data-id="slot-1" disabled title="A change is already pending">/);
});

test('Set presenter offers the roster by name, less whoever already presents that day, or a name', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2' }, {}]);
  click(p, { action: 'assign', id: 'slot-2' });
  assert.match(p.panel.innerHTML, /<form id="rotaForm" data-submit="Assign" data-id="slot-2"/);
  // Sorted by name; Zed (U2) presents that day already.
  assert.match(p.panel.innerHTML, /<select name="presenterSlackId"><option value="">Nobody<\/option><option value="U3">Abe<\/option><option value="U1">Me<\/option><\/select>/);
  assert.match(p.panel.innerHTML, /<input name="name" maxlength="120" value="">/);
  assert.match(p.panel.innerHTML, /A new presenter starts with no paper\./);
});

test('Move presenter lists the other slots, upcoming first, saying who has each', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2', ...FULL }, {}, { legacyName: 'A Guest' }, { slotType: 'discussion', topic: 'Talk' }, { presenterSlackId: 'U3', pendingActionId: 'x' }]);
  click(p, { action: 'move', id: 'slot-1' });
  const form = p.panel.innerHTML;
  assert.match(form, /<form id="rotaForm" data-submit="Move" data-id="slot-1"/);
  const options = [...form.matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g)].map(m => [m[1], m[2].split(' · ').slice(1).join(' · ')]);
  // Not itself, not a BOLD discussion, not a slot with a change pending.
  assert.deepEqual(options, [['slot-2', 'Slot 2 · Open'], ['slot-3', 'Slot 3 · A Guest']]);
  assert.match(form, /They take their paper with them\. Whoever has that slot takes this one\. Nobody is messaged\./);
});

test('the Add meeting form says a past date records a meeting already held, on such a rota only', async () => {
  const p = await organiserPage([]);
  click(p, { action: 'meeting' });
  assert.match(p.panel.innerHTML, /A past date records a meeting already held\./);
  const g = await organiserPage([], true, null);
  click(g, { action: 'meeting' });
  assert.doesNotMatch(g.panel.innerHTML, /already held/);
});

test('an organiser filling in someone’s paper may leave the note out', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2', ...FULL }]);
  click(p, { action: 'edit', id: 'slot-1' });
  assert.match(p.panel.innerHTML, /<label>Note \(optional\) <textarea name="auditNote" class="rota-short" maxlength="300"><\/textarea><\/label>/);
  assert.doesNotMatch(p.panel.innerHTML, /name="auditNote" required/);
});

// The presenter pool and pushing back a week, on a rota whose organisers set the presenters.
const tabTo = (p, name) => p.tabHandlers.click({ target: { closest: () => ({ dataset: { tab: name } }) } });
const poolCalls = p => p.calls.filter(c => c.name === 'groupRotaPool').map(c => plain(c.data));

test('whoever isn’t in the pool can put themselves forward, withdraw, and once in it leave', async () => {
  for (const [pool, button, sent] of [
    [{ member: false, nominated: false }, 'Nominate yourself to present', 'nominate'],
    [{ member: false, nominated: true }, 'Withdraw', 'withdraw'],
    [{ member: true, nominated: false }, 'Leave the presenter pool', 'leave'],
  ]) {
    const p = await page(false, false, { dataset: ASSIGN_PAGE, pool });
    tabTo(p, 'info');
    assert.match(p.body.innerHTML, new RegExp('data-action="pool" data-do="' + sent + '">' + button + '<'));
    assert.doesNotMatch(p.body.innerHTML, /Resume rota participation|Leave future registration/);
    click(p, { action: 'pool', do: sent });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(poolCalls(p), [{ rota: 'reading-group.html', action: sent }]);
  }
});

test('the group meetings’ Info tab keeps its own participation buttons', async () => {
  const p = await page(false, false);
  tabTo(p, 'info');
  assert.match(p.body.innerHTML, />Resume rota participation<\/button>.*>Leave future registration<\/button>/);
  assert.doesNotMatch(p.body.innerHTML, /Nominate yourself|data-action="pool"/);
});

test('organisers see the pool and the backlog of who put themselves forward, each with its controls', async () => {
  const pool = { member: false, nominated: false, members: ['U2', 'U3'], nominations: ['U1'], roles: ['Master student', 'PhD student'] };
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool });
  tabTo(p, 'organisers');
  const html = p.body.innerHTML;
  assert.match(html, /<h3>Put themselves forward \(1\)<\/h3><ul class="rota-pool-list"><li><span>Me<\/span> <button[^>]*data-do="accept" data-slack="U1">Add to pool<\/button> <button[^>]*data-do="dismiss" data-slack="U1">Dismiss</);
  // In the pool, by name: Abe (U3) before Zed (U2).
  assert.match(html, /<h3>In the pool \(2\)<\/h3><ul class="rota-pool-list"><li><span>Abe<\/span> <button[^>]*data-do="remove" data-slack="U3">Remove<\/button><\/li><li><span>Zed</);
  click(p, { action: 'pool', do: 'accept', slack: 'U1' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(poolCalls(p), [{ rota: 'reading-group.html', action: 'accept', slackId: 'U1' }]);
  // Adding: someone not in it yet, or everyone with a role, PhD students offered first.
  click(p, { action: 'poolAdd' });
  assert.match(p.panel.innerHTML, /<input type="hidden" name="action" value="add"><label>Who <select name="slackId" required><option value="U1">Me<\/option><\/select>/);
  click(p, { action: 'poolAddRole' });
  assert.match(p.panel.innerHTML, /name="action" value="addRole"><label>Role <select name="role" required><option value="Master student">Master student<\/option><option value="PhD student" selected>PhD student</);
});

test('the group meetings’ Organisers tab has no pool', async () => {
  const p = await page(false, true);
  tabTo(p, 'organisers');
  assert.doesNotMatch(p.body.innerHTML, /rota-pool|Presenter pool/);
});

test('pushing presenters back asks first, says what it does, then calls for that date', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2', ...FULL }]);
  assert.match(p.body.innerHTML, /data-action="shift" data-date="2099-03-02">Push presenters back a week</);
  click(p, { action: 'shift', date: paperDay });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 1);
  assert.match(p.confirms[0].title, /^Push presenters back a week from /);
  assert.match(p.confirms[0].effects.join(' | '), /a week later, with their paper, up to the first meeting with nobody on it \| This meeting’s slots open \| Nobody is messaged/);
  assert.deepEqual(plain(p.calls.find(c => c.name === 'groupRotaShift').data), { rota: 'reading-group.html', date: paperDay });
  // Greyed out with why when nobody presents; not there at all for the group meetings.
  assert.match((await organiserPage([{}])).body.innerHTML, /data-action="shift" data-date="2099-03-02" disabled title="Nobody presents at this meeting">/);
  assert.doesNotMatch((await organiserPage([{ presenterSlackId: 'U2' }], true, null)).body.innerHTML, /data-action="shift"/);
});

// Drawing a rota from the pool: drafts on the Organisers tab, marked on the rota.
const draftSnapshot = { members: [], seasons: [{ id: 'live', label: 'Now', publicationState: 'published' }, { id: 'draft-1', label: 'Spring', publicationState: 'draft' }],
  meetings: [{ date: '2099-03-02', seasonId: 'live', startTime: '15:00', status: 'scheduled' }, { date: '2099-04-06', seasonId: 'draft-1', startTime: '15:00', status: 'scheduled' }, { date: '2099-04-13', seasonId: 'draft-1', startTime: '15:00', status: 'scheduled' }],
  slots: [] };
const withPool = { member: false, nominated: false, members: ['U2'], nominations: [], roles: [] };
const draftCalls = p => p.calls.filter(c => c.name === 'groupRotaDraft').map(c => plain(c.data));

test('a draft’s meetings are marked for the organisers who see them; a published rota’s are not', async () => {
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot: draftSnapshot });
  const sections = p.body.innerHTML.split('<section class="rota-meeting');
  assert.doesNotMatch(sections.find(s => s.includes('id="date-2099-03-02"')), /Draft · organisers only/);
  assert.match(sections.find(s => s.includes('id="date-2099-04-06"')), /<span class="rota-meeting-eyebrow rota-draft-mark">Draft · organisers only<\/span>/);
});

test('organisers draw a rota from the pool: its name, first date and spare weeks', async () => {
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot: draftSnapshot });
  tabTo(p, 'organisers');
  assert.match(p.body.innerHTML, /data-action="draftNew">Draw a rota from the pool</);
  click(p, { action: 'draftNew' });
  assert.match(p.panel.innerHTML, /<form id="rotaForm" data-submit="Draft"><input type="hidden" name="action" value="draw">/);
  assert.match(p.panel.innerHTML, /name="label" required maxlength="120".*type="date" name="start" required.*type="number" name="spare" min="0" max="12" step="1" required value="1"/);
  // With nobody in the pool there is nothing to draw from: greyed out, with why.
  const empty = await page(false, true, { dataset: ASSIGN_PAGE, pool: { ...withPool, members: [] }, snapshot: draftSnapshot });
  tabTo(empty, 'organisers');
  assert.match(empty.body.innerHTML, /data-action="draftNew" disabled title="Nobody is in the presenter pool yet">/);
});

test('each draft is listed with its meetings, to draw again, publish or discard, each asking first', async () => {
  const open = async () => { const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot: draftSnapshot }); tabTo(p, 'organisers'); return p; };
  const p = await open();
  assert.match(p.body.innerHTML, /<h3>Drafts<\/h3><ul class="rota-pool-list"><li><span>Spring · 2 meetings from [^<]*2099<\/span> <button[^>]*data-action="draftAgain" data-season="draft-1">Draw again<\/button> <button[^>]*data-action="draftPublish" data-season="draft-1">Publish<\/button> <button[^>]*data-action="draftDiscard" data-season="draft-1">Discard</);
  assert.doesNotMatch(p.body.innerHTML, /data-season="live"/, 'a published rota is no draft');
  for (const [button, sent, title, effect] of [
    ['draftPublish', 'publish', 'Publish “Spring”?', /Show its 2 meetings and who presents at each to everyone who sees the reading group/],
    ['draftAgain', 'draw', 'Draw “Spring” again?', /Whatever you rearranged in this draft is lost/],
    ['draftDiscard', 'discard', 'Discard “Spring”?', /Remove this draft and its 2 meetings/],
  ]) {
    const q = await open();
    click(q, { action: button, season: 'draft-1' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(q.confirms.length, 1, button);
    assert.equal(q.confirms[0].title, title);
    assert.match(q.confirms[0].effects.join(' | '), effect);
    assert.deepEqual(draftCalls(q), [{ rota: 'reading-group.html', action: sent, seasonId: 'draft-1' }]);
  }
  // Publishing shows it to everyone: it always asks.
  const q = await open();
  click(q, { action: 'draftPublish', season: 'draft-1' });
  assert.equal(q.confirms[0].always, true);
});

test('the group meetings have no drafts to draw', async () => {
  const p = await page(false, true, { snapshot: draftSnapshot });
  assert.doesNotMatch(p.body.innerHTML, /Draft · organisers only/);
  tabTo(p, 'organisers');
  assert.doesNotMatch(p.body.innerHTML, /Draw a rota|data-action="draft/);
});

// What the reading group's rota sends: asked first, on the page.

test('declining says who reads the reason: the organisers there, nobody on the group meetings', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U1', ...FULL }], false);
  click(p, { action: 'recuse', id: 'slot-1' });
  assert.match(p.panel.innerHTML, /<label>Reason \(seen by the organisers\) <textarea name="reason" required/);
  const g = await organiserPage([{ presenterSlackId: 'U1', topic: 'A talk' }], false, null);
  click(g, { action: 'recuse', id: 'slot-1' });
  assert.match(g.panel.innerHTML, /<label>Reason \(private\) <textarea name="reason" required/);
});

test('publishing offers to tell the presenters, and can leave it for later', async () => {
  const open = async unticked => { const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot: draftSnapshot, unticked }); tabTo(p, 'organisers'); return p; };
  const p = await open();
  click(p, { action: 'draftPublish', season: 'draft-1' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(p.confirms[0].effects.find(e => e.key)), { key: 'tell', text: 'Send each presenter a Slack message with their date' });
  assert.deepEqual(draftCalls(p), [{ rota: 'reading-group.html', action: 'publish', seasonId: 'draft-1' }]);
  // The box unticked: published without the messages.
  const q = await open({ tell: true });
  click(q, { action: 'draftPublish', season: 'draft-1' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(draftCalls(q), [{ rota: 'reading-group.html', action: 'publish', seasonId: 'draft-1', tell: false }]);
});

test('a rota published without telling its presenters offers to, asking first', async () => {
  const snapshot = { ...draftSnapshot, seasons: [{ id: 'live', label: 'Now', publicationState: 'published', told: 'skipped' }, { id: 'old', label: 'Then', publicationState: 'published', told: 'sent' }] };
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot });
  tabTo(p, 'organisers');
  assert.match(p.body.innerHTML, /“Now” was published without telling its presenters\. <button[^>]*data-action="draftTell" data-season="live">Tell them</);
  assert.doesNotMatch(p.body.innerHTML, /“Then” was published/);
  click(p, { action: 'draftTell', season: 'live' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[0].always, true);
  assert.match(p.confirms[0].effects.join(' '), /Send each presenter still to come a Slack message with their date/);
  assert.deepEqual(draftCalls(p), [{ rota: 'reading-group.html', action: 'tell', seasonId: 'live' }]);
});

test('organisers read who declined and why; the group meetings’ organisers are shown none', async () => {
  const declines = [{ bySlackId: 'U2', date: '2099-03-02', slotNumber: 1, reason: 'Away that week', topic: 'A paper', at: 2 }];
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, declines });
  tabTo(p, 'organisers');
  assert.match(p.body.innerHTML, /<section class="rota-pool rota-declines" id="rota-declined"><h2>Declined<\/h2><ul class="rota-pool-list"><li><span><strong>Zed<\/strong> · <a href="reading-group\.html\?date=2099-03-02&(?:amp;)?slot=1">[^<]*2099<\/a> · A paper<br>Away that week<\/span><\/li>/);
  const none = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool });
  tabTo(none, 'organisers');
  assert.doesNotMatch(none.body.innerHTML, /rota-declines/);
  const g = await page(false, true, { declines });
  tabTo(g, 'organisers');
  assert.doesNotMatch(g.body.innerHTML, /rota-declines|Away that week/);
});

test('the Info tab says what BOLD.OS sends a presenter on its own, on a paper rota', async () => {
  const p = await page(false, false, { dataset: ASSIGN_PAGE, pool: { member: true, nominated: false } });
  tabTo(p, 'info');
  assert.match(p.body.innerHTML, /When a rota is published you’re told your date\. A week before your turn, on the Monday morning, BOLD\.OS asks you for your paper by that Friday, and reminds you at noon on the Wednesday and the Friday while it’s still missing\./);
  const g = await page(false, false);
  tabTo(g, 'info');
  assert.doesNotMatch(g.body.innerHTML, /asks you for your paper/);
});

test('declining on such a rota asks first, saying the organisers are told; the group meetings’ declines as before', async () => {
  const send = (p) => p.handlers.submit({ preventDefault() {}, target: { id: 'rotaForm', dataset: { submit: 'Recuse', id: 'slot-1' }, __fields: { reason: 'Away' } } });
  const p = await organiserPage([{ presenterSlackId: 'U1', ...FULL }], false);
  send(p);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 1);
  assert.ok(!p.confirms[0].always, 'one or two people hear of it: “Don’t ask me again” may skip it');
  assert.deepEqual(plain(p.confirms[0].effects), ['Open the slot and clear your paper from it', 'Tell the organisers the slot is open: they read your reason on the rota']);
  assert.deepEqual(plain(p.calls.find(c => c.name === 'groupRotaRecuse').data), { rota: 'reading-group.html', reason: 'Away', slotId: 'slot-1', revision: 1 });
  const g = await organiserPage([{ presenterSlackId: 'U1', topic: 'A talk' }], false, null);
  send(g);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(g.confirms.length, 0);
  assert.deepEqual(plain(g.calls.find(c => c.name === 'groupRotaRecuse').data), { reason: 'Away', slotId: 'slot-1', revision: 1 });
});

// The announcement an organiser drafts from a slot's paper, to post themselves.
test('a paper rota’s organiser drafts the session’s announcement from its paper, to change and copy', async () => {
  const p = await organiserPage([{ presenterSlackId: 'U2', ...FULL }]);
  assert.match(p.body.innerHTML, /data-action="announce" data-id="slot-1">Draft announcement</);
  click(p, { action: 'announce', id: 'slot-1' });
  const html = p.panel.innerHTML;
  // The session is far off in this test: "on Monday 2nd March".
  const text = '@channel on Monday 2nd March, Zed will present A paper title at the reading group. Zed says: “It bears on our work.”\n\nPaper: https://example.org/paper\n\nAbstract: What it finds.';
  assert.ok(html.includes('<textarea id="rotaAnnounce" class="no-tags rota-announce" rows="12">' + text + '</textarea>'), html);
  assert.ok(html.includes('<div id="rotaAnnounceCopy"><div class="copy-box"><pre><code>' + text + '</code></pre></div></div>'));
  assert.match(html, /Nothing is sent from here\. Copy it and post it in Slack yourself/);
  // What they type is what the copy box holds.
  p.handlers.input({ target: { id: 'rotaAnnounce', value: 'My own words' } });
  assert.equal(p.elements.rotaAnnounceCopy.innerHTML, '<div class="copy-box"><pre><code>My own words</code></pre></div>');
  // Drafting it calls nothing: no message, no save.
  assert.deepEqual(p.calls.map(c => c.name), ['groupRotaPage']);
  assert.equal(p.confirms.length, 0);
});

test('with no paper title yet the announcement is greyed out, with why; nobody else is offered it', async () => {
  const waiting = await organiserPage([{ presenterSlackId: 'U2' }]);
  assert.match(waiting.body.innerHTML, /data-action="announce" data-id="slot-1" disabled title="Its presenter hasn’t given the paper’s title yet">/);
  // Not on an open slot, not to someone who isn't an organiser, not on the group meetings.
  assert.doesNotMatch((await organiserPage([{}])).body.innerHTML, /data-action="announce"/);
  assert.doesNotMatch((await organiserPage([{ presenterSlackId: 'U2', ...FULL }], false)).body.innerHTML, /data-action="announce"/);
  assert.doesNotMatch((await organiserPage([{ presenterSlackId: 'U2', topic: 'A talk' }], true, null)).body.innerHTML, /data-action="announce"|Draft announcement/);
});

// Asking to present: where organisers set the presenters, an open slot is asked for, not claimed.
const askCalls = p => p.calls.filter(c => c.name === 'groupRotaAsk').map(c => plain(c.data));
const askPage = (admin, pool, slots = [{}]) => page(false, admin, { dataset: ASSIGN_PAGE, people: roster, pool: { member: false, nominated: false, asked: [], ...pool }, snapshot: paperSnapshot(slots.map(x => ({ revision: 0, ...x }))) });

test('an open slot of such a rota is asked for, after saying the organisers will be messaged', async () => {
  const p = await askPage(false, {});
  assert.match(p.body.innerHTML, /data-action="ask" data-id="slot-1">Ask to present</);
  assert.doesNotMatch(p.body.innerHTML, /Claim slot|data-action="claim"/);
  click(p, { action: 'ask', id: 'slot-1' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 1);
  assert.equal(p.confirms[0].go, 'Ask to present');
  assert.deepEqual(plain(p.confirms[0].effects), ['Send the organisers of the reading group a Slack message asking them to approve or decline']);
  assert.deepEqual(askCalls(p), [{ rota: 'reading-group.html', action: 'ask', slotId: 'slot-1' }]);
});

test('whoever asked sees that they have, and withdraws without a question: it tells nobody', async () => {
  const p = await askPage(false, { asked: ['slot-1'] });
  assert.match(p.body.innerHTML, /You’ve asked to present\. The organisers will answer\.<\/span> <button[^>]*data-action="askWithdraw" data-id="slot-1">Withdraw</);
  assert.doesNotMatch(p.body.innerHTML, /data-action="ask" /);
  click(p, { action: 'askWithdraw', id: 'slot-1' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms.length, 0);
  assert.deepEqual(askCalls(p), [{ rota: 'reading-group.html', action: 'withdraw', slotId: 'slot-1' }]);
});

test('someone already presenting that day, or a session already held, has nothing to ask for', async () => {
  const twice = await askPage(false, {}, [{}, { presenterSlackId: 'U1' }]);
  assert.match(twice.body.innerHTML, /data-action="ask" data-id="slot-1" disabled title="You already present at this meeting"/);
  const held = await page(false, false, { dataset: ASSIGN_PAGE, people: roster, pool: { member: false, nominated: false, asked: [] },
    snapshot: { meetings: [{ date: '2020-01-06', startTime: '15:00', status: 'scheduled' }], members: [], seasons: [], slots: [{ id: 'old', meetingId: '2020-01-06', date: '2020-01-06', slotNumber: 1, revision: 0 }] } });
  tabTo(held, 'archive');
  assert.doesNotMatch(held.body.innerHTML, /Ask to present|Claim slot/);
});

test('organisers see who asks, on the slot and on the Organisers tab, and approve or decline after saying who is messaged', async () => {
  const asks = [{ slotId: 'slot-1', slackId: 'U2', at: 1 }, { slotId: 'slot-1', slackId: 'U3', at: 2 }];
  const p = await askPage(true, { members: [], nominations: [], roles: [], asks });
  // On the slot: each, oldest first, with the two answers; the organiser isn't offered to ask.
  assert.match(p.body.innerHTML, /<p class="rota-ask"><span>Zed asks to present<\/span> <button[^>]*data-action="askDecide" data-do="approve" data-id="slot-1" data-slack="U2">Approve<\/button> <button[^>]*data-do="decline" data-id="slot-1" data-slack="U2">Decline<\/button><\/p><p class="rota-ask"><span>Abe asks to present/);
  assert.doesNotMatch(p.body.innerHTML, /data-action="ask" /);
  click(p, { action: 'askDecide', do: 'approve', id: 'slot-1', slack: 'U2' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[0].go, 'Approve');
  assert.deepEqual(plain(p.confirms[0].effects), ['Put Zed on the slot, and in the presenter pool', 'Send Zed a Slack message that they present', 'Send the other person who asked for this date a Slack message that someone else presents']);
  click(p, { action: 'askDecide', do: 'decline', id: 'slot-1', slack: 'U3' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[1].go, 'Decline');
  assert.deepEqual(plain(p.confirms[1].effects), ['Send Abe a Slack message that their request wasn’t taken up']);
  assert.deepEqual(askCalls(p), [{ rota: 'reading-group.html', action: 'approve', slotId: 'slot-1', slackId: 'U2' }, { rota: 'reading-group.html', action: 'decline', slotId: 'slot-1', slackId: 'U3' }]);
  // The Organisers tab lists them all with their dates.
  tabTo(p, 'organisers');
  assert.match(p.body.innerHTML, /<h3>Asked to present \(2\)<\/h3><ul class="rota-pool-list"><li><span>Zed · [^<]+<\/span> <button[^>]*data-action="askDecide" data-do="approve"/);
});

test('the group meetings’ open slots are claimed as before: nothing to ask for', async () => {
  const p = await organiserPage([{}], false, null);
  assert.match(p.body.innerHTML, /data-action="claim"/);
  assert.doesNotMatch(p.body.innerHTML, /Ask to present|data-action="ask/);
});

test('a session with one slot, where organisers set the presenters, has no "Slot 1" heading; with two, or on the group meetings, it has', async () => {
  assert.doesNotMatch((await organiserPage([{ presenterSlackId: 'U2', ...FULL }])).body.innerHTML, /<h3>Slot 1<\/h3>/);
  assert.match((await organiserPage([{ presenterSlackId: 'U2' }, {}])).body.innerHTML, /<h3>Slot 1<\/h3>.*<h3>Slot 2<\/h3>/s);
  assert.match((await organiserPage([{ presenterSlackId: 'U2', topic: 'A talk' }], false, null)).body.innerHTML, /<h3>Slot 1<\/h3>/);
});

test('the Info tab lists who is in the pool, by name, to everyone; their own nomination as pending, nobody else’s', async () => {
  const seen = async pool => { const p = await page(false, false, { dataset: ASSIGN_PAGE, people: roster, pool: { asked: [], ...pool } }); tabTo(p, 'info'); return p.body.innerHTML; };
  // Abe (U3) before Zed (U2); the viewer (U1, Me) put themself forward: last, pending.
  const pending = await seen({ member: false, nominated: true, members: ['U2', 'U3'] });
  assert.match(pending, /<h3 class="rota-pool-title">In the presenter pool \(2\)<\/h3><ul class="rota-pool-list"><li><span>Abe<\/span><\/li><li><span>Zed<\/span><\/li><li><span>Me<\/span> <em class="rota-muted">pending<\/em><\/li><\/ul>/);
  assert.match(pending, /pending until the organisers add you to the pool/);
  // In it: listed with the others, nothing pending. An empty pool says so.
  const member = await seen({ member: true, nominated: false, members: ['U1', 'U2'] });
  assert.match(member, /In the presenter pool \(2\)<\/h3><ul class="rota-pool-list"><li><span>Me<\/span><\/li><li><span>Zed<\/span><\/li><\/ul>/);
  assert.doesNotMatch(member, /pending/);
  assert.match(await seen({ member: false, nominated: false, members: [] }), /In the presenter pool \(0\)<\/h3><p>Nobody yet\.<\/p>/);
  // The group meetings' Info tab has no such list.
  const group = await page(false, false, {}); tabTo(group, 'info');
  assert.doesNotMatch(group.body.innerHTML, /rota-pool-title|In the presenter pool/);
});

test('where organisers set the presenters, a presenter who isn’t BOLD-internal can ask to swap, and isn’t told only BOLD-internal present', async () => {
  const snapshot = { meetings: [{ date: '2099-02-02', startTime: '16:00', status: 'scheduled' }, { date: '2099-02-09', startTime: '16:00', status: 'scheduled' }], seasons: [], members: [],
    slots: [{ id: 'mine', meetingId: '2099-02-02', slotNumber: 1, presenterSlackId: 'U1', revision: 0 }, { id: 'theirs', meetingId: '2099-02-09', slotNumber: 1, presenterSlackId: 'U2', revision: 0 }] };
  const associate = { eligible: false, registered: false, reason: '' };
  const p = await page(false, false, { dataset: ASSIGN_PAGE, people: roster, snapshot, access: associate });
  assert.match(p.body.innerHTML, /data-action="swap" data-id="theirs"/);
  assert.doesNotMatch(p.body.innerHTML, /data-action="swap" data-id="theirs"[^>]*disabled/);
  assert.doesNotMatch(p.body.innerHTML, /BOLD-internal members and above can present/);
  // The group meetings, as before: only BOLD-internal members present and swap there.
  const g = await page(false, false, { people: roster, snapshot, access: { ...associate, reason: 'Only BOLD-internal members and above can present' } });
  assert.match(g.body.innerHTML, /data-action="swap" data-id="theirs"[^>]*disabled/);
  assert.match(g.body.innerHTML, /BOLD-internal members and above can present/);
});

test('setting a presenter sends the field just filled in, not also the one the form opened with', async () => {
  const sent = async (slot, fields) => {
    const p = await organiserPage([slot]);
    p.handlers.submit({ preventDefault() {}, target: { id: 'rotaForm', dataset: { submit: 'Assign', id: 'slot-1' }, __fields: fields } });
    await new Promise(resolve => setImmediate(resolve));
    const { presenterSlackId, name } = plain(p.calls.find(c => c.name === 'groupRotaAssign').data);
    return [presenterSlackId, name];
  };
  // Someone from the roster presents: a name typed in replaces them.
  assert.deepEqual(await sent({ presenterSlackId: 'U2' }, { presenterSlackId: 'U2', name: 'A Visitor' }), ['', 'A Visitor']);
  // Someone from outside presents: a person chosen from the roster replaces them.
  assert.deepEqual(await sent({ presenterSlackId: '', legacyName: 'A Visitor' }, { presenterSlackId: 'U3', name: 'A Visitor' }), ['U3', '']);
  // One field only: sent as given.
  assert.deepEqual(await sent({ presenterSlackId: 'U2' }, { presenterSlackId: 'U3', name: '' }), ['U3', '']);
  assert.deepEqual(await sent({ presenterSlackId: '', legacyName: 'A Visitor' }, { presenterSlackId: '', name: 'Another Visitor' }), ['', 'Another Visitor']);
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

test('a rota still a draft takes no swap and no offer: both are greyed out, with why', async () => {
  const season = publicationState => [{ id: 'season-1', label: 'Next term', publicationState }];
  const snapshot = publicationState => ({ seasons: season(publicationState), members: [],
    meetings: [{ date: '2099-03-02', seasonId: 'season-1', startTime: '15:00', status: 'scheduled', origin: 'site' }, { date: '2099-03-09', seasonId: 'season-1', startTime: '15:00', status: 'scheduled', origin: 'site' }],
    slots: [{ id: 'mine', meetingId: '2099-03-02', date: '2099-03-02', slotNumber: 1, revision: 1, outcome: 'unconfirmed', presenterSlackId: 'U1' },
      { id: 'theirs', meetingId: '2099-03-09', date: '2099-03-09', slotNumber: 1, revision: 1, outcome: 'unconfirmed', presenterSlackId: 'U2' },
      { id: 'open', meetingId: '2099-03-09', date: '2099-03-09', slotNumber: 2, revision: 0, outcome: 'unconfirmed', origin: 'site', presenterSlackId: '' }] });
  const drafted = (await page(false, true, { dataset: ASSIGN_PAGE, people: roster, snapshot: snapshot('draft') })).body.innerHTML;
  assert.match(drafted, /data-rota-hint="Request Swap · This rota is still a draft: swaps open once it is published"[^>]*><button type="button" class="rota-swap-trigger" data-action="swap" data-id="theirs" aria-label="Request swap" disabled>/);
  assert.match(drafted, /data-action="offer" data-id="open" disabled title="This rota is still a draft: set its presenters yourself, or publish it first">Offer slot</);
  // Setting its presenters is how a draft is settled: that stays.
  assert.match(drafted, /data-action="assign" data-id="open">Set presenter</);
  // Published, both open.
  const live = (await page(false, true, { dataset: ASSIGN_PAGE, people: roster, snapshot: snapshot('published') })).body.innerHTML;
  assert.match(live, /data-rota-hint="Request Swap"><button type="button" class="rota-swap-trigger" data-action="swap" data-id="theirs" aria-label="Request swap">/);
  assert.match(live, /data-action="offer" data-id="open">Offer slot</);
});

test('the address a decline’s message gives opens the Organisers tab at the Declined list', async () => {
  const declines = [{ bySlackId: 'U2', date: '2099-03-02', slotNumber: 1, reason: 'Away that week', topic: 'A paper', at: 2 }];
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, declines, search: '?tab=organisers&show=declined' });
  assert.match(p.body.innerHTML, /id="rota-declined"><h2>Declined<\/h2>.*Away that week/);
  // Someone who isn't an organiser, following the same address, is given no reasons and lands on the meetings.
  const member = await page(false, false, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, search: '?tab=organisers&show=declined' });
  assert.doesNotMatch(member.body.innerHTML, /rota-declined|Away that week/);
});

test('a published rota says whom it couldn’t tell, and tries only them again, asking first', async () => {
  const snapshot = { ...draftSnapshot, seasons: [{ id: 'live', label: 'Now', publicationState: 'published', told: 'failed', toldFailed: ['U2'] },
    { id: 'cut', label: 'Cut short', publicationState: 'published', told: 'sending' }, { id: 'old', label: 'Then', publicationState: 'published', told: 'sent', toldFailed: [] }] };
  const p = await page(false, true, { dataset: ASSIGN_PAGE, people: roster, pool: withPool, snapshot });
  tabTo(p, 'organisers');
  assert.match(p.body.innerHTML, /1 presenter of “Now” couldn’t be told: [^<.]+\. <button[^>]*data-action="draftTell" data-season="live">Try again</);
  assert.match(p.body.innerHTML, /Telling the presenters of “Cut short” didn’t finish\. <button[^>]*data-action="draftTell" data-season="cut">Try again</);
  assert.doesNotMatch(p.body.innerHTML, /“Then”/);
  click(p, { action: 'draftTell', season: 'live' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.confirms[0].always, true);
  assert.match(p.confirms[0].effects.join(' '), /each presenter still to come who hasn’t been told\. Whoever was told already gets nothing more/);
  assert.deepEqual(draftCalls(p), [{ rota: 'reading-group.html', action: 'tell', seasonId: 'live' }]);
});

// ---------- the two switches apart (rota-kinds.js `pool`, `ask`) ----------
test('a rota with its own pool whose slots aren’t asked for: whoever is in the pool claims, and its organisers still draw it', async () => {
  const POOL_ONLY = { ...PAPER_PAGE, pool: 'true' }, open = paperSnapshot([{ revision: 0 }]);
  const outside = await page(false, false, { dataset: POOL_ONLY, people: roster, pool: { member: false, nominated: false, asked: [], members: [] }, snapshot: open });
  assert.match(outside.body.innerHTML, /data-action="claim" data-id="slot-1"[^>]*Only presenters in the pool can claim a slot[^>]*>Claim slot</);
  assert.doesNotMatch(outside.body.innerHTML, /Ask to present/);
  const inside = await page(false, false, { dataset: POOL_ONLY, people: roster, pool: { member: true, nominated: false, asked: [], members: ['U1'] }, snapshot: open });
  assert.match(inside.body.innerHTML, /data-action="claim" data-id="slot-1">Claim slot</);
  const organiser = await page(false, true, { dataset: POOL_ONLY, people: roster, pool: withPool, snapshot: draftSnapshot });
  tabTo(organiser, 'organisers');
  assert.match(organiser.body.innerHTML, /<h2>Draw a rota<\/h2>/);
});

test('a rota whose slots are asked for with no pool of its own: no pool or draw, and its organisers still read who declined', async () => {
  const ASK_ONLY = { ...PAPER_PAGE, ask: 'true' };
  const p = await page(false, false, { dataset: ASK_ONLY, people: roster, pool: { member: false, nominated: false, asked: [], members: [] }, snapshot: paperSnapshot([{ revision: 0 }]) });
  assert.match(p.body.innerHTML, /data-action="ask" data-id="slot-1"/);
  assert.doesNotMatch(p.body.innerHTML, /data-action="claim"/);
  const declines = [{ bySlackId: 'U2', date: '2099-03-02', slotNumber: 1, reason: 'Away that week', topic: '', at: 2 }];
  const organiser = await page(false, true, { dataset: ASK_ONLY, people: roster, pool: { asks: [], nominations: [], members: [] }, declines, snapshot: paperSnapshot([{ presenterSlackId: 'U2', ...FULL }]) });
  assert.doesNotMatch(organiser.body.innerHTML, /data-action="move"/, 'moving a presenter comes with the pool');
  tabTo(organiser, 'organisers');
  assert.doesNotMatch(organiser.body.innerHTML, /Draw a rota|data-action="pool/);
  assert.match(organiser.body.innerHTML, /id="rota-declined">.*Away that week/);
});
