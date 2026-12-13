// What people produced and consumed (functions/balance.js): what counts, for whom, and what never does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { madeOf, usedOf, balanceOf, MADE, USED_OF } = require('../functions/balance.js')._internal;
const T = require('../functions/monitor-things.js');
const kinds = (path, d, parent) => madeOf(path, d, parent).map((x) => x.kind + ' ' + x.who);
const by = { email: 'Ana@x.io', name: 'Ana' };

test('each thing is produced by whoever made it', () => {
  assert.deepStrictEqual(kinds('projects/p', { submittedBy: by, createdAt: 5 }), ['project ana@x.io']);
  assert.deepStrictEqual(kinds('guides/g/comments/c', { by, at: 5 }), ['comment ana@x.io']);
  assert.deepStrictEqual(kinds('projectWorkspaces/p/work/w', { by, at: 5 }), ['card ana@x.io']);
  assert.deepStrictEqual(kinds('list_clusters/a', { createdBy: 'ana@x.io', createdAt: 5 }), ['listed ana@x.io']);
  assert.deepStrictEqual(kinds('guides/g/proposals/q', { by, status: 'open', kind: 'batch', changes: [{ by }, { by: { email: 'ben@x.io' } }] }), ['change ana@x.io', 'change ben@x.io']);
  assert.deepStrictEqual(kinds('boards/b/cards/c', { submittedBy: by, discussion: [{ id: 'm', body: 'hi', authorEmail: 'ben@x.io', replies: [{ id: 'r', body: 'yes', authorEmail: 'ana@x.io' }] }] }),
    ['project ana@x.io', 'comment ben@x.io', 'comment ana@x.io']);
  const listed = new Set(MADE.map((m) => m[0]));
  for (const p of ['projects/p', 'skills/s', 'benchmarks/b', 'events/e', 'introOffers/o', 'experiments/e']) madeOf(p, { submittedBy: by, createdBy: by }).forEach((x) => assert.ok(listed.has(x.kind), x.kind));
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
  assert.deepStrictEqual(kinds('changelog/v', { kind: 'edited', collection: 'guides', by, proposedBy: { email: 'ben@x.io' } }), [], 'an accepted proposal is its proposer’s');
});

test('consumed: what somebody made, never what’s only counted or a page of links', () => {
  assert.strictEqual(usedOf({ thing: 'person:U1', who: 'a@x', how: 'viewed' }), null);
  assert.strictEqual(usedOf({ thing: 'page:index.html', who: 'a@x', how: 'viewed' }), null);
  assert.strictEqual(usedOf({ thing: 'problem:p', project: 'p1', how: 'used' }), null);
  assert.strictEqual(usedOf({ thing: 'handbook:boldiquette#access', who: 'a@x', last: 3 }).thing, 'handbook:boldiquette');
  assert.strictEqual(usedOf({ thing: 'conversation:c#msg=m1', who: 'a@x', last: 3 }).kind, 'reply');
  // Every kind the monitor counts by name has its line.
  for (const t of Object.keys(T.TYPES)) assert.ok(T.TYPES[t].countOnly || t === 'page' || USED_OF[t], t);
});

test('the balance: each thing consumed once, never one’s own, only what the reader sees, since the start', () => {
  const u = (who, thing, at) => usedOf({ who, thing, last: at });
  const made = madeOf('projects/p', { submittedBy: by, createdAt: 10 }).concat(madeOf('boards/b/cards/c', { submittedBy: by, projectId: 'p', createdAt: 11 }),
    madeOf('conversations/c/messages/m', { source: 'site', createdBy: 'ana@x.io', at: 12 }, { private: false }), madeOf('introOffers/o', { by, at: 2 }));
  const used = [u('ana@x.io', 'project:p', 20), u('ana@x.io', 'conversation:c#msg=m', 20), u('ana@x.io', 'skill:s', 20), u('ana@x.io', 'skill:s', 21),
    u('ben@x.io', 'project:p', 20), u('ben@x.io', 'guide:g', 20), u('ben@x.io', 'guide:old', 3), u('cy@x.io', 'project:p', 20)];
  const all = balanceOf({ made, used }, { 'project:p': ['cy@x.io'] }, () => true, 5);
  assert.deepStrictEqual(all, { 'ana@x.io': { made: { project: 1, reply: 1 }, used: { skill: 1 } }, 'ben@x.io': { made: {}, used: { project: 1, guide: 1 } } });
  assert.deepStrictEqual(balanceOf({ made, used }, {}, (a) => a === 'guides', 5), { 'ben@x.io': { made: {}, used: { guide: 1 } } });
});

test('the plot: ratios in words, people at the same point side by side, names escaped', () => {
  const ctx = { BOLD: { escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') } }; ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/balance.js'), 'utf8'), ctx);
  const B = ctx.BoldBalance;
  assert.strictEqual(B.ratio(2, 5), '2.5 consumed for each produced');
  assert.strictEqual(B.ratio(30, 2), '15 produced for each consumed');
  assert.strictEqual(B.ratio(3, 3), 'as much of each');
  assert.strictEqual(B.ratio(0, 3), 'consumed only');
  assert.deepStrictEqual(Array.from(B.ticks(40)), [0, 1, 3, 10, 30, 100]);
  const list = B.rows({ people: { a: { made: { card: 2 }, used: {} }, b: { made: { card: 2 }, used: {} }, n: { made: {}, used: {} } } }, () => true, (e) => '<' + e);
  assert.strictEqual(list.length, 2, 'nobody with nothing');
  const svg = B.svg(list, { me: '', selected: '', classOf: () => 'pp-pan' }), at = svg.match(/cx-node[^>]*translate\(([^)]*)/g);
  assert.notStrictEqual(at[0].split('translate')[1], at[1].split('translate')[1]);
  assert.ok(!/<a[:<]/.test(svg) && svg.includes('&lt;a'));
});
