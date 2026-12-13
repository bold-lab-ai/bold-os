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
