'use strict';
// Sofya's trial: whether it would speak unasked (functions/sofya-watch.js).
const test = require('node:test');
const assert = require('node:assert');
const W = require('../functions/sofya-watch.js');
const SITE = 'https://bold.example/';
const H = 3600000;

function fakeDb(docs){
  const snap = (p) => ({ exists: p in docs, id: p.split('/').pop(), ref: doc(p), data: () => docs[p] });
  const doc = (p) => ({ get: async () => snap(p), update: async (d) => { docs[p] = Object.assign({}, docs[p], d); }, delete: async () => { delete docs[p]; }, set: async (d) => { docs[p] = d; }, collection: (c) => col(p + '/' + c),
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
  const api = W({ db: fakeDb(docs), onDocumentWritten: (a, f) => f, onCall: (a, f) => f, onSchedule: (a, f) => f, HttpsError: class extends Error {}, callerEmail: () => '', isFullWrite: async (e) => e === 'pi@x.com', guideArea: (g) => 'guide-' + g, logger: { error(){} }, SITE_URL: SITE, prompts: { get: async (k) => require('../functions/prompts').seed(k) }, sofyaEndpoint: async () => ({ url: 'https://llm.bold-lab.ai/v1/chat/completions', model: 'Qwen/Qwen3.8-27B-FP8', key: 'k' }), secrets: [], post, now: () => t,
    access: { levelOf: async (p) => (o.levels || {})[p] || 'everyone' }, readingTools: () => ['search', 'my_items', 'read_page', 'find_people'].map((name) => ({ name, input_schema: {}, pageOf: () => (name === 'find_people' ? 'people' : name) })),
    runReading: async (who, name, args) => { ran.push([who.email, name]); return name === 'search' ? { results: o.found || [{ scope: 'guides', title: 'G', url: SITE + 'guide.html?guide=g' }, { scope: 'board', title: 'Secret paper', url: SITE + 'audit-board.html' }, { scope: 'comments', title: 'Secret comment', url: SITE + 'x' }] } : 'page'; } });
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
const quiet = { speak: false, why: 'No.' };
test('past posts: only a PI or admin, while it’s on; counted, then lined up and judged, each with the thread as it was', async () => {
  const s = setUp(base({ 'conversations/p': post({ at: 1 }), 'conversations/p/messages/a': { body: 'It is on the servers page', name: 'Bo', createdBy: 'bo@x.com', source: 'site', parent: 'p', at: 2 },
    'conversations/q': post({ private: true }), 'projects/w': { title: 'World models', submittedBy: { email: 'ann@x.com', name: 'Ann' } }, 'projects/old': { title: 'Old', registrationKind: 'past_paper' },
    'sofyaWatch/m-p-a': { state: 'quiet', why: 'Kept.', marks: { u: 1 } } }), [quiet]);
  await assert.rejects(s.api.askPast('ann@x.com', {}));
  assert.deepEqual(await s.api.askPast('pi@x.com', { count: true }), { n: 2 });
  assert.equal(rec(s), undefined);
  await s.api.askPast('pi@x.com', {});
  assert.equal(rec(s).state, 'waiting'); assert.equal(rec(s).answered.name, 'Bo');
  await s.api.judgeWaiting();
  assert.equal(rec(s).state, 'quiet'); assert.equal(s.docs['sofyaWatch/j-w'].state, 'quiet'); assert.equal(s.docs['sofyaWatch/m-p-a'].why, 'Kept.');
  const asked = s.asked.map((x) => x.messages[1].content).filter((x) => /GPU time/.test(x));
  assert.equal(asked.length, 1); assert.doesNotMatch(asked[0], /servers page/);
  assert.equal((await s.api.askPast('pi@x.com', { count: true })).n, 0);
  s.docs['settings/sofyaWatch'] = { on: false };
  await assert.rejects(s.api.askPast('pi@x.com', {}));
});
test('past ones that fail are tried three times; stopped, none is', async () => {
  const s = setUp(base({ 'sofyaWatch/m-p-post': { kind: 'message', pid: 'p', mid: '', state: 'waiting', at: 5 } }), ['Hm.']);
  for (const [state, tries] of [['waiting', 1], ['waiting', 2], ['failed', 3]]) { await s.api.judgeWaiting(); assert.deepEqual([rec(s).state, rec(s).tries], [state, tries]); }
  const off = setUp(base({ 'settings/sofyaWatch': { on: false }, 'sofyaWatch/m-p-post': { kind: 'message', pid: 'p', mid: '', state: 'waiting', at: 5 } }), [quiet]);
  await off.api.judgeWaiting(); assert.equal(off.asked.length, 0);
});
test('its own thread never comes up in its search', async () => {
  const docs = base({ 'conversations/p': post() }); docs['conversations/p'].title = 'GPUs';
  const s = setUp(docs, [{ tool: 'search' }, quiet], { found: [{ scope: 'conversations', title: 'Itself', url: SITE + 'conversations.html#post=p' }, { scope: 'conversations', title: 'Another', url: SITE + 'conversations.html#post=q' }] });
  await s.api.conversation('p', null, docs['conversations/p']);
  const got = s.asked[1].messages.filter((m) => m.role === 'tool')[0].content;
  assert.match(got, /Another/); assert.doesNotMatch(got, /Itself/);
});
test('what’s said to Sofya isn’t on it: the first answer to its message, or on a card while it builds it', async () => {
  const s = setUp(base({ 'conversations/p/messages/s': { body: 'Hello', createdBy: '', source: 'agent', agent: 'sofya', at: 6 }, 'conversations/p/messages/a': { body: 'And what else is there?', name: 'Bo', createdBy: 'bo@x.com', source: 'site', parent: 's', at: 7 } }), [quiet]);
  await s.api.message('p', 'a', null, s.docs['conversations/p/messages/a']);
  assert.equal(s.docs['sofyaWatch/m-p-a'], undefined); assert.equal(s.asked.length, 0);
  const card = (column, movedAt) => base({ 'conversations/p': post({ from: { on: 'card/w/c' } }), 'conversations/p/messages/a': { body: 'Where is the preview?', name: 'Bo', createdBy: 'bo@x.com', source: 'site', parent: 'p', at: 7 },
    'projectWorkspaces/w/work/c': { column, movedAt }, 'projectWorkspaces/w/work/c/build/session': { model: 'sofya', at: 6 } });
  for (const [docs, n] of [[card('doing', 1), 0], [card('done', 8), 0], [card('done', 6), 1]]) {
    const c = setUp(docs, [quiet]); await c.api.message('p', 'a', null, docs['conversations/p/messages/a']); assert.equal(c.asked.length, n);
  }
});
test('a comment on a guide is judged, with the part it’s on; not where not all of BOLD looks, nor an agent’s; removed, it goes', async () => {
  const c = { partId: 'x', quote: 'ask Pat', text: 'Is this still the right person?', by: { email: 'ann@x.com', name: 'Ann' }, at: 5 };
  const docs = () => base({ 'guides/g': { title: 'GPUs', parts: [{ id: 'x', title: 'Access', body: 'To get in, ask Pat.' }] }, 'guides/g/comments/c1': c });
  const s = setUp(docs(), [quiet]);
  await s.api.comment('guides', 'g', 'c1', null, c);
  assert.equal(s.docs['sofyaWatch/c-guides-g-c1'].state, 'quiet'); assert.match(s.asked[0].messages[1].content, /To get in[\s\S]*ask Pat[\s\S]*Ann: Is this still/);
  await s.api.comment('guides', 'g', 'c2', null, { text: 'No, it’s Bo these days', parent: 'c1', by: { email: 'bo@x.com', name: 'Bo' }, at: 6 });
  assert.equal(s.docs['sofyaWatch/c-guides-g-c1'].answered.name, 'Bo');
  await s.api.comment('guides', 'g', 'c1', c, null);
  assert.equal(s.docs['sofyaWatch/c-guides-g-c1'], undefined);
  const shut = setUp(docs(), [quiet], { levels: { 'guide-g': 'internal' } });
  await shut.api.comment('guides', 'g', 'c1', null, c); await shut.api.askPast('pi@x.com', {});
  assert.equal(shut.docs['sofyaWatch/c-guides-g-c1'], undefined);
  const ai = setUp(docs(), [quiet]); await ai.api.comment('guides', 'g', 'c1', null, Object.assign({}, c, { agent: 'sofya' })); assert.equal(ai.asked.length, 0);
});
test('its experiment reads as it began: read_page without `part`, whatever the tool takes elsewhere', () => {
  const t = { name: 'read_page', description: 'In full; or one part of it.', input_schema: { type: 'object', properties: { page: {}, part: {} }, required: ['page'] } };
  assert.deepEqual(W.asItWas(t), { name: 'read_page', description: 'In full.', input_schema: { type: 'object', properties: { page: {} }, required: ['page'] } });
  assert.ok(t.input_schema.properties.part);
});
