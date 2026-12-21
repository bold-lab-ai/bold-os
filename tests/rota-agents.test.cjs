// Search and the agents' rota tools over several rotas (functions/rota-kinds.js): each rota its own
// section and its own calls, the group meetings' as they were.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Rotas = require('../functions/rota-kinds');

const source = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const GROUP = 'group-meetings.html', READING = 'reading-group.html';

// ---------- what Search finds in a rota ----------
const slot = { presenterSlackId: 'U1', topic: 'A topic', format: 'talk', date: '2026-01-12', meetingId: '2026-01-12', slotNumber: 2 };

test('the group meetings’ search results are worded and linked as before', () => {
  const items = Rotas.searchItems(GROUP, '', [{ label: 'Spring' }, { label: 'Summer' }, {}], [slot], { U1: 'Test Person' });
  assert.deepEqual(items, [
    { title: 'Group meetings', label: 'Rota', text: 'Spring Summer ', href: 'group-meetings.html' },
    { title: 'A topic', label: 'Group meeting · 2026-01-12 · Slot 2', text: 'Test Person A topic talk', href: 'group-meetings.html?date=2026-01-12&slot=2' },
  ]);
});

test('another rota’s results carry its own name and page', () => {
  const items = Rotas.searchItems(READING, 'Papers', [], [slot], { U1: 'Test Person' });
  assert.equal(items[0].title, 'Papers');
  assert.equal(items[0].href, READING);
  assert.equal(items[1].label, 'Reading group · 2026-01-12 · Slot 2');
  assert.equal(items[1].href, 'reading-group.html?date=2026-01-12&slot=2');
});

test('a slot with no topic is found by its presenter, a legacy name or as open; its meeting’s id stands in for a date', () => {
  const of = (s) => Rotas.searchItems(GROUP, '', [], [{ meetingId: '2026-02-02', slotNumber: 1, ...s }], { U1: 'Test Person' })[1];
  assert.equal(of({ presenterSlackId: 'U1' }).title, 'Test Person');
  assert.equal(of({ legacyName: 'Old Name' }).title, 'Old Name');
  assert.equal(of({}).title, 'Open slot');
  assert.equal(of({}).href, 'group-meetings.html?date=2026-02-02&slot=1');
  assert.deepEqual(Rotas.searchItems('nothing.html', '', [], [slot], {}), []);
});

test('each rota has its own section in Search; the group meetings’ keeps its key', () => {
  assert.equal(Rotas.rotaOf(GROUP).search, 'rota');
  const keys = Rotas.all.map((r) => r.search);
  assert.equal(new Set(keys).size, keys.length);
  keys.forEach((k) => assert.match(k, /^[a-z][a-z-]*$/));
});

// ---------- the search box's sections ----------
function searchBox(page){
  const sandbox = { BOLD: { escapeHtml: String, onUser(){}, authHint(){ return null; } }, BoldCollections: { all: [] }, BoldRotas: Rotas, URLSearchParams,
    location: { pathname: '/bold-os/' + page, search: '' }, document: { readyState: 'loading', addEventListener(){}, querySelectorAll(){ return []; } } };
  sandbox.window = sandbox;
  vm.runInNewContext(source('src/assets/js/search-box.js'), sandbox);
  return sandbox.BoldSearch;
}

test('the search box offers each rota’s section, on its own page', () => {
  const box = searchBox('index.html'), keys = Array.from(box.SCOPES, (s) => s.key);   // Array.from: the page's arrays are another realm's
  assert.deepEqual(keys.slice(keys.indexOf('events'), keys.indexOf('projects') + 1), ['events', 'rota', 'reading-group', 'projects']);
  assert.equal(box.scope('rota').label, 'Group meetings');
  assert.equal(box.scope('reading-group').label, 'Reading group');
  const here = (page) => Array.from(box.SCOPES).filter((s) => s.pages.test(page)).map((s) => s.key);
  assert.deepEqual(here(GROUP), ['rota']);
  assert.deepEqual(here(READING), ['reading-group']);
  assert.deepEqual({ ...box.parse('in:reading-group attention') }, { q: 'attention', in: 'reading-group' });
});

test('the search page loads each rota through its own call', () => {
  const page = source('src/assets/js/pages/search.js');
  assert.match(page, /LOAD\[rota\.search\] = function/);
  assert.match(page, /httpsCallable\('groupRotaSnapshot'\)\(rota\.first \? \{\} : \{ rota: rota\.page \}\)/);
  assert.match(page, /BoldRotas\.searchItems\(rota\.page/);
});

// ---------- the agents' tools ----------
// The action module with stand-ins: what it would call (act) and what the lab holds (lab).
function tools(data, opts){
  const calls = [], o = opts || {};
  const httpError = (status, message) => Object.assign(new Error(message), { status });
  const lab = { rotaSeasons: async () => data.seasons || [], rotaMeetings: async () => data.meetings || [], rotaSlots: async () => data.slots || [],
    people: async () => data.people || [], series: async () => data.series || [] };
  const actions = require('../functions/api-actions.js')({ db: {}, admin: {}, logger: { warn(){}, error(){}, info(){} }, httpError, lab,
    act: async (who, name, payload) => { calls.push({ name, payload }); if (name === 'groupRotaAccess' && o.accessFails) throw new Error('unavailable');
      return name === 'groupRotaAccess' ? { seriesId: 'the-' + (payload.rota || 'first'), ...(o.access || {}) } : { ok: true }; },
    url: (p) => 'https://site.test/' + p, isFullWrite: async () => !!o.full, seesEvent: async () => o.sees !== false, SITE_URL: 'https://site.test/' });
  const tool = (name) => actions.READ.concat(actions.WRITE).find((t) => t.name === name);
  return { calls, tool };
}
const who = { email: 'someone@site.test' };
const LAB = {
  series: [{ _id: 'gm', page: GROUP, meeting: { time: '11:00' } }, { _id: 'rg', page: READING, meeting: { time: '15:00' } }],
  // The group meetings' season carries no series, as those from before; the reading group's names its own.
  seasons: [{ _id: 's1', label: 'Group season', publicationState: 'published' }, { _id: 'r1', series: 'rg', label: 'Reading season', publicationState: 'published' },
    { _id: 'r2', series: 'rg', label: 'Reading draft', publicationState: 'draft' }],
  meetings: [{ _id: 'gm-2026-01-12', series: 'gm', seasonId: 's1', date: '2026-01-12' }, { _id: 'rg-2026-01-12', series: 'rg', seasonId: 'r1', date: '2026-01-12' },
    { _id: 'rg-2026-01-19', series: 'rg', seasonId: 'r2', date: '2026-01-19' }],
  slots: [{ _id: '2026-01-12-slot-1', seriesId: 'gm', meetingId: '2026-01-12', date: '2026-01-12', slotNumber: 1, presenterSlackId: 'U1', topic: 'Group talk' },
    { _id: 'rg-2026-01-12-slot-1', seriesId: 'rg', meetingId: '2026-01-12', date: '2026-01-12', slotNumber: 1, presenterSlackId: 'U2', topic: 'A paper' },
    { _id: 'rg-2026-01-19-slot-1', seriesId: 'rg', meetingId: '2026-01-19', date: '2026-01-19', slotNumber: 1 }],
  people: [{ _id: 'a', slackId: 'U1', name: 'Person One' }, { _id: 'b', slackId: 'U2', name: 'Person Two' }],
};

test('list_group_rota with no rota is the group meetings’ alone, though another rota meets the same day', async () => {
  const out = await tools(LAB).tool('list_group_rota').run(who, {});
  assert.equal(out.url, 'https://site.test/group-meetings.html');
  assert.deepEqual(out.seasons.map((s) => s.label), ['Group season']);
  assert.deepEqual(out.meetings.map((m) => m.url), ['https://site.test/group-meetings.html?date=2026-01-12']);
  assert.deepEqual(out.slots.map((s) => [s.id, s.presenter, s.topic, s.url]), [['2026-01-12-slot-1', 'Person One', 'Group talk', 'https://site.test/group-meetings.html?date=2026-01-12&slot=1']]);
});

test('list_group_rota for the reading group lists its published season only, with its own links', async () => {
  const out = await tools(LAB).tool('list_group_rota').run(who, { rota: READING });
  assert.equal(out.url, 'https://site.test/reading-group.html');
  assert.deepEqual(out.seasons.map((s) => s.label), ['Reading season']);
  assert.deepEqual(out.meetings.map((m) => [m.date, m.start_time]), [['2026-01-12', '15:00']]);
  assert.deepEqual(out.slots.map((s) => [s.id, s.presenter, s.url]), [['rg-2026-01-12-slot-1', 'Person Two', 'https://site.test/reading-group.html?date=2026-01-12&slot=1']]);
});

test('a PI or admin sees a rota’s draft season too, and never another rota’s', async () => {
  const out = await tools(LAB, { full: true }).tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(out.seasons.map((s) => s.label), ['Reading season', 'Reading draft']);
  assert.deepEqual(out.slots.map((s) => s.id), ['rg-2026-01-12-slot-1', 'rg-2026-01-19-slot-1']);
});

test('a rota with no series, or a hidden one, lists nothing', async () => {
  const none = await tools({ ...LAB, series: [LAB.series[0]] }).tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(none, { url: 'https://site.test/reading-group.html', seasons: [], meetings: [], slots: [] });
  const hidden = await tools({ ...LAB, series: [LAB.series[0], { ...LAB.series[1], hidden: true }] }).tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(hidden.slots, []);
});

test('group_rota calls the group meetings’ callables exactly as before when no rota is named', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { action: 'edit', slotId: '2026-01-12-slot-1', revision: 3, topic: 'New', ignored: 'x' });
  await t.tool('group_rota').run(who, { action: 'claim', slotId: 's', rota: GROUP });
  await t.tool('group_rota').run(who, { action: 'skip_meeting', date: '2026-01-12' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaEdit', payload: { slotId: '2026-01-12-slot-1', revision: 3, topic: 'New' } },
    { name: 'groupRotaClaim', payload: { slotId: 's' } },
    { name: 'groupRotaAccess', payload: {} },
    { name: 'moveMeeting', payload: { kind: 'series', id: 'the-first', scope: 'once', date: '2026-01-12', to: { cancelled: true } } },
  ]);
});

test('group_rota assign puts someone on a slot through the page’s callable, on whichever rota', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { action: 'assign', slotId: 's', revision: 2, presenterSlackId: 'U2' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'assign', slotId: 'r', revision: 0, name: 'A Visitor' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaAssign', payload: { slotId: 's', revision: 2, presenterSlackId: 'U2' } },
    { name: 'groupRotaAssign', payload: { slotId: 'r', revision: 0, name: 'A Visitor', rota: READING } },
  ]);
});

test('group_rota tells later whom a quiet change left untold, and leaves a message out when asked', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { action: 'assign', slotId: 's', revision: 2, presenterSlackId: 'U2', tell: false });
  await t.tool('group_rota').run(who, { action: 'delete_slot', slotId: 's', tell: false });
  await t.tool('group_rota').run(who, { rota: READING, action: 'tell_assigned', date: '2099-03-02' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaAssign', payload: { slotId: 's', revision: 2, presenterSlackId: 'U2', tell: false } },
    { name: 'groupRotaDeleteSlot', payload: { slotId: 's', tell: false } },
    { name: 'groupRotaTellAssigned', payload: { date: '2099-03-02', rota: READING } },
  ]);
});

test('group_rota answers a slot offered to its person, through the page’s callable', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { action: 'answer_offer', id: 'offer-1', decision: 'accept' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'answer_offer', id: 'offer-2', decision: 'decline' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaAnswerOffer', payload: { id: 'offer-1', decision: 'accept' } },
    { name: 'groupRotaAnswerOffer', payload: { id: 'offer-2', decision: 'decline', rota: READING } },
  ]);
});

test('group_rota for the reading group names it in every call, and skips its own series', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'recuse', slotId: 'rg-2026-01-12-slot-1', revision: 1, reason: 'Away' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'register' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'skip_meeting', date: '2026-01-12' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaRecuse', payload: { slotId: 'rg-2026-01-12-slot-1', revision: 1, reason: 'Away', rota: READING } },
    { name: 'groupRotaRegister', payload: { rota: READING } },
    { name: 'groupRotaAccess', payload: { rota: READING } },
    { name: 'moveMeeting', payload: { kind: 'series', id: 'the-' + READING, scope: 'once', date: '2026-01-12', to: { cancelled: true } } },
  ]);
});

test('a rota that doesn’t exist is refused, by both tools, before anything is called', async () => {
  const t = tools(LAB);
  await assert.rejects(t.tool('group_rota').run(who, { rota: 'other.html', action: 'register' }), /No rota called other\.html/);
  await assert.rejects(t.tool('list_group_rota').run(who, { rota: 'other.html' }), /No rota called other\.html/);
  assert.deepEqual(t.calls, []);
});

test('both tools say which rotas there are', () => {
  const t = tools(LAB);
  ['group_rota', 'list_group_rota'].forEach((name) => {
    const tool = t.tool(name);
    assert.deepEqual(tool.inputSchema.properties.rota.enum, [GROUP, READING]);
    assert.match(tool.description, /the reading group \(rota: reading-group\.html\)/);
    assert.ok(!(tool.inputSchema.required || []).includes('rota'));
  });
});

test('the agents’ search has each rota’s section, scoped to its own series', () => {
  const api = source('functions/api.js');
  assert.match(api, /'events'\]\.concat\(Rotas\.all\.map\(\(r\) => r\.search\)/);
  assert.match(api, /Rotas\.ownsSeason\(rota\.page, series\._id, s\)/);
  assert.match(api, /m\.series === series\._id && published\.has\(m\.seasonId\)/);
  assert.match(api, /s\.seriesId === series\._id && dates\.has\(s\.meetingId\)/);
  assert.match(api, /item\(rota\.search, x\.title, x\.label, x\.text, x\.href\)/);
});

test('the agents read and give a paper on a paper rota, and never on the group meetings’', async () => {
  const lab = { ...LAB, slots: LAB.slots.map((s) => ({ ...s, paperUrl: 'https://example.org/p', abstract: 'An abstract', why: 'A reason' })) };
  const reading = (await tools(lab).tool('list_group_rota').run(who, { rota: READING })).slots[0];
  assert.deepEqual([reading.topic, reading.paper, reading.abstract, reading.why], ['A paper', 'https://example.org/p', 'An abstract', 'A reason']);
  const group = (await tools(lab).tool('list_group_rota').run(who, {})).slots[0];
  for (const k of ['paper', 'abstract', 'why']) assert.equal(k in group, false, k);
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'edit', slotId: 's', revision: 1, topic: 'T', paperUrl: 'https://example.org/p', abstract: 'A', why: 'W' });
  assert.deepEqual(t.calls, [{ name: 'groupRotaEdit', payload: { slotId: 's', revision: 1, topic: 'T', paperUrl: 'https://example.org/p', abstract: 'A', why: 'W', rota: READING } }]);
  assert.ok(['paperUrl', 'abstract', 'why'].every((k) => t.tool('group_rota').inputSchema.properties[k]));
});

test('the agents set and move a presenter through the page’s own calls', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'assign', slotId: 's', revision: 2, name: 'A Guest' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'assign', slotId: 's', revision: 3, presenterSlackId: 'U2' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'move', slotId: 's', otherSlotId: 'o', revision: 4, otherRevision: 0 });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaAssign', payload: { slotId: 's', revision: 2, name: 'A Guest', rota: READING } },
    { name: 'groupRotaAssign', payload: { slotId: 's', revision: 3, presenterSlackId: 'U2', rota: READING } },
    { name: 'groupRotaMove', payload: { slotId: 's', otherSlotId: 'o', revision: 4, otherRevision: 0, rota: READING } },
  ]);
  const enumOf = t.tool('group_rota').inputSchema.properties.action.enum;
  assert.ok(enumOf.includes('assign') && enumOf.includes('move'));
});

test('the agents ask to present, and answer who asks, through the page’s own call', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'ask', askAction: 'ask', slotId: 's' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'ask', askAction: 'approve', slotId: 's', slackId: 'U2' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaAsk', payload: { action: 'ask', slotId: 's', rota: READING } },
    { name: 'groupRotaAsk', payload: { action: 'approve', slotId: 's', slackId: 'U2', rota: READING } },
  ]);
});

test('the agents keep the pool and push presenters back through the page’s own calls', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'pool', poolAction: 'nominate' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'pool', poolAction: 'addRole', role: 'PhD student' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'pool', poolAction: 'accept', slackId: 'U2' });
  await t.tool('group_rota').run(who, { rota: READING, action: 'shift', date: '2026-01-12' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaPool', payload: { action: 'nominate', rota: READING } },
    { name: 'groupRotaPool', payload: { action: 'addRole', role: 'PhD student', rota: READING } },
    { name: 'groupRotaPool', payload: { action: 'accept', slackId: 'U2', rota: READING } },
    { name: 'groupRotaShift', payload: { date: '2026-01-12', rota: READING } },
  ]);
});

test('the agents draw, publish and discard a draft rota through the page’s own call', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'draft', draftAction: 'draw', label: 'Spring', start: '2027-01-14', spare: 1 });
  await t.tool('group_rota').run(who, { rota: READING, action: 'draft', draftAction: 'publish', seasonId: 'draft-x' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaDraft', payload: { action: 'draw', label: 'Spring', start: '2027-01-14', spare: 1, rota: READING } },
    { name: 'groupRotaDraft', payload: { action: 'publish', seasonId: 'draft-x', rota: READING } },
  ]);
});

test('the agents publish a draft with or without telling its presenters', async () => {
  const t = tools(LAB);
  await t.tool('group_rota').run(who, { rota: READING, action: 'draft', draftAction: 'publish', seasonId: 'draft-x', tell: false });
  await t.tool('group_rota').run(who, { rota: READING, action: 'draft', draftAction: 'tell', seasonId: 'draft-x' });
  assert.deepEqual(t.calls, [
    { name: 'groupRotaDraft', payload: { action: 'publish', seasonId: 'draft-x', tell: false, rota: READING } },
    { name: 'groupRotaDraft', payload: { action: 'tell', seasonId: 'draft-x', rota: READING } },
  ]);
});

// ---------- what waits on someone ----------
// What the page's call (groupRotaAccess) gives an organiser of the reading group, and a presenter.
const ORGANISER = { slackId: 'U9', admin: true, people: [{ slackId: 'U1', name: 'Person One' }, { slackId: 'U2', name: 'Person Two' }],
  pool: { members: ['U2'], asks: [{ slotId: 'rg-2026-01-19-slot-1', date: '2026-01-19', slotNumber: 1, slackId: 'U1', at: 5 }], nominations: ['U1'] },
  offers: [{ id: 'o1', slotId: 'rg-2026-01-19-slot-1', date: '2026-01-19', slotNumber: 1, mine: false, expiresAt: 9, recipientSlackId: 'U2', notificationState: 'sent' }] };

test('list_group_rota gives an organiser’s agent the requests, nominations and open offers the page shows them', async () => {
  const t = tools(LAB, { full: true, access: ORGANISER });
  const out = await t.tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(t.calls, [{ name: 'groupRotaAccess', payload: { rota: READING } }], 'from the call the page makes');
  const at = { slot_id: 'rg-2026-01-19-slot-1', date: '2026-01-19', slot: 1, url: 'https://site.test/reading-group.html?date=2026-01-19&slot=1' };
  assert.deepEqual(out.requests, [{ ...at, slack_id: 'U1', name: 'Person One', asked_at: 5 }]);
  assert.deepEqual(out.nominations, [{ slack_id: 'U1', name: 'Person One' }]);
  assert.deepEqual(out.offers, [{ id: 'o1', ...at, for_you: false, expires_at: 9, to: { slack_id: 'U2', name: 'Person Two' }, message: 'sent' }]);
  assert.doesNotMatch(JSON.stringify(out), /@/, 'never an email address');
  // A date narrows what is tied to a slot; the nominations aren't.
  const other = await tools(LAB, { full: true, access: ORGANISER }).tool('list_group_rota').run(who, { rota: READING, date: '2026-01-12' });
  assert.deepEqual([other.requests, other.offers, other.nominations.length], [[], [], 1]);
});

test('list_group_rota gives anyone else’s agent only the slots offered to them', async () => {
  // What the server gives someone who isn't an organiser: their own offer, and of the pool only who is in it.
  const access = { slackId: 'U2', admin: false, people: [{ slackId: 'U2', name: 'Person Two' }], pool: { members: ['U2'], asked: [] },
    offers: [{ id: 'o1', slotId: 'rg-2026-01-12-slot-1', date: '2026-01-12', slotNumber: 1, mine: true, expiresAt: 9 }] };
  const out = await tools(LAB, { access }).tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(out.offers, [{ id: 'o1', slot_id: 'rg-2026-01-12-slot-1', date: '2026-01-12', slot: 1, url: 'https://site.test/reading-group.html?date=2026-01-12&slot=1', for_you: true, expires_at: 9 }]);
  assert.equal('requests' in out, false);
  assert.equal('nominations' in out, false);
  // Even if a pool's requests were there, they go only to an organiser.
  const leaky = await tools(LAB, { access: { ...access, pool: ORGANISER.pool } }).tool('list_group_rota').run(who, { rota: READING });
  assert.equal('requests' in leaky, false);
});

test('list_group_rota still lists the rota when what waits can’t be read, and asks nothing of a rota it doesn’t show', async () => {
  const failing = await tools(LAB, { accessFails: true }).tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual([failing.slots.length, 'offers' in failing], [1, false]);
  // Someone not matched in the roster: nothing waits on them.
  const unmatched = await tools(LAB, { access: { slackId: '' } }).tool('list_group_rota').run(who, {});
  assert.equal('offers' in unmatched, false);
  const hidden = tools(LAB, { sees: false });
  await hidden.tool('list_group_rota').run(who, { rota: READING });
  assert.deepEqual(hidden.calls, []);
});
