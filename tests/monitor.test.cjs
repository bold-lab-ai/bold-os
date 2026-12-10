// The monitor (functions/monitor.js, monitor-things.js): what a page is, what counts, who's left out.
const test = require('node:test');
const assert = require('node:assert');
const T = require('../functions/monitor-things.js');
const M = require('../functions/monitor.js')._internal;

test('a page’s thing comes from its address; a new page is monitored, a private one never', () => {
  const at = (u) => { const x = new URL(u, 'https://x.io/bold-os/'); return T.pageThing(x.pathname, x.search, x.hash); };
  assert.strictEqual(at('problem.html?problem=ak-1'), 'problem:ak-1');
  assert.strictEqual(at('project.html#id=p1&board=b&tab=work'), 'project:p1');
  assert.strictEqual(at('audit-board.html#board=iclr&card=c1'), 'paper:iclr/c1');
  assert.strictEqual(at('boldiquette.html#access'), 'handbook:boldiquette');
  assert.strictEqual(at('get-started.html'), 'guide:get-started-at-bold');
  assert.strictEqual(at('conversations.html#topic=ideas&post=c9'), 'conversation:c9');
  assert.strictEqual(at('some-new-page.html'), 'page:some-new-page.html');
  assert.strictEqual(at('./'), 'page:index.html');
  assert.strictEqual(at('skill.html?new'), '', 'a form for a new one');
  for (const p of T.NEVER) assert.strictEqual(at(p), '', p);
});

test('a thing that isn’t one is refused', () => {
  for (const t of ['', 'x:1', 'problem:', 'page:../x', 'guide:a/b', 'paper:a/b/c', 'guide:..', 'constructor:a', 'guide:a b']) assert.ok(!T.valid(t), t);
  assert.deepStrictEqual(T.parse('guide:a#c=1').part, 'c=1');
});

test('a link says what opening it is; the site’s own pages are nothing', () => {
  assert.strictEqual(T.linkKind('https://docs.google.com/presentation/d/1', 'x.io'), 'slides');
  assert.strictEqual(T.linkKind('https://github.com/a/b', 'x.io'), 'code');
  assert.strictEqual(T.linkKind('https://x.io/projects.html', 'x.io'), '');
  assert.strictEqual(T.linkKind('mailto:a@b', 'x.io'), '');
});

test('numbers: each person once, never whoever made it', () => {
  const t = M.tallyOf([
    { who: 'a@x', how: 'viewed', last: 1 }, { who: 'b@x', how: 'viewed', last: 1 }, { who: 'own@x', how: 'viewed', last: 1 },
    { who: 'a@x', how: 'used', did: 'copied', last: 1 }, { who: 'a@x', how: 'used', did: 'agent', last: 5 }, { project: 'p', how: 'used', did: 'explores', at: 3 },
    { who: 'own@x', how: 'used', did: 'file', last: 9 },
  ], M.makersOf({ createdBy: 'Own@x' }));
  assert.deepStrictEqual([t.viewed, t.used], [2, 2]);
  assert.deepStrictEqual(t.viewers.sort(), ['a@x', 'b@x']);
  assert.deepStrictEqual(t.people.map((u) => [u.who, u.did]), [['a@x', 'agent']]);
  assert.deepStrictEqual(t.projects.map((u) => u.project), ['p']);
});

test('what documents say: problems explored, part of, replies, decisions', () => {
  const did = (p, d) => M.usesOf(p, d).map((u) => [u.thing, u.who || u.project, u.did]);
  assert.deepStrictEqual(did('projects/c1', { projectId: 'p', problems: ['ak-1'], parents: ['m'] }), [['problem:ak-1', 'p', 'explores'], ['project:m', 'p', 'part-of']]);
  assert.deepStrictEqual(did('conversations/c/messages/m', { createdBy: 'A@x' }), [['conversation:c', 'a@x', 'replied']]);
  assert.deepStrictEqual(did('branches/b', { status: 'open', by: { email: 'a@x' } }), []);
  assert.deepStrictEqual(M.useOf({ kind: 'presented', thing: 'project:p', thing2: 'event:e', at: 1 }), { thing: 'event:e', project: 'p', did: 'presented', at: 1 });
  assert.strictEqual(M.useOf({ kind: 'edited', thing: 'guide:g', from: 'a@x' }), null, 'making isn’t using');
});

test('an agent’s call is its person using that thing', () => {
  assert.strictEqual(M.agentThing('get_skill', { name: 's' }), 'skill:s');
  assert.strictEqual(M.agentThing('resources/read', { uri: 'bold://guide/a-b' }), 'guide:a-b');
  assert.strictEqual(M.agentThing('letters', { id: '1' }), '');
  assert.strictEqual(M.agentThing('resources/read', { uri: 'bold://person/U1' }), '');
});

test('private or hidden content isn’t monitored', () => {
  for (const d of [null, { private: true }, { hidden: true }, { visibleTo: 'exec' }]) assert.ok(!M.isOpen(d));
  assert.ok(M.isOpen({ private: false, hidden: false }));
});

test('every did has words, and every type an area', () => {
  for (const d of T.BROWSER_DID.concat(['agent', 'reviewed', 'commented', 'replied', 'read', 'decided', 'explores', 'part-of', 'presented', 'subscribed'])) assert.ok(T.DID[d], d);
  for (const k of Object.keys(T.TYPES)) { assert.ok(T.TYPES[k].area, k); assert.ok(T.usedTip(k).length < 220, k); }
});
