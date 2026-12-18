'use strict';
// BOLD's AI agents (functions/agent-list.js) and tagging one (functions/agent-tags.js).
const test = require('node:test');
const assert = require('node:assert');
const L = require('../functions/agent-list.js');
const T = require('../functions/agent-tags.js');

// A small Firestore: documents by path, enough for agent-tags.
function fakeDb(docs){
  let n = 0;
  const snap = (path) => ({ exists: path in docs, id: path.split('/').pop(), ref: doc(path), data: () => docs[path] });
  const put = (path, d) => { const x = docs[path] = Object.assign({}, docs[path]); Object.keys(d).forEach((k) => { const p = k.split('.'); if (p.length > 1) x[p[0]] = Object.assign({}, x[p[0]], { [p[1]]: d[k] }); else x[k] = d[k]; }); };
  const doc = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path), update: async (d) => put(path, d), set: async (d) => put(path, d), collection: (c) => col(path + '/' + c) });
  const col = (path, wheres) => ({
    doc: (id) => doc(path + '/' + (id || 'new' + (++n))), add: async (d) => { docs[path + '/new' + (++n)] = d; },
    where: (k, _, v) => col(path, (wheres || []).concat([[k, v]])),
    get: async () => ({ docs: Object.keys(docs).filter((p) => p.startsWith(path + '/') && p.slice(path.length + 1).indexOf('/') < 0 && (wheres || []).every(([k, v]) => docs[p][k] === v)).map(snap) }),
  });
  return { docs, doc, collection: (c) => col(c), runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d) => r.set(d), update: (r, d) => r.update(d) }) };
}
const TOOLS = ['search', 'read_page', 'my_items', 'comments'].map((name) => ({ name, description: '', inputSchema: {}, write: name === 'comments', run: async (who) => ({ who: who.email, name, mail: 'x@y.com' }) }));
function setUp(docs, o){
  const db = fakeDb(docs), asked = [];
  const post = async (url, init) => { const body = JSON.parse(init.body); asked.push({ url, body }); const m = (o && o.say && o.say(body)) || { content: 'Forty-two, @[Ann](U1).' }; return { ok: m.status === undefined, status: m.status || 200, json: async () => m.status ? { error: { message: 'no' } } : { choices: [{ message: m }] } }; };
  const api = require('../functions/agent-tags.js')({ db, post, onDocumentCreated: (a, f) => f, onCall: (f) => f, FieldValue: { serverTimestamp: () => 99 }, logger: { error(){} }, guideArea: () => 'guides',
    access: { levelOf: async (p) => ((o && o.levels) || {})[p] || 'everyone', can: async () => true }, claudeKey: async () => 'k', keyFor: async () => 'k', prompts: { get: async (k) => require('../functions/prompts').seed(k) }, sofyaEndpoint: async () => ({ url: 'https://llm.bold-lab.ai/v1/chat/completions', model: 'Qwen/Qwen3.8-27B-FP8', key: 'k' }), secrets: [],
    chatTools: () => ['search', 'read_page', 'my_items'].map((name) => ({ name, description: '', input_schema: {} })), runChatTool: async (who, name) => ({ who: who.email, name, mail: 'x@y.com' }),
    agentActions: require('../functions/agent-actions.js')({ db, logger: { error(){} }, agentName: () => 'Jude', api: { list: async () => TOOLS, named: async (who, name) => TOOLS.find((t) => t.name === name), describe: async () => ({}), log(){} } }) });
  return { db, asked, api };
}
const msg = (body, more) => Object.assign({ body, createdBy: 'ann@x.com', name: 'Ann', source: 'site', at: 5 }, more);
const conv = (body, more, post) => ({ 'conversations/p': Object.assign({ title: 'Tea', body: 'When?', name: 'Bo', createdBy: 'bo@x.com', at: 1 }, post), 'conversations/p/messages/m': msg(body, more), 'agents/gpt': { ready: true } });
const run = async (docs, o) => { const s = setUp(docs, o); await s.api._.inConversation('p', 'm', docs['conversations/p/messages/m']); s.reply = Object.values(s.db.docs).filter((d) => d.source === 'agent')[0]; s.state = s.db.docs['conversations/p/messages/m'].agents; return s; };

test('the list: each agent, and whether it has a key', () => {
  const by = (saved) => Object.fromEntries(L.merge(saved).map((a) => [a.id, a]));
  assert.deepEqual(Object.keys(by({})), ['sofya', 'claude', 'gpt', 'gemini']);
  assert.equal(by({}).gpt.ready, false);
  assert.equal(by({ gpt: { ready: true } }).gpt.ready, true);
  assert.ok(L.AGENTS.every((a) => !('model' in a) && (a.id === 'sofya' || L.MODELS[a.id].chat)));
});
test('a tag names an agent; a person’s doesn’t; both read as @Name', () => {
  assert.deepEqual(L.tagged('@[Jude](agent:sofya) and @[GPT](agent:gpt) @[Jude](agent:sofya) @[Ann](U1) @[X](agent:nope)'), ['sofya', 'gpt']);
  assert.equal(L.untag('@[Jude](agent:sofya) @[Ann](U1)'), '@Jude @Ann');
});
test('asked only by a person, on the site, just now', () => {
  const t = '@[Jude](agent:sofya) hi';
  assert.deepEqual(T.asks(msg(t)), ['sofya']);
  assert.deepEqual(T.asks(msg(t, { source: 'comment', said: true })), ['sofya']);
  for (const more of [{ viaAgent: true }, { createdBy: '' }, { source: 'agent' }, { source: 'slack' }, { source: 'comment' }]) assert.deepEqual(T.asks(msg(t, more)), []);
});
test('Jude answers in the thread, reading as whoever tagged it; its answer tags nobody and shows no email', async () => {
  let first = true;
  const s = await run(conv('@[Jude](agent:sofya) how?'), { say: () => { if (first) { first = false; return { content: '', tool_calls: [{ id: 'c', function: { name: 'my_items', arguments: '{}' } }] }; } } });
  assert.deepEqual([s.reply.parent, s.reply.agent, s.reply.createdBy, s.reply.name], ['m', 'sofya', '', 'Jude']);
  assert.equal(s.reply.body, 'Forty-two, @Ann.');
  assert.equal(s.state.sofya.state, 'done');
  assert.match(s.asked[0].url, /llm\.bold-lab\.ai/);
  assert.equal(s.asked[0].body.tools.length, 4);
  const tool = s.asked[1].body.messages.filter((m) => m.role === 'tool')[0].content;
  assert.match(tool, /ann\[?|email/); assert.doesNotMatch(tool, /x@y\.com/);
  assert.match(s.asked[0].body.messages[1].content, /Bo: Tea\nWhen\?\n\nAnn: @Jude how\?/);
});
test('GPT reads only what everyone in BOLD sees', async () => {
  let n = 0;
  const call = (name, args) => ({ content: '', tool_calls: [{ id: 'c' + n, function: { name, arguments: JSON.stringify(args) } }] });
  const s = await run(conv('@[GPT](agent:gpt) how?'), { levels: { guides: 'internal' }, say: () => { n++; return n === 1 ? call('my_items', {}) : n === 2 ? call('read_page', { page: 'secret-guide' }) : n === 3 ? call('read_page', { page: 'boldiquette' }) : null; } });
  assert.match(s.asked[0].url, /api\.openai\.com/);
  assert.deepEqual(s.asked[0].body.tools.map((t) => t.function.name), ['read_page']);
  const got = s.asked[3].body.messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(got[0], /^Error: No such tool/); assert.match(got[1], /^Error: Not everyone/); assert.match(got[2], /read_page/);
});
test('in Internal Review, Jude answers and GPT doesn’t', async () => {
  const docs = () => Object.assign(conv('@[Jude](agent:sofya) @[GPT](agent:gpt) how?', {}, { from: { kind: 'review', on: 'review/b/c' } }), { 'boards/b/cards/c': { title: 'A paper', abstract: 'On tea' } });
  const s = await run(docs());
  assert.equal(s.state.gpt.state, 'failed'); assert.match(s.state.gpt.error, /Internal Review/);
  assert.equal(s.state.sofya.state, 'done');
  assert.equal(s.asked.length, 1); assert.match(s.asked[0].body.messages[1].content, /On tea/);
});
test('not set up, or over the day’s number: it says so and asks nobody', async () => {
  const gem = await run(conv('@[Gemini](agent:gemini)'));
  assert.match(gem.state.gemini.error, /isn’t set up/);
  const day = require('../functions/home-letter').londonNow().date;
  const full = await run(Object.assign(conv('@[Jude](agent:sofya)'), { 'chatCounts/ann@x.com': { day, n: 60 } }));
  assert.equal(full.state.sofya.state, 'failed'); assert.equal(full.asked.length, 0);
});
test('the trigger firing twice gets one answer; a refused key says so', async () => {
  const docs = conv('@[Jude](agent:sofya)'), s = setUp(docs), d = docs['conversations/p/messages/m'];
  await s.api._.inConversation('p', 'm', d); await s.api._.inConversation('p', 'm', d);
  assert.equal(s.asked.length, 1);
  const bad = await run(conv('@[GPT](agent:gpt)'), { say: () => ({ status: 401 }) });
  assert.equal(bad.state.gpt.error, 'GPT’s API key doesn’t work.');
});
test('the card’s own building agent isn’t asked twice', async () => {
  const docs = Object.assign(conv('@[Jude](agent:sofya) @[GPT](agent:gpt)', {}, { from: { on: 'card/p/k' } }), { 'projectWorkspaces/p/work/k': { title: 'A card', column: 'doing' }, 'projectWorkspaces/p/work/k/build/session': { model: 'sofya' } });
  const s = await run(docs);
  assert.equal(s.state.sofya, undefined); assert.equal(s.state.gpt.state, 'done');
});
test('a guide’s comment is answered under its thread', async () => {
  const docs = { 'guides/g': { title: 'G', parts: [{ id: 'a', title: 'A', body: 'The words.' }] }, 'guides/g/comments/r': { partId: 'a', quote: 'words', text: 'Hm', by: { email: 'bo@x.com', name: 'Bo' }, at: 1 }, 'guides/g/comments/c': { partId: 'a', parent: 'r', text: '@[Jude](agent:sofya) why?', by: { email: 'ann@x.com', name: 'Ann' }, at: 2 } };
  const s = setUp(docs);
  await s.api._.onComment('guides', 'g', 'c', docs['guides/g/comments/c']);
  const r = Object.values(docs).filter((d) => d.agent)[0];
  assert.deepEqual([r.parent, r.agent, r.by.name], ['r', 'sofya', 'Jude']);
  assert.match(s.asked[0].body.messages[1].content, /The words\.[\s\S]*Bo: Hm\n\nAnn: @Jude why\?/);
  await s.api._.onComment('guides', 'g', 'n', r);
  assert.equal(s.asked.length, 1);
});
test('a long thread keeps its first message and its last', () => {
  const t = T.transcript([{ name: 'A', text: 'start' }].concat(Array.from({ length: 50 }, (_, i) => ({ name: 'B', text: 'x'.repeat(2000) + i })), [{ name: 'C', text: 'end' }]));
  assert.ok(t.length < 41000); assert.match(t, /^A: start\n\n\[earlier messages left out\]/); assert.match(t, /C: end$/);
});
test('the agents people have: whose each is, with no email; one with no owner goes by its own name', () => {
  const { agentRows } = require('../functions/api.js');
  const rows = agentRows([{ id: 'h1', email: 'bo@x.com', label: 'Claude Code', write: true, prefix: 'bold_ab' }, { id: 'h2', email: 'ANN@x.com', label: 'Codex' }, { label: 'Wanderer' }, { email: 'gone@x.com', label: 'Old' }, { email: 'bo@x.com', label: 'Off', revoked: true }],
    [{ _id: 'U1', name: 'Ann', email: 'ann@x.com' }, { _id: 'U2', name: 'Bo', email: 'Bo@x.com' }]);
  assert.deepEqual(rows.map((r) => [r.owner, r.ownerId, r.name, r.acts]), [['', '', 'Wanderer', false], ['Ann', 'U1', 'Codex', false], ['Bo', 'U2', 'Claude Code', true]]);
  assert.doesNotMatch(JSON.stringify(rows), /@|bold_ab/);
  assert.deepEqual(rows.map((r) => r.id), ['', 'h2', 'h1']);   // each opens its page, agent.html?id=
});
test('Jude answers the first direct reply to its message, untagged; no other reply, and no other agent', async () => {
  const by = (agent, parentMore) => Object.assign(conv('And why?', { parent: 's' }), { 'conversations/p/messages/s': Object.assign({ body: 'Forty-two', createdBy: '', name: 'X', source: 'agent', agent, parent: 'p', at: 2 }, parentMore) });
  const yes = await run(by('sofya'));
  assert.deepEqual([yes.state.sofya.state, yes.asked.length], ['done', 1]);
  assert.match(yes.asked[0].body.messages[0].content, /Ann replied to you/);
  const answer = Object.values(yes.db.docs).filter((d) => d.source === 'agent' && d.parent === 'm');
  assert.equal(answer.length, 1);
  assert.equal((await run(by('sofya', { source: 'bold-llm', agent: undefined }))).asked.length, 1);
  assert.equal((await run(by('gpt'))).asked.length, 0);
  assert.equal((await run(by('sofya', { source: 'build' }))).asked.length, 0);
  // A second reply to it, and a reply to a person's reply: a tag is needed.
  const earlier = msg('First!', { parent: 's', at: 3, name: 'Bo', createdBy: 'bo@x.com' });
  assert.equal((await run(Object.assign(by('sofya'), { 'conversations/p/messages/e': earlier }))).asked.length, 0);
  assert.equal((await run(Object.assign(by('sofya'), { 'conversations/p/messages/e': earlier, 'conversations/p/messages/m': msg('Hm', { parent: 'e' }) }))).asked.length, 0);
  // Someone's own agent replying first doesn't count, and isn't answered.
  assert.equal((await run(Object.assign(by('sofya'), { 'conversations/p/messages/e': Object.assign({}, earlier, { viaAgent: true }) }))).asked.length, 1);
  assert.equal((await run(Object.assign(by('sofya'), { 'conversations/p/messages/m': msg('Hm', { parent: 's', viaAgent: true }) }))).asked.length, 0);
  // Another agent tagged in the reply: that one answers, alone.
  const gpt = await run(Object.assign(by('sofya'), { 'conversations/p/messages/m': msg('@[GPT](agent:gpt) you?', { parent: 's' }) }));
  assert.deepEqual(Object.keys(gpt.state), ['gpt']);
});
test('Jude, tagged, asks to do something: it waits for whoever tagged it, under the answer', async () => {
  let n = 0;
  const s = await run(conv('@[Jude](agent:sofya) comment on it'), { say: () => (n++ ? undefined : { content: '', tool_calls: [{ id: 'c', function: { name: 'comments', arguments: '{"action":"add","page":"g","text":"Hi"}' } }] }) });
  assert.equal(s.reply.actions.length, 1);
  const a = s.db.docs['agentActions/' + s.reply.actions[0]];
  assert.deepEqual([a.for, a.status, a.title], ['ann@x.com', 'waiting', 'Add a comment']);
  assert.match(s.asked[1].body.messages.filter((m) => m.role === 'tool')[0].content, /^Not done/);
  assert.deepEqual(T.asks(msg('@[Jude](agent:sofya) hi', { byAgent: { agent: 'sofya' } })), []);   // what it wrote never wakes it
});

test('agents are members: role Agent, Jude in BOLD-exec and those outside BOLD in BOLD-associate, made once; what is changed on People stays', async () => {
  const docs = { ['members/' + L.emailOf('claude')]: { category: 'internal', role: 'Agent' } };
  const at = (p) => ({ get: async () => ({ exists: p in docs, data: () => docs[p] }), set: async (d) => { docs[p] = d; } });
  const db = { collection: (c) => ({ doc: (id) => at(c + '/' + id) }) };
  await L.ensure(db, 5);
  assert.deepEqual(docs['people/agent-sofya'], { name: 'Jude', email: 'sofya@agents.invalid', agent: 'sofya' });
  const m = docs['members/sofya@agents.invalid'];
  assert.equal(m.role, 'Agent'); assert.equal(m.category, 'exec'); assert.equal(docs['members/gpt@agents.invalid'].category, 'associate');
  assert.equal(docs['members/claude@agents.invalid'].category, 'internal');
  assert.equal(Object.keys(docs).length, L.IDS.length * 2);
});
test('an agent’s address is known as one, and who wrote a message: a person, or which agent', () => {
  assert.ok(L.isAgent('Jude@agents.invalid')); assert.ok(!L.isAgent('sofya@example.com')); assert.ok(!L.isAgent('')); assert.equal(L.emailOf('nobody'), '');
  assert.equal(L.writerOf({ createdBy: '', source: 'agent', agent: 'gpt' }), 'gpt'); assert.equal(L.writerOf({ createdBy: '', source: 'build', model: 'sofya' }), 'sofya');
  assert.equal(L.writerOf({ createdBy: '', source: 'bold-llm' }), 'sofya'); assert.equal(L.writerOf({ createdBy: 'a@x.com', agent: 'sofya' }), ''); assert.equal(L.writerOf({ createdBy: '', source: 'slack' }), '');
});
test('rating an answer of Jude’s: by whoever reads it, theirs alone, taken back; nobody else’s message, nor a private one they’re not in', async () => {
  const T = require('../functions/agent-tags.js'), DEL = Symbol('del'), HttpsError = class extends Error {};
  const docs = { 'conversations/p': { private: false }, 'conversations/p/messages/s': { createdBy: '', source: 'agent', agent: 'sofya', parent: 'a', votes: { u1: -1 } }, 'conversations/p/messages/a': { createdBy: 'ann@x.com', source: 'site' },
    'conversations/q': { private: true, createdBy: 'bo@x.com', readers: ['U2'] }, 'conversations/q/messages/s': { createdBy: '', source: 'bold-llm' }, 'people/U1': { email: 'ann@x.com', slackId: 'U1' }, 'people/U2': { email: 'cy@x.com', slackId: 'U2' },
    'sofyaWatch/m-p-a': { state: 'quiet', marks: { u9: { should: 'yes' } } },
    'guides/g/comments/c': { agent: 'sofya', by: { email: '', name: 'Jude' } } };
  const doc = (p) => ({ get: async () => ({ id: p.split('/').pop(), data: () => docs[p] }), collection: (c) => col(p + '/' + c),
    update: async (d) => { for (const k of Object.keys(d)) { const [f, u] = k.split('.'), m = docs[p][f] = Object.assign({}, docs[p][f]); if (d[k] === DEL) delete m[u]; else m[u] = d[k]; } } });
  const col = (p) => ({ doc: (id) => doc(p + '/' + id), where: (f, op, v) => ({ get: async () => ({ docs: Object.keys(docs).filter((k) => k.startsWith(p + '/') && docs[k][f] === v).map((k) => ({ id: k.split('/').pop(), data: () => docs[k] })) }) }) });
  const { rate } = T({ db: { collection: col, runTransaction: (f) => f({ get: (r) => r.get(), update: (r, d) => r.update(d) }) }, onDocumentCreated: (a, f) => f, onCall: (f) => f, HttpsError, callerEmail: () => '', FieldValue: { delete: () => DEL }, logger: {}, guideArea: () => 'guides',
    access: { requireAccess: async (e, area) => { if (e === 'out@x.com') throw new HttpsError('no'); }, can: async (e) => e === 'ann@x.com' }, secrets: [] })._;
  await rate('ann@x.com', 'u1', 'Ann', { path: 'conversations/p/messages/s', should: 'no', rating: 'up' });
  const m = docs['conversations/p/messages/s'];
  assert.equal(m.marks.u1.should, 'no'); assert.equal(m.marks.u1.rating, 'up'); assert.equal(m.marks.u1.name, 'Ann'); assert.equal(m.votes.u1, undefined);
  // On Unprompted Replies too: whether it should have answered, not the rating; nobody's who doesn't vote there; taken back, gone.
  const there = () => docs['sofyaWatch/m-p-a'].marks;
  assert.equal(there().u1.should, 'no'); assert.equal(there().u1.rating, ''); assert.equal(there().u1.via, 'answer');
  await rate('cy@x.com', 'u2', 'Cy', { path: 'conversations/p/messages/s', should: 'no' }); assert.equal(there().u2, undefined);
  // Why, in their words: the rest stays as it was, here and there; and it stays when the rest is taken back.
  await rate('ann@x.com', 'u1', 'Ann', { path: 'conversations/p/messages/s', feedback: ' Too long. ' });
  assert.equal(m.marks.u1.feedback, 'Too long.'); assert.equal(m.marks.u1.should, 'no'); assert.equal(m.marks.u1.rating, 'up'); assert.deepEqual(Object.keys(there().u1).sort(), ['at', 'name', 'rating', 'should', 'via']);
  await rate('ann@x.com', 'u1', 'Ann', { path: 'conversations/p/messages/s', should: '', rating: '' }); assert.equal(m.marks.u1.feedback, 'Too long.');
  await assert.rejects(rate('ann@x.com', 'u1', 'Ann', { path: 'conversations/p/messages/s', feedback: 'x'.repeat(2001) }));
  await rate('ann@x.com', 'u1', 'Ann', { path: 'conversations/p/messages/s', feedback: '' }); assert.equal(m.marks.u1, undefined);
  assert.equal(there().u1, undefined); assert.equal(there().u9.should, 'yes');
  await rate('ann@x.com', 'u1', 'Ann', { path: 'guides/g/comments/c', rating: 'down' }); assert.equal(docs['guides/g/comments/c'].marks.u1.rating, 'down'); assert.ok(!('feedback' in docs['guides/g/comments/c'].marks.u1));
  await rate('cy@x.com', 'u2', 'Cy', { path: 'conversations/q/messages/s', rating: 'up' }); assert.equal(docs['conversations/q/messages/s'].marks.u2.rating, 'up');
  for (const [e, d] of [['ann@x.com', { path: 'conversations/p/messages/a', rating: 'up' }], ['ann@x.com', { path: 'conversations/q/messages/s', rating: 'up' }], ['out@x.com', { path: 'conversations/p/messages/s', rating: 'up' }],
    ['ann@x.com', { path: 'conversations/p/messages/s', rating: 'great' }], ['ann@x.com', { path: 'projects/p/messages/s', rating: 'up' }], ['ann@x.com', { path: 'members/x', rating: 'up' }]]) await assert.rejects(rate(e, 'u1', 'A', d), JSON.stringify(d));
});

test('renamed: an old tag reads by its name now, and its member record follows, unless someone named it on People', async () => {
  assert.equal(L.untag('@[Sofya](agent:sofya) @[Ann](U1) @[X](agent:nope)'), '@Jude @Ann @X');
  const stub = (docs) => ({ collection: (c) => ({ doc: (id) => { const k = c + '/' + id; return { get: async () => ({ exists: k in docs, data: () => docs[k] }), set: async (v) => { docs[k] = v; }, update: async (v) => { Object.assign(docs[k], v); } }; } }) });
  const docs = { 'people/agent-sofya': { name: 'Sofya', email: 'sofya@agents.invalid', agent: 'sofya' }, 'members/sofya@agents.invalid': { name: 'Sofya', category: 'exec', bio: 'Hi' } };
  await L.ensure(stub(docs), 1);
  assert.equal(docs['people/agent-sofya'].name, 'Jude');
  assert.deepEqual(docs['members/sofya@agents.invalid'], { name: 'Jude', category: 'exec', bio: 'Hi' });
  docs['members/sofya@agents.invalid'].name = 'Jude of BOLD';
  await L.ensure(stub(docs), 1);
  assert.equal(docs['members/sofya@agents.invalid'].name, 'Jude of BOLD');
});
