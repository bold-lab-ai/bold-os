// BOLD LLM: the home letter's inputs and checks (functions/home-letter.js) and Talking to BOLD's (functions/bold-llm.js).
const test = require('node:test');
const assert = require('node:assert');
const HL = require('../functions/home-letter.js');
const { chatMessages, toolText, MODEL } = require('../functions/bold-llm.js');

test('BOLD LLM is Claude Sonnet 5.5 until Jude runs', () => {
  assert.strictEqual(MODEL, 'claude-sonnet-5-5');
});

test('a letter needs both lengths, within their limits', () => {
  assert.deepStrictEqual(HL.checkLetter({ long: ' Hello. ' }), { letter: { long: 'Hello.' } });
  assert.deepStrictEqual(HL.checkLetter({ short: 'Hi.', long: 'Hello.' }), { letter: { long: 'Hello.' } }, 'a short one from an old prompt is left out');
  assert.match(HL.checkLetter({ short: 'x' }).error, /long/);
  assert.match(HL.checkLetter({ long: 'x'.repeat(HL.LONG_MAX + 1) }).error, /too long/);
  assert.match(HL.checkLetter(null).error, /long/);
});

test('a letter is current once written since the letters were last due (04:00 London), not just in the last day', () => {
  // 2026-11-12, 10:00 London (GMT): yesterday afternoon's isn't this morning's; one from 04:00 on is.
  const now = Date.parse('2026-11-12T10:00:00Z');
  assert.strictEqual(new Date(HL.lastDue('daily', now)).toISOString(), '2026-11-12T04:00:00.000Z');
  assert.ok(!HL.isFresh({ at: Date.parse('2026-11-11T15:00:00Z') }, 'daily', now));
  assert.ok(HL.isFresh({ at: Date.parse('2026-11-12T04:03:00Z') }, 'daily', now));
  assert.ok(!HL.isFresh(null, 'daily', now));
  // Before 04:00: yesterday's 04:00 one is still current.
  const early = Date.parse('2026-11-12T03:30:00Z');
  assert.strictEqual(new Date(HL.lastDue('daily', early)).toISOString(), '2026-11-11T04:00:00.000Z');
  // Twice a day: after 13:00, the 13:00 one; through the working day before 04:00, yesterday's 18:00.
  assert.strictEqual(new Date(HL.lastDue('twice', Date.parse('2026-11-12T14:10:20Z'))).toISOString(), '2026-11-12T13:00:00.000Z');
  assert.strictEqual(new Date(HL.lastDue('working', early)).toISOString(), '2026-11-11T18:00:00.000Z');
  // Summer time (BST): 04:00 London is 03:00 UTC.
  assert.strictEqual(new Date(HL.lastDue('daily', Date.parse('2026-07-01T09:00:00Z'))).toISOString(), '2026-07-01T03:00:00.000Z');
  assert.ok(HL.writesAt('daily', 4) && !HL.writesAt('daily', 5));
});

test('the inputs: their week is the meetings they’re in, not paused; dates as ISO; London time', () => {
  const now = Date.parse('2026-11-09T07:30:00Z');   // a Monday
  const x = HL.inputsOf({ now, since: now - 86400000, person: { first_name: 'Ada', group: 'internal', pi_or_admin: false },
    waiting: [{ kind: 'join', title: 'Join BOLD: Robin', by: { name: 'Robin Rivers' }, since: now - 3600000, url: 'u' }],
    calendar: { project_meetings: [{ project: 'World models', when: 'Mondays 14:00', you_are_in_it: true, url: 'p' }, { project: 'Other', when: 'x', you_are_in_it: false },
      { project: 'Paused', when: 'y', you_are_in_it: true, paused: true }], lab_meetings: [{ title: 'Hamming', when: 'Wednesdays', you_are_invited: true, url: 's' }] },
    events: [{ title: 'Festival', start: '2027-06-01', end: '2027-06-03', place: 'Oxford', url: 'e' }],
    mine: { projects: [{ title: 'World models' }] }, notes: [{ text: 'Pat replied', at: now, read: false, href: 'n' }],
    conversations: [{ title: 'Compute', name: 'Ines', replies: 0, lastAt: now, yours: true, url: 'c' }], changes: [{ title: 'BOLDiquette', collection: 'handbook', note: 'n', by: { name: 'Pat' }, at: now }] });
  assert.deepStrictEqual(x.now, { date: '2026-11-09', weekday: 'Monday', time: '07:30', time_zone: 'Europe/London' });
  assert.deepStrictEqual(x.your_week.map((m) => m.title), ['World models', 'Hamming']);
  assert.strictEqual(x.waiting_on_you[0].from, 'Robin Rivers');
  assert.strictEqual(x.conversations[0].waits_for_an_answer, true);
  assert.strictEqual(x.os_changes.content[0].by, 'Pat');
  assert.strictEqual(x.since, new Date(now - 86400000).toISOString());
});

test('the conversation: theirs last, alternating roles from the first of theirs, each message bounded', () => {
  assert.deepStrictEqual(chatMessages([{ role: 'user', text: ' Hi ' }]).messages, [{ role: 'user', content: 'Hi' }]);
  // A leading answer (from before they wrote) is dropped: the API starts with theirs.
  assert.deepStrictEqual(chatMessages([{ role: 'assistant', text: 'Hello' }, { role: 'user', text: 'Q' }]).messages, [{ role: 'user', content: 'Q' }]);
  assert.match(chatMessages([{ role: 'user', text: 'Q' }, { role: 'assistant', text: 'A' }]).error, /yours/);
  assert.match(chatMessages([]).error, /Say something/);
  assert.match(chatMessages([{ role: 'user', text: 'x'.repeat(4001) }]).error, /too long/);
  // Only the last 20 turns go.
  const many = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: String(i) }));
  many.push({ role: 'user', text: 'last' });
  assert.ok(chatMessages(many).messages.length <= 20);
});

test('a tool’s result is JSON, cut when long', () => {
  assert.strictEqual(toolText({ a: 1 }), '{"a":1}');
  assert.match(toolText('x'.repeat(40000)), /\[cut: ask for less\]$/);
});

test('how often: the hours BOLD LLM writes at, once a day by default', () => {
  assert.ok(HL.writesAt('daily', 4) && !HL.writesAt('daily', 13));
  assert.ok(HL.writesAt('twice', 13) && !HL.writesAt('twice', 9));
  assert.deepStrictEqual(HL.REFRESH.working.filter((h) => HL.writesAt('working', h)), [4, 9, 12, 15, 18]);
  assert.ok(HL.writesAt(undefined, 4) && !HL.writesAt('nonsense', 7));
});

test('a letter covers what changed since their last visit', () => {
  const now = Date.parse('2026-11-09T13:00:00Z'), H = 3600000, M = 60000;
  const ts = (t) => ({ toMillis: () => t });
  // Left 5 hours ago: since then.
  assert.strictEqual(HL.sinceFor(null, { seenAt: ts(now - 5 * H) }, now), now - 5 * H);
  // On now (opening the page): since the end of the visit before.
  assert.strictEqual(HL.sinceFor(null, { seenAt: ts(now - 2 * M), lastVisitEnd: ts(now - 3 * 24 * H) }, now), now - 3 * 24 * H);
  // Only days (before times were kept): the start of the last day before today, London (GMT in November).
  assert.strictEqual(HL.sinceFor(null, { days: ['2026-11-05', '2026-11-07', '2026-11-09'] }, now), Date.parse('2026-11-07T00:00:00Z'));
  // In summer, London's midnight is 23:00 UTC the day before.
  assert.strictEqual(HL.sinceFor(null, { days: ['2026-07-01'] }, Date.parse('2026-07-03T09:00:00Z')), Date.parse('2026-06-30T23:00:00Z'));
  // Nothing known: the last 24 hours.
  assert.strictEqual(HL.sinceFor(null, null, now), now - 24 * H);
  // At most 14 days back.
  assert.strictEqual(HL.sinceFor(null, { seenAt: ts(now - 40 * 24 * H) }, now), now - 14 * 24 * H);
  // From the visit, not the previous letter: one they never opened doesn't hide what it said.
  assert.strictEqual(HL.sinceFor({ at: now - 2 * H }, { seenAt: ts(now - 5 * H) }, now), now - 5 * H);
});

test('how long ago, in words', () => {
  const now = Date.parse('2026-11-09T13:00:00Z');
  assert.strictEqual(HL.agoText(now - 40 * 60000, now), '40 minutes, since 12:20 today');
  assert.strictEqual(HL.agoText(now - 5 * 3600000, now), '5 hours, since 08:00 today');
  assert.strictEqual(HL.agoText(Date.parse('2026-11-08T18:40:00Z'), now), 'since yesterday 18:40');
  assert.strictEqual(HL.agoText(Date.parse('2026-11-06T09:00:00Z'), now), '3 days, since Friday 2026-11-06 09:00');
});

test('the lab directory, trimmed to what bears on them: theirs and the closest matches first', () => {
  const long = 'x'.repeat(1000);
  const you = { interests: 'Reinforcement Learning, multi-agent coordination', projects: ['Mine'] };
  const ps = [{ title: 'Unrelated', stage: 'ongoing', keywords: ['vision'], abstract: 'images', url: 'u0' },
    { title: 'Mine', stage: 'ongoing', abstract: long, members: ['Ada'], you_are_in_it: true, url: 'u1' },
    { title: 'Coordination games', stage: 'proposed', keywords: ['multi-agent'], abstract: 'reinforcement learning', open_cards: { count: 5, titles: ['a', 'b', 'c', 'd'] }, url: 'u2' }];
  const people = [{ name: 'Zed', interests: 'Vision', profile: 'z' }, { name: 'Bo', role: 'PhD', interests: 'multi-agent reinforcement ' + long, profile: 'p' },
    { name: 'Cy', interests: '', projects: ['Mine'], profile: 'q' }];
  const d = HL.directoryOf(ps, people, 100000, you);
  assert.deepStrictEqual(d.projects.map((p) => p.title), ['Mine', 'Coordination games']);
  assert.deepStrictEqual(d.people.map((p) => p.name), ['Cy', 'Bo']);
  assert.ok(d.projects[0].abstract.length <= 300 && d.projects[0].abstract.endsWith('…'));
  assert.deepStrictEqual(d.projects[1].open_cards, { count: 5, titles: ['a', 'b', 'c'] });
  assert.ok(d.people[1].interests.length <= 200);
  // Small: the least related go.
  const small = HL.directoryOf(ps, people, 900, you);
  assert.ok(small.projects.some((p) => p.title === 'Mine') && !small.projects.some((p) => p.title === 'Unrelated'));
  assert.ok(!small.people.some((p) => p.name === 'Zed'));
  assert.ok(JSON.stringify(small.projects).length + JSON.stringify(small.people).length <= 900);
});

test('who writes the letters: a ladder, tried in turn; nothing below rule-based', () => {
  assert.deepStrictEqual(HL.ladderOf({ ladder: ['sofya', 'claude', 'rules'] }), ['sofya', 'claude', 'rules']);
  assert.deepStrictEqual(HL.ladderOf({ ladder: ['claude', 'claude', 'nonsense'] }), ['claude', 'sofya', 'rules']);
  // Set before ladders: from writer and model.
  assert.deepStrictEqual(HL.ladderOf({ writer: 'rules' }), ['rules', 'sofya', 'claude']);
  assert.deepStrictEqual(HL.ladderOf({ writer: 'claude' }), ['claude', 'rules', 'sofya']);
  assert.deepStrictEqual(HL.ladderOf({ writer: 'claude', model: 'sofya' }), ['sofya', 'claude', 'rules']);
  assert.deepStrictEqual(HL.ladderOf(null), ['rules', 'sofya', 'claude']);
  assert.deepStrictEqual(HL.modelsOf(['sofya', 'rules', 'claude']), ['sofya']);
  assert.deepStrictEqual(HL.modelsOf(['rules', 'claude', 'sofya']), []);
  assert.deepStrictEqual(HL.modelsOf(['claude', 'sofya', 'rules']), ['claude', 'sofya']);
});

test('the morning’s line: the past week only, whoever comes most often first, then the latest visit', () => {
  const now = Date.parse('2026-11-12T05:00:00Z'), D = 86400000;
  const line = HL.letterOrder([
    { email: 'daily@x', days: ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11'] },
    { email: 'twice@x', days: ['2026-11-04', '2026-11-11'] },
    { email: 'twice-earlier@x', days: ['2026-11-03', '2026-11-09'] },
    { email: 'auth-only@x', days: [], lastSeen: now - 2 * D },          // before visits were kept: Auth's last visit counts
    { email: 'away@x', days: ['2026-10-30', '2026-11-01', '2026-11-02'], lastSeen: now - 10 * D },   // not this past week
    { email: 'gone@x', lastSeen: now - 20 * D },
  ], now).map((p) => p.email);
  assert.deepStrictEqual(line, ['daily@x', 'twice@x', 'twice-earlier@x', 'auth-only@x']);
  assert.strictEqual(HL.londonDate(Date.parse('2026-07-01T23:30:00Z')), '2026-07-02');   // London, in summer time
});

test('the facts worked out for the letter: days waited, GPU hours, deadlines, today and the next meeting', () => {
  const now = Date.parse('2026-11-12T17:45:00Z');   // Thursday, 17:45 London
  const f = HL.factsOf({
    waiting_on_you: [
      { kind: 'project-proposal', title: 'Proposed project: Trading Agent (20,000 GPU hours)', from: 'Valentin', since: '2026-11-06T10:00:00Z', url: 'v' },
      { kind: 'project-proposal', title: 'Proposed project: Benchmark (350 GPU hours)', from: 'Tobias', since: '2026-11-10T09:00:00Z', url: 't' },
      { kind: 'letter', title: 'Recommendation letter', from: 'Anubha', since: '2026-10-30T09:00:00Z', url: 'a' },
    ],
    your_letters: [{ with: 'Anubha', url: 'l', recipients: [{ name: 'Oxford', deadline: '2026-12-02', submitted: false }, { name: 'Cambridge', deadline: '2026-12-08', submitted: false }, { name: 'Done', deadline: '2026-11-20', submitted: true }] }],
    your_week: [
      { kind: 'project', title: 'Latent Option Models', when: 'Thursdays, 11:00–12:00 London time' },
      { kind: 'supervision', title: 'Credit Assignment', when: 'Thursdays, 17:30–18:30 London time' },
      { kind: 'project', title: 'AMAZE', when: 'Fridays, 10:00–11:00 London time' },
    ],
    os_changes: { content: [] },
  }, now);
  assert.deepStrictEqual(f.waiting_longest_first.map((w) => [w.from, w.days_waiting, w.gpu_hours]), [['Anubha', 13, undefined], ['Valentin', 6, 20000], ['Tobias', 2, 350]]);
  const p = f.waiting_by_kind.find((k) => k.kind === 'project-proposal');
  assert.deepStrictEqual([p.count, p.gpu_hours, p.longest_days, p.largest.from], [2, 20350, 6, 'Valentin']);
  assert.deepStrictEqual(f.deadlines_within_3_weeks.map((d) => [d.deadline, d.days_left]), [['2026-12-02', 20]]);   // 8 December is 26 days: not within three
  assert.deepStrictEqual(f.today.meetings.map((m) => [m.title, m.state]), [['Latent Option Models', 'done'], ['Credit Assignment', 'on now']]);
  assert.strictEqual(f.today.free_for_rest_of_today, false);
  assert.deepStrictEqual(f.next_meeting, { title: 'AMAZE', weekday: 'Friday', start: '10:00', url: undefined });
  assert.strictEqual(f.os_changes_count, 0);
  assert.strictEqual(HL.meetingOf('Mondays, 14:00–15:00 London time, every 2 weeks').fortnightly, true);
  // As functions/api.js gives them: { you_asked, you_write }.
  const g = HL.factsOf({ your_letters: { you_asked: [], you_write: [{ with: 'Anubha', recipients: [{ name: 'Oxford', deadline: '2026-12-02', submitted: false }] }] } }, now);
  assert.strictEqual(g.deadlines_within_3_weeks.length, 1);
  assert.deepStrictEqual(HL.factsOf({ your_letters: {}, your_week: null, waiting_on_you: null }, now).deadlines_within_3_weeks, []);
});

test('the letter: only what’s new since their last visit, each thing once, the newest first', () => {
  const now = Date.parse('2026-12-18T09:00:00Z'), since = now - 2 * 86400000, old = since - 1, at = now - 3600000;
  const x = HL.newsOf({ now, since, person: { first_name: 'Ada' },
    waiting: [{ kind: 'join', title: 'Old', since: old, url: 'o' }, { kind: 'join', title: 'New', by: { name: 'Robin' }, since: at, url: 'n' }],
    notes: [{ text: 'Old', at: old, href: 'x' }, { text: 'Robin asks to join', at, href: 'n' }, { text: 'Pat replied', at, href: 'r' }],
    conversations: [{ title: 'Quiet', at: old, lastAt: old }, { title: 'Replied to', at: old, lastAt: at - 1, replies: 2, url: 'a' }, { title: 'Started', at, replies: 0, url: 'b' }],
    projects: [{ title: 'Registered', at, url: 'p' }],
    changes: [{ title: 'What Jude knows', collection: 'skills', note: 'As it was in the code', by: null, proposedBy: null, at }, { title: 'BOLDiquette', collection: 'handbook', kind: 'edited', note: 'why', by: { name: 'Pat' }, proposedBy: { name: 'Ines' }, at }] });
  assert.deepStrictEqual(x.for_you.now_waiting_on_you.map((w) => [w.title, w.from]), [['New', 'Robin']]);
  assert.deepStrictEqual(x.for_you.notifications.map((n) => n.text), ['Pat replied'], 'what waits isn’t told again by its notification');
  assert.deepStrictEqual(x.in_the_lab.conversations.map((c) => [c.title, c.new]), [['Started', true], ['Replied to', undefined]]);
  assert.deepStrictEqual(x.in_the_lab.pages_edited.map((c) => [c.title, c.by]), [['BOLDiquette', 'Ines']], 'nobody’s edit isn’t news');
  assert.strictEqual(x.in_the_lab.projects[0].at, new Date(at).toISOString());
  assert.strictEqual(x.nothing_new, false);
  assert.strictEqual(HL.newsOf({ now, since, person: {}, waiting: [{ title: 'Old', since: old }] }).nothing_new, true);
});

test('what’s new in BOLD.OS: by part, without what was taken back or nobody would notice', () => {
  const W = require('../functions/whats-new.js');
  const f = W.features([
    { at: 1, subject: 'Project page: before' },
    { at: 11, subject: 'Project page: a one-liner' },
    { at: 12, subject: 'Home page: a try' }, { at: 13, subject: 'Revert "Home page: a try"' },
    { at: 14, subject: 'Tests: more' }, { at: 15, subject: 'Merge main into x' },
    { at: 16, subject: 'A passkey for signing in' }, { at: 17, subject: 'Project page: Markdown' },
  ], 10);
  assert.deepStrictEqual(f.map((a) => [a.where, a.changes]), [['Project page', ['Markdown', 'a one-liner']], ['', ['A passkey for signing in']]]);
  const many = W.features(Array.from({ length: 900 }, (_, i) => ({ at: 20 + i, subject: (i % 2 ? 'Board: ' : '') + 'change ' + i + ' ' + 'x'.repeat(80) })), 10);
  assert.ok(JSON.stringify(many).length < 15000);
  assert.ok(many.every((a) => a.changes.length && a.more > 0));
});

test('the site’s changes: kept, and the letter goes on without them', async () => {
  const W = require('../functions/whats-new.js'), logger = { warn(){} };
  let calls = 0;
  const ok = W.reader({ SITE_URL: 'https://x/', logger, fetchImpl: async (u) => { calls++; assert.strictEqual(u, 'https://x/whats-new.json'); return { ok: true, json: async () => ({ pages: [], changes: [{ at: 1, subject: 's' }] }) }; } });
  assert.strictEqual((await ok()).changes.length, 1); await ok(); assert.strictEqual(calls, 1);
  assert.deepStrictEqual(await W.reader({ SITE_URL: 'https://x/', logger, fetchImpl: async () => ({ ok: false, status: 404 }) })(), { pages: [], changes: [] });
});
