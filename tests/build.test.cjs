'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../functions/build.js');

const b64 = (s) => Buffer.from(s).toString('base64');
test('awake: starting, or heard from lately', () => {
  const now = 1e9;
  assert.equal(B.awake(null, now), false);
  assert.equal(B.awake({ state: 'starting', startedAt: now - 60000 }, now), true);
  assert.equal(B.awake({ state: 'starting', startedAt: now - 9 * 60000 }, now), false);
  assert.equal(B.awake({ state: 'working', seenAt: now - 30000 }, now), true);
  assert.equal(B.awake({ state: 'waiting', seenAt: now - 120000 }, now), false);
  assert.equal(B.awake({ state: 'asleep', seenAt: now }, now), false);
});
test('people’s tags read as names; a turn that needs nothing of it isn’t posted', () => {
  assert.equal(B.plain('ask @[Ana B](U1) and @[C](U2)'), 'ask @Ana B and @C');
  const step = (text) => ({ t: 'step', text, state: 'done' });
  assert.equal(B.quiet({ state: 'done', parts: [{ t: 'text', text: '—' }] }), true);
  assert.equal(B.quiet({ state: 'done', parts: [step('Read a.js'), { t: 'text', text: ' — ' }] }), true);
  assert.equal(B.quiet({ state: 'done', parts: [step('Edited a.js'), { t: 'text', text: '—' }] }), false);
  assert.equal(B.quiet({ state: 'done', parts: [{ t: 'text', text: 'Done — see the PR.' }] }), false);
  assert.equal(B.quiet({ state: 'failed', parts: [{ t: 'text', text: '—' }] }), false);
});
test('how hard Jude thinks: the card’s level, but lightly to look around', () => {
  const call = (...n) => ({ role: 'assistant', tool_calls: n.map((x) => ({ function: { name: x } })) });
  const plan = { messages: [{ role: 'system' }, { role: 'user', content: 'Build this.' }] }, looked = { messages: [{ role: 'user' }, call('read', 'grep'), { role: 'tool' }, { role: 'tool' }] };
  const wrote = { messages: [{ role: 'user' }, call('read', 'edit'), { role: 'tool' }] };
  assert.equal(B.effortFor(plan), 'low');
  assert.equal(B.effortFor(plan, 'high'), 'high');
  assert.equal(B.effortFor(looked, 'high'), 'low');
  assert.equal(B.effortFor(wrote, 'high'), 'high');
  assert.equal(B.effortFor(looked, 'off'), 'off');
  assert.equal(B.effortFor({}, 'nonsense'), 'low');
  const S = require('../functions/sofya.js');
  assert.deepEqual(S.effortFor('high'), { reasoning_effort: 'xhigh' });
  assert.deepEqual(S.effortFor('low'), { reasoning_effort: 'low' });
  assert.deepEqual(S.effortFor('off'), { chat_template_kwargs: { enable_thinking: false } });
});
test('what may be committed', () => {
  const f = (path, text, mode) => [{ path, mode: mode || '100644', content: text === null ? null : b64(text) }];
  assert.equal(B.badFiles(f('functions/index.js', 'x')), '');
  assert.equal(B.badFiles(f('src/pages/a b.html', null)), '');
  for (const p of ['../x', 'a/../b', '/etc/x', '.git/config', 'a/.GIT/x', '.github/workflows/x.yml', '.GitHub/x', 'node_modules/a.js', 'functions/.secret.local', '.env', 'a\nb', '']) assert.notEqual(B.badFiles(f(p, 'x')), '', JSON.stringify(p));
  assert.notEqual(B.badFiles(f('x', 'x', '120000')), '');
  assert.notEqual(B.badFiles(f('x', 'key = "sk-ant-' + 'a'.repeat(30) + '"')), '');
  assert.notEqual(B.badFiles([]), '');
});
test('the pull request says who wrote it, names nobody, and always has a preview block', () => {
  const t = B.prBody('## What\nAsked by a.b@x.com and @someone', 'Jude', 'https://x/');
  assert.match(t, /^\*Written by Jude, an AI agent/);
  assert.doesNotMatch(t, /a\.b@x\.com/);
  assert.match(t, /@​someone/);
  assert.match(t, /```preview\npages: \[\]/);
  assert.equal(B.prBody('```preview\ncopy: yes\n```', 'Jude', 'u').match(/```preview/g).length, 1);
  const { readBlock } = require('../scripts/preview/plan.cjs');
  if (readBlock) assert.deepEqual(readBlock(t).functions, []);
});
test('a turn is kept within bounds', () => {
  const t = B.cleanTurn({ state: 'odd', parts: [{ t: 'text', text: 'a' }, { t: 'x' }, { t: 'step', text: 's', state: 'failed' }] });
  assert.deepEqual(t, { state: 'working', parts: [{ t: 'text', text: 'a' }, { t: 'step', text: 's', more: '', state: 'failed' }] });
  assert.ok(JSON.stringify(B.cleanTurn({ parts: Array(600).fill({ t: 'text', text: 'x'.repeat(20000) }) })).length < 800000);
});
test('tokens of a streamed answer', () => {
  assert.equal(B.tokensIn('{"input_tokens":100,"output_tokens":1} … {"output_tokens":50}'), 150);
});
test('the agent’s steps, as people read them', async () => {
  const { step } = await import('../scripts/build/runner.mjs');
  assert.deepEqual(step({ tool: 'read', state: { status: 'completed', input: { filePath: '/d/a/b.js' } } }, '/d'), { t: 'step', text: 'Read a/b.js', more: '', state: 'done' });
  assert.equal(step({ tool: 'edit', state: { status: 'completed', input: { filePath: '/d/x' }, metadata: { diff: 'Index: /d/x\n====\n--- /d/x\n+++ /d/x\n@@ -1 +1 @@\n-a\n+b' } } }, '/d').more, '====\n@@ -1 +1 @@\n-a\n+b');
  assert.equal(step({ tool: 'bash', state: { status: 'error', input: { command: 'x' }, error: 'no' } }, '/d').state, 'failed');
});

// A pretend database, enough for a run's token and where it may go.
function fakeDb(docs){
  const doc = (p) => ({ path: p, get: async () => ({ exists: p in docs, data: () => docs[p] }), update: async (x) => Object.assign(docs[p], x) });
  return { doc, runTransaction: (fn) => fn({ get: (r) => r.get(), update: (r, x) => Object.assign(docs[r.path], x), set: (r, x) => { docs[r.path] = Object.assign(docs[r.path] || {}, x); } }) };
}
function make(docs, more){
  const pass = (o, fn) => fn;
  return B(Object.assign({ db: fakeDb(docs), onCall: pass, onRequest: pass, onDocumentCreated: pass, HttpsError: Error, logger: { error(){}, warn(){}, info(){} }, prompts: { get: async (k) => require('../functions/prompts').seed(k) }, sofyaEndpoint: async () => ({ url: 'https://llm.x.org:8443/api/v1/chat/completions?v=1', model: 'S', key: 'KEY' }), keys: { claude: () => 'KEY2' }, GITHUB_ORG: 'o' }, more));
}
async function hit(fn, o){
  const res = { code: 200, headersSent: false, status(c){ this.code = c; return this; }, json(x){ this.body = x; return this; }, set(){}, on(){}, write(x){ this.out = (this.out || '') + x; }, end(){} };
  await fn(Object.assign({ method: 'POST', body: {}, path: '', get: (h) => (o.headers || {})[h.toLowerCase()] }, o), res);
  return res;
}
const RUN = 'a'.repeat(24), SEC = 'b'.repeat(64), tok = { authorization: 'Bearer ' + RUN + '.' + SEC };
test('a run works for its own session only, while it’s that session’s', async () => {
  const docs = { 'projectWorkspaces/1': { work: { on: true } }, ['buildRuns/' + RUN]: { session: 's/1', token: B.sha(SEC), at: Date.now() }, 's/1': { run: RUN, state: 'working', model: 'sofya' } };
  const b = make(docs);
  assert.equal((await hit(b.buildRunner, { body: { op: 'failed', error: 'x' } })).code, 401);
  assert.equal((await hit(b.buildRunner, { headers: { authorization: 'Bearer ' + RUN + '.' + 'c'.repeat(64) }, body: { op: 'failed' } })).code, 401);
  assert.equal((await hit(b.buildRunner, { headers: tok, body: { op: 'constructor' } })).code, 400);
  assert.equal((await hit(b.buildRunner, { headers: tok, body: { op: 'failed', error: 'x' } })).code, 200);
  docs['projectWorkspaces/1'].agentParticipation = { board: 'read_only', logging: 'collaborative' };
  assert.equal((await hit(b.buildRunner, { headers: tok, body: { op: 'failed' } })).code, 403);
  docs['s/1'].run = 'other';
  assert.equal((await hit(b.buildRunner, { headers: tok, body: { op: 'failed' } })).code, 410);
  docs['buildRuns/' + RUN].nonce = B.sha('n'); docs['buildRuns/' + RUN].token = '';
  assert.equal((await hit(b.buildRunner, { body: { op: 'hello', run: RUN, nonce: 'wrong' } })).code, 401);
  assert.equal((await hit(b.buildRunner, { headers: tok, body: { op: 'failed' } })).code, 401);   // no token yet
});
test('the models: only with a run’s token, only ours, with the key added, and a paid one within the day’s limit', async (t) => {
  const day = 'buildDays/' + new Date().toISOString().slice(0, 10);
  const docs = { 'projectWorkspaces/1': { work: { on: true } }, ['buildRuns/' + RUN]: { session: 's/1', token: B.sha(SEC), at: Date.now() }, 's/1': { run: RUN, model: 'sofya' } };
  let asked = null;
  const request = (o, on) => ({ on(){}, destroy(){}, end(x){ asked = Object.assign({ body: JSON.parse(x) }, o); const h = {}; on({ statusCode: 200, headers: {}, on: (e, f) => { h[e] = f; } }); h.data(Buffer.from('{"usage":{"input_tokens":7,"output_tokens":3}}')); h.end(); } });
  const b = make(docs, { request });
  assert.equal((await hit(b.buildModel, { path: '/sofya/v1/chat/completions' })).code, 401);
  assert.equal(asked, null);
  assert.equal((await hit(b.buildModel, { path: '/sofya/v1/models', headers: tok })).code, 404);
  assert.equal((await hit(b.buildModel, { path: '/gpt/v1/responses', headers: tok })).code, 404);
  assert.equal((await hit(b.buildModel, { path: '/constructor/v1/messages', headers: tok })).code, 404);
  assert.equal((await hit(b.buildModel, { path: '/claude/v1/messages', headers: tok })).code, B.MODELS.claude.off ? 404 : 200);
  delete docs[day];
  const off = B.MODELS.claude.off;
  B.MODELS.claude.off = false;
  t.after(() => { B.MODELS.claude.off = off; });
  const r = await hit(b.buildModel, { path: '/claude/v1/messages', headers: tok, body: { model: 'dearer', messages: [] } });
  assert.equal(r.code, 200);
  assert.equal(asked.headers['x-api-key'], 'KEY2');
  assert.equal(asked.body.model, B.MODELS.claude.model);
  assert.equal(docs[day].paid, 10);
  docs[day].paid = 5e6;
  assert.equal((await hit(b.buildModel, { path: '/claude/v1/messages', headers: tok })).code, 400);
  assert.equal((await hit(b.buildModel, { path: '/sofya/v1/chat/completions', headers: tok })).code, 200);
  // Jude's is wherever Settings says.
  assert.deepEqual([asked.host, String(asked.port), asked.path, asked.body.model, asked.headers.authorization], ['llm.x.org', '8443', '/api/v1/chat/completions?v=1', 'S', 'Bearer KEY']);
  // Jude is told how hard to think: the card's level (low by default), in its server's terms.
  assert.equal(asked.body.reasoning_effort, 'low');
  docs['s/1'].effort = 'high';
  await hit(b.buildModel, { path: '/sofya/v1/chat/completions', headers: tok, body: { stream: true, messages: [{ role: 'user', content: 'go' }] } });
  assert.equal(asked.body.reasoning_effort, 'xhigh');
  assert.deepEqual(asked.body.stream_options, { include_usage: true });
});

test('a build whose machine never came starts again, once; one at work or done with its first message doesn’t', async () => {
  const at = 'projectWorkspaces/p/work/c/build/session', docs = { 'projectWorkspaces/p': { work: { on: true, repos: ['bold-os'] } }, 'projectWorkspaces/p/work/c': { column: 'doing' },
    [at]: { state: 'failed', kick: 'Pat', model: 'sofya', startedAt: Date.now(), seenAt: Date.now() } };
  const sent = [], db = fakeDb(docs), doc = db.doc;
  db.doc = (p) => Object.assign(doc(p), p === at ? { parent: { parent: doc('projectWorkspaces/p/work/c') } } : {});
  const b = make(docs, { db, callerEmail: () => 'pi@example.com', access: { requireAccess: async () => {} }, requireSeesProject: async () => {}, nameOf: async () => 'Pat',
    HttpsError: class extends Error { constructor(code, m){ super(m); this.code = code; } }, githubApp: async (how, where) => { sent.push(how + ' ' + where); } });
  const start = () => b.buildSession({ data: { project: 'p', card: 'c', action: 'start', model: 'sofya' } });
  await start();
  assert.deepEqual(sent, ['POST /repos/o/bold-os/dispatches']);
  assert.equal(docs[at].state, 'starting');
  await assert.rejects(start(), { code: 'already-exists' });
  Object.assign(docs[at], { state: 'asleep', kick: '' });
  await assert.rejects(start(), { code: 'already-exists' });
  assert.equal(sent.length, 1);
});

test('a build turn replies under the latest message it was handed that is still there', () => {
  const have = new Set(['a', 'b', 'c']);
  assert.equal(B.replyParent(['a', 'b'], have, 'c', 'post'), 'b');
  assert.equal(B.replyParent(['a', 'gone'], have, 'c', 'post'), 'a');
  assert.equal(B.replyParent([], have, 'c', 'post'), 'c');
  assert.equal(B.replyParent(undefined, new Set(), '', 'post'), 'post');
});

test('a message to a card’s agent shows it starting, then answering, then nothing', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const w = { BOLD_AGENTS: [{ id: 'sofya', name: 'Jude' }] };
  const BOLD = { waveHtml: (t) => t, escapeHtml: (t) => t };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/agents.js'), 'utf8'), { window: w, BOLD });
  const at = (state, minutes) => BOLD.agents.stateHtml({ agents: { sofya: { state, at: Date.now() - minutes * 60000, build: true } } });
  assert.match(at('starting', 1), /Jude is starting…/);
  assert.match(at('starting', 11), /couldn’t answer/);
  assert.match(at('working', 60), /Jude is answering…/);
  assert.equal(at('done', 0), '');
});

test('onBuildTalk marks a message while the machine starts, not once it is up', async () => {
  const run = async (session) => {
    const marks = [];
    const docs = { 'projectWorkspaces/p': { work: { on: true } }, 'conversations/cm-card-p-c': { from: { on: 'card/p/c' } }, 'projectWorkspaces/p/work/c/build/session': session };
    const doc = (p) => ({ path: p, get: async () => ({ exists: p in docs, data: () => docs[p] }), update: async (u) => { marks.push([p, u]); }, collection: (n) => ({ doc: (id) => doc(p + '/' + n + '/' + id) }) });
    const db = { doc, runTransaction: async () => false };
    const b = B({ db, onCall: (o, f) => f, onRequest: (o, f) => f, onDocumentCreated: (o, f) => f, logger: { warn(){}, error(){}, info(){} }, githubApp: async () => ({ state: 'open' }), secrets: [], keys: {}, GITHUB_ORG: 'x' });
    await b.onBuildTalk({ params: { cid: 'cm-card-p-c', mid: 'm' }, data: { data: () => ({ source: 'site', body: 'Hi' }) } });
    return marks.filter(([p]) => p === 'conversations/cm-card-p-c/messages/m').map(([, u]) => u['agents.sofya'].state);
  };
  const now = Date.now();
  assert.deepEqual(await run({ model: 'sofya', state: 'asleep', seenAt: 0 }), ['starting']);
  assert.deepEqual(await run({ model: 'sofya', state: 'starting', startedAt: now }), ['starting']);
  assert.deepEqual(await run({ model: 'sofya', state: 'waiting', seenAt: now }), []);
});
