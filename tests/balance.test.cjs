// What people contributed and used (functions/balance.js): what counts, for whom, and what never does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { madeOf, usedOf, balanceOf, MADE, USED_OF } = require('../functions/balance.js')._internal;
const T = require('../functions/monitor-things.js');
const kinds = (path, d, parent, emailOf) => madeOf(path, d, parent, emailOf).map((x) => x.kind + ' ' + x.who);
const by = { email: 'Ana@x.io', name: 'Ana' }, ben = { email: 'ben@x.io', name: 'Ben' };

test('whoever did it is credited: authors, speakers, leads, assignees', () => {
  assert.deepStrictEqual(kinds('projects/p', { submittedBy: by, authorEmails: ['ana@x.io', 'Ben@x.io'], createdAt: 5 }), ['project ana@x.io', 'project ben@x.io']);
  assert.deepStrictEqual(kinds('collabWeekTalks/t', { createdBy: by, presenterEmails: ['ben@x.io'] }, {}), ['talk ben@x.io']);
  assert.deepStrictEqual(kinds('collabWeekTalks/t', { createdBy: by, presenterEmails: [] }, {}), ['talk ana@x.io']);
  assert.deepStrictEqual(kinds('collabWeekSessions/s', { createdBy: by, leads: [ben, { name: 'No email' }] }, {}), ['talk ben@x.io']);
  const emailOf = (n) => ({ Ben: 'ben@x.io' }[n] || '');
  assert.deepStrictEqual(kinds('projectWorkspaces/p/presentations/t', { by, presenter: 'Ben, Someone Else', at: 5 }, null, emailOf), ['talk ben@x.io']);
  assert.deepStrictEqual(kinds('projectWorkspaces/p/presentations/t', { by, presenter: 'Someone Else', at: 5 }, null, emailOf), ['talk ana@x.io']);
  assert.deepStrictEqual(kinds('projectWorkspaces/p/work/w', { by, column: 'done', assigneeEmails: ['ben@x.io'], movedAt: 5 }), ['card ben@x.io']);
  assert.deepStrictEqual(kinds('projectWorkspaces/p/work/w', { by, column: 'doing', assigneeEmails: ['ben@x.io'] }), [], 'not done yet');
  assert.deepStrictEqual(kinds('guides/g/proposals/q', { by, status: 'open', kind: 'batch', changes: [{ by }, { by: ben }] }), ['change ana@x.io', 'change ben@x.io']);
});

test('reviewing counts: a change, a project or a paper, not what BOLD.OS accepted by itself', () => {
  assert.deepStrictEqual(kinds('branches/b', { by, status: 'accepted', decidedBy: 'ben@x.io' }), ['review ben@x.io']);
  assert.deepStrictEqual(kinds('branches/b', { by, status: 'accepted', decidedBy: 'bold-os' }), []);
  assert.deepStrictEqual(kinds('branches/b', { by, status: 'withdrawn', decidedBy: 'ana@x.io' }), []);
  assert.deepStrictEqual(kinds('guides/g/proposals/b', { by, branch: 'b', status: 'accepted', decidedBy: 'ben@x.io' }), ['change ana@x.io'], 'the branch says its review');
  assert.deepStrictEqual(kinds('projects/p', { submittedBy: by, proposal: { status: 'approved', decidedBy: 'ben@x.io' } }), ['project ana@x.io', 'review ben@x.io']);
  assert.deepStrictEqual(kinds('boards/b/cards/c', { submittedBy: by, reviewers: { junior: 'ben@x.io', senior: 'cy@x.io' }, jrReviewState: 'approved', srReviewState: 'in_review',
    discussion: [{ id: 'm', body: 'hi', authorEmail: 'cy@x.io', replies: [{ id: 'r', body: 'yes', authorEmail: 'ana@x.io' }] }] }), ['project ana@x.io', 'review ben@x.io', 'comment cy@x.io', 'comment ana@x.io']);
});

test('private, hidden, declined, copied and Sofya’s own aren’t counted', () => {
  assert.deepStrictEqual(kinds('conversations/c', { private: true, source: 'site', createdBy: 'ana@x.io' }), []);
  assert.deepStrictEqual(kinds('conversations/c', { private: false, source: 'comment', createdBy: 'ana@x.io' }), [], 'a copy of a card');
  assert.deepStrictEqual(kinds('conversations/c/messages/m', { source: 'site', createdBy: 'ana@x.io' }, { private: true }), []);
  assert.deepStrictEqual(kinds('conversations/c/messages/m', { source: 'site', createdBy: 'ana@x.io' }, null), [], 'unknown conversation');
  assert.deepStrictEqual(kinds('conversations/c/messages/m', { source: 'comment', createdBy: '' }, { private: false }), []);
  assert.deepStrictEqual(kinds('conversations/c/messages/m', { source: 'comment', said: true, createdBy: 'ana@x.io' }, { private: false }), ['reply ana@x.io']);
  assert.deepStrictEqual(kinds('events/e', { hidden: true, createdBy: 'ana@x.io' }), []);
  assert.deepStrictEqual(kinds('events/e', { series: 's', createdBy: 'ana@x.io' }), [], 'one of a series');
  assert.deepStrictEqual(kinds('collabWeekTalks/t', { createdBy: by }, { hidden: true }), [], 'a hidden event’s');
  assert.deepStrictEqual(kinds('guides/g/proposals/q', { by, status: 'declined' }), []);
  assert.deepStrictEqual(kinds('letterRequests/l', { by, createdBy: 'ana@x.io' }), []);
  assert.deepStrictEqual(kinds('changelog/v', { kind: 'edited', collection: 'guides', by, proposedBy: ben }), [], 'an accepted proposal is its proposer’s');
});

test('used: what somebody made, viewed or used; never a contribution, what’s only counted or a page of links', () => {
  const u = (x) => usedOf(Object.assign({ who: 'a@x', last: 3 }, x));
  assert.strictEqual(u({ thing: 'person:U1', how: 'viewed' }), null);
  assert.strictEqual(u({ thing: 'page:index.html', how: 'viewed' }), null);
  assert.strictEqual(usedOf({ thing: 'problem:p', project: 'p1', how: 'used' }), null);
  for (const did of ['commented', 'replied', 'reviewed', 'decided']) assert.strictEqual(u({ thing: 'guide:g', how: 'used', did }), null, did);
  assert.strictEqual(u({ thing: 'skill:s', how: 'used', did: 'agent' }).how, 'used');
  assert.strictEqual(u({ thing: 'guide:g', how: 'used', did: 'read' }).how, 'viewed');
  assert.strictEqual(u({ thing: 'handbook:boldiquette#access', how: 'viewed' }).thing, 'handbook:boldiquette');
  assert.strictEqual(u({ thing: 'conversation:c#msg=m1', how: 'viewed' }).thing, 'conversation:c');
  for (const t of Object.keys(T.TYPES)) assert.ok(T.TYPES[t].countOnly || t === 'page' || USED_OF[t], t);
  // Every kind somebody can be credited with has its points.
  const keys = new Set(MADE.map((m) => m[0]));
  for (const k of fs.readFileSync(require.resolve('../functions/balance.js'), 'utf8').matchAll(/add\('([a-z]+)'/g)) assert.ok(keys.has(k[1]), k[1]);
});

test('the balance: each thing once, for the most done with it, never one’s own, only what the reader sees, since the start', () => {
  const u = (who, thing, how, last) => usedOf({ who, thing, how, did: how === 'used' ? 'copied' : '', last });
  const made = madeOf('projects/p', { submittedBy: by, createdAt: 10 }).concat(madeOf('boards/b/cards/c', { submittedBy: by, projectId: 'p', createdAt: 11 }),
    madeOf('skills/old', { createdBy: 'cy@x.io', createdAt: 1 }), madeOf('introOffers/o', { by, at: 2 }));
  const used = [u('ana@x.io', 'project:p', 'viewed', 20), u('ana@x.io', 'skill:old', 'viewed', 22), u('ana@x.io', 'skill:old', 'used', 21), u('ana@x.io', 'skill:old', 'viewed', 23),
    u('ben@x.io', 'project:p', 'viewed', 20), u('ben@x.io', 'guide:g', 'viewed', 20), u('ben@x.io', 'guide:before', 'viewed', 3), u('dee@x.io', 'project:p', 'viewed', 20)];
  assert.deepStrictEqual(balanceOf({ made, used }, { 'project:p': ['dee@x.io'] }, () => true, 5), {
    'ana@x.io': { made: { project: 1 }, used: { skill: { viewed: 0, used: 1 } }, reach: 1 },
    'ben@x.io': { made: {}, used: { project: { viewed: 1, used: 0 }, guide: { viewed: 1, used: 0 } }, reach: 0 },
    'cy@x.io': { made: {}, used: {}, reach: 1 },   // what was made before still reaches people
  });
  assert.deepStrictEqual(Object.keys(balanceOf({ made, used }, {}, (a) => a === 'guides', 5)), ['ben@x.io']);
});

test('the plot: points, ratios in words, people at the same point side by side, names escaped', () => {
  const ctx = { BOLD: { escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') } }; ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/balance.js'), 'utf8'), ctx);
  const B = ctx.BoldBalance;
  assert.strictEqual(B.ratio(2, 5), 'used 2.5× as much as contributed');
  assert.strictEqual(B.ratio(30, 2), 'contributed 15× as much as used');
  assert.strictEqual(B.ratio(3, 3), 'as much of each');
  assert.strictEqual(B.ratio(0, 3), 'used only');
  assert.deepStrictEqual(Array.from(B.ticks(40)), [0, 1, 3, 10, 30, 100]);
  const x = { made: { guide: 1, reply: 2 }, used: { skill: { viewed: 2, used: 1 } }, reach: 3 };
  const b = { made: MADE, used: [['skill', 'Skills']], use: { viewed: 1, used: 3 }, people: { a: x, b: x, n: { made: {}, used: {}, reach: 2 } } }, list = B.rows(b, () => true, (e) => '<' + e);
  assert.deepStrictEqual(Array.from(list, (r) => [r.p, r.c]), [[7, 5], [7, 5]], 'nobody with nothing');
  const svg = B.svg(list, { me: '', selected: '', classOf: () => 'pp-pan' }), at = svg.match(/cx-node[^>]*translate\(([^)]*)/g);
  assert.notStrictEqual(at[0].split('translate')[1], at[1].split('translate')[1]);
  assert.ok(!/<a[:<]/.test(svg) && svg.includes('&lt;a'));
  assert.ok(!/NaN|undefined/.test(svg + B.detailsHtml(b, list, 'a', () => '') + B.legendHtml([['pp-pan', 'PAN-BOLD']], list)));
});

// Network › Graph
const { linksOf, graphOf } = require('../functions/balance.js')._internal;
const all = () => true, thing = (title, ...areas) => ({ title, href: title + '.html', areas: new Set(areas) });
test('the graph: who’s joined to what, the strongest of made, took part, used and viewed', () => {
  const recs = { made: [].concat(madeOf('conversations/c', { private: false, source: 'site', createdBy: 'ana@x.io', at: 5 }),
    madeOf('conversations/c/messages/m', { source: 'site', createdBy: 'ben@x.io', at: 6 }, { private: false }), madeOf('conversations/c/messages/n', { source: 'site', createdBy: 'ben@x.io', at: 9 }, { private: false })),
  used: [{ thing: 'conversation:c', who: 'ana@x.io', how: 'viewed' }, { thing: 'conversation:c', who: 'cy@x.io', how: 'viewed', last: 3 }, { thing: 'conversation:c', who: 'cy@x.io', how: 'used', did: 'agent', last: 4 }, { thing: 'conversation:gone', who: 'cy@x.io', how: 'viewed' }].map(usedOf) };
  const g = graphOf(recs, { 'conversation:c': thing('C', 'conversations'), 'topic:t': thing('T', 'conversations') }, linksOf('conversations/c', { topicId: 't' }), [], all);
  assert.deepStrictEqual(g.people, [['ana@x.io', 'conversation:c', 'made', 'conversation', 5, 1], ['ben@x.io', 'conversation:c', 'did', 'reply', 9, 2], ['cy@x.io', 'conversation:c', 'used', 'agent', 4, 1]]);
  assert.deepStrictEqual(g.links, [['conversation:c', 'topic:t', 'topic']]);
  assert.deepStrictEqual(g.things, { 'conversation:c': ['C', 'C.html'], 'topic:t': ['T', 'T.html'] });
});
test('the graph shows only what the reader sees, and never what isn’t open', () => {
  const recs = { made: madeOf('projects/p', { submittedBy: by, createdAt: 5 }), used: [] }, things = { 'project:p': thing('P', 'projects', 'ml-cycle'), 'problem:q': thing('Q', 'problem-bank') };
  const links = [['project:p', 'problem:q', 'explores'], ['project:p', 'project:hidden', 'part-of']];
  const g = (areas) => graphOf(recs, things, links, [['ana@x.io', 'project:p', 1], ['ben@x.io', 'project:p', 1]], (a) => areas.includes(a));
  assert.deepStrictEqual(g([]), { things: {}, people: [], links: [] });
  assert.deepStrictEqual(g(['projects']).links, []);
  assert.deepStrictEqual(Object.keys(g(['projects', 'problem-bank']).things), ['project:p', 'problem:q']);
  assert.deepStrictEqual(g(['projects']).people.map((x) => x[0] + ' ' + x[3]), ['ana@x.io project', 'ben@x.io member'], 'an author isn’t also a member');
});
test('what a conversation, a change and a talk are joined to', () => {
  assert.deepStrictEqual(linksOf('conversations/c', { from: { on: 'card/p/k' }, project: 'p', topicId: 't' }), [['conversation:c', 'project:p', 'about'], ['conversation:c', 'topic:t', 'topic']]);
  assert.deepStrictEqual(linksOf('conversations/c', { from: { on: 'handbook/boldiquette' } }), [['conversation:c', 'handbook:boldiquette', 'about']]);
  assert.deepStrictEqual(linksOf('conversations/c', { from: { on: 'branch/b' } }), [['conversation:c', 'change:b', 'about']]);
  assert.deepStrictEqual(linksOf('branches/b', { pages: ['guides/g', 'events/e'] }), [['change:b', 'guide:g', 'changes']]);
  assert.deepStrictEqual(linksOf('collabWeekTalks/t', { sessionSlug: 's', eventSlug: 'e' }), [['talk:t', 'session:s', 'part-of']]);
});
test('on the page: filters take away lines and whatever they leave alone; nothing overlaps once it settles', () => {
  const ctx = { window: {}, BOLD: {}, Math, Float64Array }; vm.runInNewContext(fs.readFileSync(__dirname + '/../src/assets/js/content-graph.js', 'utf8'), ctx);
  const G = ctx.window.BoldContentGraph, types = new Set([].concat(...G.KINDS.map((k) => Array.from(k[2]))));
  for (const t of Object.keys(T.TYPES)) assert.ok(types.has(t) || T.TYPES[t].countOnly || t === 'page' || t === 'paper' || G.kindOf(t) === 'listed', t);
  const content = { things: { 'project:p': ['P', ''], 'conversation:c': ['C', ''] }, people: [['a', 'project:p', 'made', 'project', 5, 1], ['a', 'conversation:c', 'viewed', '', 9, 1], ['b', 'project:p', 'made', 'member', 2, 1]], links: [['conversation:c', 'project:p', 'about']] };
  const on = (off) => ({ kinds: Object.fromEntries(G.KINDS.map((k) => [k[0], k[0] !== off])), lines: Object.fromEntries(G.LINES.map((l) => [l[0], l[0] !== off])), person: (e) => e !== off });
  const met = [{ from: 'a', to: 'b', kind: 'coauthor', thing: 'project:p', at: 5 }, { from: 'a', to: 'b', kind: 'invited', at: 5 }], size = (o) => { const g = G.build(content, met, o); return [g.nodes.length, g.edges.length]; };
  assert.deepStrictEqual(size(on('')), [4, 5]);
  assert.deepStrictEqual(size(on('viewed')), [4, 4]);
  assert.deepStrictEqual(size(on('conversation')), [3, 3]);
  assert.deepStrictEqual(size(on('b')), [3, 3]);
  assert.deepStrictEqual(size(Object.assign(on(''), { from: 6 })), [2, 1]);
  // Only people: what they did together joins them, unless there was a crowd.
  const people = Object.assign(on(''), { kinds: {} }), crowd = Array.from({ length: 14 }, (_, i) => ({ from: 'a', to: 'c' + i, kind: 'project', thing: 'project:big', at: 1 }));
  assert.strictEqual(G.build(content, met.concat(crowd), people).edges.length, 1);
  assert.strictEqual(G.build(null, met, on('')).edges[0].items.length, 1, 'the things couldn’t be loaded: only what’s between the two');
  const g = G.build(content, met, on('')), sim = G.layout(g, {}, 1.5); while (!sim.done()) sim.step();
  for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 10, a.id + ' on ' + b.id);
  // With a place, that's where it is, joined or not; without one, beside what it's joined to; and on top of nothing.
  const far = Object.assign({ at: { 'project:p': [-20, 0], 'conversation:c': [20, 0], a: [20, 0] } }, content), h = G.build(far, met, on('')), s = G.layout(h, { 'thing:project:p': [999, 999] }, 1.5); while (!s.done()) s.step();
  const x = (id) => h.byId[id];
  assert.ok(Math.abs(x('thing:project:p').x + 20 * 24 * Math.sqrt(3)) < 12);
  assert.ok(Math.hypot(x('a').x - x('thing:conversation:c').x, x('a').y - x('thing:conversation:c').y) > 10 && Math.abs(x('a').x - 20 * 24 * Math.sqrt(3)) < 20);
  assert.ok(Number.isFinite(x('b').x) && !x('b').at);
  // In 3D: by its place in 3D; what has none is beside what it's joined to; nothing's on top of another, and nearer is bigger.
  const d = G.build(Object.assign({ at3: { 'project:p': [0, 0, 1], 'conversation:c': [0, 0, -1], a: [0, 0, -1] } }, content), met, Object.assign(on(''), { deep: true }));
  G.layout3(d); G.project(d, { x: 0, y: 0 });
  for (const a of d.nodes) for (const b of d.nodes) if (a !== b) assert.ok(Math.hypot(...a.p.map((v, i) => v - b.p[i])) > 8, a.id + ' on ' + b.id);
  assert.ok(d.byId['thing:conversation:c'].size > 1 && d.byId['thing:project:p'].size < 1 && d.nodes.every((v) => Number.isFinite(v.x)));
  const front = d.byId['thing:conversation:c'].x; G.project(d, { x: 0, y: Math.PI / 2 });
  assert.ok(Math.abs(d.byId['thing:conversation:c'].x) > Math.abs(front) + 10, 'turned, what was behind is beside');
  const c = d.byId['thing:conversation:c'], at = (px, py) => { G.project(d, G.turned({ x: 0, y: 0 }, px, py)); return [c.x, c.y]; }, [x0, y0] = at(0, 0);
  assert.ok(at(50, 0)[0] > x0 && at(0, 50)[1] > y0, 'what’s in front goes where it’s dragged');
});
test('an AI agent’s replies and comments are its own', () => {
  const { madeOf } = require('../functions/balance.js')._internal || require('../functions/balance.js');
  const open = { private: false };
  assert.equal(madeOf('conversations/p/messages/m', { createdBy: '', source: 'agent', agent: 'sofya', at: 1 }, open)[0].who, 'sofya@agents.invalid');
  assert.equal(madeOf('conversations/p/messages/m', { createdBy: '', source: 'build', model: 'sofya', at: 1 }, open)[0].who, 'sofya@agents.invalid');
  assert.equal(madeOf('conversations/p/messages/m', { createdBy: '', source: 'agent', agent: 'sofya', at: 1 }, { private: true }).length, 0);
  assert.equal(madeOf('guides/g/comments/c', { agent: 'claude', by: { email: '', name: 'Claude' }, at: 1 })[0].who, 'claude@agents.invalid');
});
