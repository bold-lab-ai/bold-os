'use strict';
// Sofya's trial: whether it would speak unasked (functions/sofya-watch.js).
const test = require('node:test');
const assert = require('node:assert');
const W = require('../functions/sofya-watch.js');
const SITE = 'https://bold.example/';
const H = 3600000;

function fakeDb(docs){
  const snap = (p) => ({ exists: p in docs, id: p.split('/').pop(), ref: doc(p), data: () => docs[p] });
  const doc = (p) => ({ get: async () => snap(p), update: async (d) => { docs[p] = Object.assign({}, docs[p], d); }, delete: async () => { delete docs[p]; }, collection: (c) => col(p + '/' + c),
    create: async (d) => { if (p in docs) throw Object.assign(new Error('there'), { code: 6 }); docs[p] = d; } });
  const test1 = (x, [k, op, v]) => op === '==' ? x[k] === v : op === 'in' ? v.includes(x[k]) : x[k] > v;
  const col = (p, w = []) => ({ doc: (id) => doc(p + '/' + id), where: (...c) => col(p, w.concat([c])),
    get: async () => ({ docs: Object.keys(docs).filter((k) => k.startsWith(p + '/') && k.slice(p.length + 1).indexOf('/') < 0 && w.every((c) => test1(docs[k], c))).map(snap) }) });
  return { doc, collection: (c) => col(c) };
}
function setUp(docs, said, o = {}){
  let t = 1e9; const asked = [], ran = [];
  let i = 0;
  const post = async (url, init) => { asked.push(JSON.parse(init.body)); const m = said[Math.min(i++, said.length - 1)]; return { ok: true, status: 200, json: async () => ({ choices: [{ message: typeof m === 'object' && m.tool ? { content: '', tool_calls: [{ id: 'c', function: { name: m.tool, arguments: JSON.stringify(m.args || {}) } }] } : { content: typeof m === 'string' ? m : JSON.stringify(m) } }] }) }; };
  const api = W({ db: fakeDb(docs), onDocumentWritten: (a, f) => f, logger: { error(){} }, SITE_URL: SITE, sofyaKey: () => 'k', secrets: [], post, now: () => t,
    access: { levelOf: async (p) => (o.levels || {})[p] || 'everyone' }, readingTools: () => ['search', 'my_items', 'read_page', 'find_people'].map((name) => ({ name, input_schema: {}, pageOf: () => (name === 'find_people' ? 'people' : name) })),
    runReading: async (who, name, args) => { ran.push([who.email, name]); return name === 'search' ? { results: [{ scope: 'guides', title: 'G', url: SITE + 'guide.html?guide=g' }, { scope: 'board', title: 'Secret paper', url: SITE + 'audit-board.html' }, { scope: 'comments', title: 'Secret comment', url: SITE + 'x' }] } : 'page'; } });
  return { docs, api: api._, asked, ran, later: (ms) => { t += ms; } };
}
const post = (more) => Object.assign({ title: 'GPUs', body: 'Where do I ask for GPU time?', name: 'Ann', createdBy: 'ann@x.com', source: 'site', private: false, at: 5 }, more);
const base = (more) => Object.assign({ 'settings/sofyaWatch': { on: true }, 'conversations/p': post() }, more);
const yes = { speak: true, reason: 'question', why: 'Asked.', evidence: [SITE + 'guide.html?guide=g'], answer: 'See the guide, @[Bo](U1).' };
const rec = (s) => s.docs['sofyaWatch/m-p-post'];
async function run(docs, said, o){ const s = setUp(docs, said, o); await s.api.conversation('p', null, docs['conversations/p']); return s; }

test('a question: judged as it arrives; it would answer with the page it read; nothing is posted; once only', async () => {
  const s = setUp(base(), [{ tool: 'search' }, yes]);
  await s.api.conversation('p', null, post());
  await s.api.conversation('p', null, post());
  assert.equal(s.asked.length, 2);
  assert.equal(rec(s).state, 'spoke'); assert.equal(rec(s).answer, 'See the guide, @Bo.');
  assert.ok(!Object.keys(s.docs).some((k) => /messages/.test(k)));
});
test('it reads as nobody in particular, and no more than all of BOLD sees', async () => {
  const s = await run(base(), [{ tool: 'search' }, { tool: 'my_items' }, { speak: false, why: 'No.' }], { levels: { people: 'internal' } });
  assert.deepEqual(s.ran, [['sofya@nobody.invalid', 'search']]);
  const got = s.asked[2].messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(got[0], /guide=g/); assert.doesNotMatch(got[0], /Secret/); assert.match(got[1], /^Error/);
  assert.deepEqual(s.asked[0].tools.map((t) => t.function.name), ['search', 'read_page']);
  assert.equal(rec(s).state, 'quiet');
});
test('no page behind it, or no reason, or not JSON: quiet, or failed', async () => {
  assert.equal(rec(await run(base(), [yes])).state, 'quiet');   // it never read that page
  assert.equal(rec(await run(base(), [{ tool: 'search' }, Object.assign({}, yes, { reason: 'nice' })])).state, 'quiet');
  assert.equal(rec(await run(base(), [{ tool: 'search' }, Object.assign({}, yes, { evidence: ['https://elsewhere.example/'] })])).state, 'quiet');
  assert.equal(rec(await run(base(), ['Hm, well.'])).state, 'failed');
});
test('a reply already there: Sofya still judges it, seeing it', async () => {
  const s = await run(base({ 'conversations/p/messages/a': { body: 'Ask Pat', name: 'Bo', createdBy: 'bo@x.com', at: 4 } }), [{ speak: false, why: 'Answered.' }]);
  assert.equal(rec(s).state, 'quiet'); assert.equal(s.asked.length, 1); assert.match(s.asked[0].messages[1].content, /Ask Pat/);
});
test('never lined up: off, private, Internal Review, an agent tagged, by an agent, or where not all of BOLD looks', async () => {
  const none = async (docs, o) => assert.equal(rec(await run(docs, [yes], o)), undefined);
  await none(base({ 'settings/sofyaWatch': { on: false } }));
  await none(base({ 'conversations/p': post({ private: true }) }));
  await none(base({ 'conversations/p': post({ from: { on: 'review/b/c' } }) }));
  await none(base({ 'conversations/p': post({ body: '@[Sofya](agent:sofya) where do I ask?' }) }));
  await none(base({ 'conversations/p': post({ viaAgent: true }) }));
  await none(base({ 'conversations/p': post({ source: 'slack' }) }));
  await none(base(), { levels: { conversations: 'internal' } });
});
test('made private or removed, nothing of it stays', async () => {
  const s = await run(base(), [{ tool: 'search' }, yes]);
  await s.api.conversation('p', post(), post({ private: true }));
  assert.equal(rec(s), undefined);
});
test('a person answering later is noted; a project’s overlap is found at once', async () => {
  const s = await run(base(), [{ tool: 'search' }, yes]);
  await s.api.message('p', 'm', null, { body: 'Ask Pat, I think', name: 'Bo', createdBy: 'bo@x.com', source: 'site', at: 9 });
  assert.equal(rec(s).answered.name, 'Bo');
  const p = setUp(base({ 'projects/w': { title: 'World models', submittedBy: { email: 'ann@x.com', name: 'Ann' } } }), [{ tool: 'search' }, Object.assign({}, yes, { reason: 'overlap' })]);
  await p.api.project('w', null, p.docs['projects/w']);
  assert.equal(p.docs['sofyaWatch/j-w'].reason, 'overlap');
});
test('no daily limit: the 41st of a day is judged too', async () => {
  const docs = base();
  for (let i = 0; i < 40; i++) docs['sofyaWatch/x' + i] = { judgedAt: 1e9 - 1000, state: 'quiet', why: 'No.' };
  assert.equal((await run(docs, [{ speak: false }])).asked.length, 1);
});
test('a person replying later is noted, whatever Sofya decided', async () => {
  const s = await run(base(), [{ speak: false, why: 'No.' }]);
  await s.api.message('p', 'm', null, { body: 'Ask Pat', name: 'Bo', createdBy: 'bo@x.com', source: 'site', at: 9 });
  assert.equal(rec(s).answered.name, 'Bo');
});
