// What everything is about (functions/embeddings.js): its words, what's similar, and the nightly run against a made-up server.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../functions/embeddings.js');

test('a thing’s words: its title, what it says and its replies, once each, with no emails, links or whoever wrote it', () => {
  assert.strictEqual(E.contextOf('conversation', [{ title: 'GPUs', name: 'Ana Costa', body: 'Ask **me** at ana@x.io, see [the page](https://x.io/a) ![p](https://x.io/b.png)' }], ['Thanks <@U1>', '']), 'GPUs\nAsk me at see the page\nThanks');
  assert.strictEqual(E.contextOf('project', [{ title: 'P', abstract: 'Plans.', keywords: ['rl', 'agents'] }, { title: 'P', members: ['a@x.io'] }]), 'P\nPlans.\nrl, agents');
  assert.strictEqual(E.contextOf('guide', [{ title: 'G', parts: [{ title: 'One', body: 'Do it.' }] }]), 'G\nOne\nDo it.');
  assert.ok(E.contextOf('guide', [{ title: 'G', description: 'long '.repeat(5000) }]).length <= 8000);
});

const near = (list) => list.map((x) => x.slice(0, 2).sort().join(' ')).sort();
test('similar: close and not joined, people by what they made, not what they viewed', () => {
  const v = (...x) => Float32Array.from(x), vecs = { 'a:1': v(1, 0.1, 0), 'a:2': v(1, 0.12, 0), 'a:3': v(1, 0.08, 0.02), 'b:1': v(0, 1, 0), 'b:2': v(0.05, 1, 0), 'c:1': v(0, 0, 1), 'c:2': v(0, 0.02, 1) };
  assert.deepStrictEqual(near(E.alikeOf(vecs, [], [])), ['a:1 a:2', 'a:1 a:3', 'a:2 a:3', 'b:1 b:2', 'c:1 c:2']);
  assert.ok(!near(E.alikeOf(vecs, [], [['b:2', 'b:1', 'about']])).includes('b:1 b:2'), 'joined already');
  const people = [['x@x', 'a:1', 'made'], ['x@x', 'a:2', 'did'], ['x@x', 'b:1', 'viewed'], ['y@x', 'b:1', 'made']];
  const got = near(E.alikeOf(vecs, people, []));
  assert.ok(got.includes('a:3 x@x'));
  assert.ok(!got.some((k) => /x@x/.test(k) && /b:|a:1|a:2/.test(k)), 'nor what they’re joined to, or only viewed');
  assert.ok(!got.some((k) => /y@x/.test(k)), 'one thing isn’t enough to say');
  assert.deepStrictEqual(E.alikeOf({}, [], []), []);
});
test('a vector comes back from its bytes, its length taken out', () => {
  const u = E.unpack(E.pack([3, 4]));
  assert.ok(Math.abs(u[0] - 0.6) < 1e-6 && Math.abs(u[1] - 0.8) < 1e-6);
});

// A tiny Firestore: enough for work().
function fake(){
  const docs = {}, ref = (p) => ({ path: p, get: async () => ({ exists: !!docs[p], data: () => docs[p] }), set: async (v, o) => { docs[p] = Object.assign(o && o.merge ? docs[p] || {} : {}, v); } });
  const list = (c) => ({ get: async () => ({ docs: Object.keys(docs).filter((p) => p.startsWith(c + '/')).map((p) => ({ ref: ref(p), data: () => docs[p] })) }) });
  return { docs, doc: ref, collection: (c) => Object.assign(list(c), { select: () => list(c), doc: (id) => ref(c + '/' + id) }),
    batch: () => { const ops = []; return { set: (r, v) => ops.push(() => { docs[r.path] = v; }), delete: (r) => ops.push(() => { delete docs[r.path]; }), commit: async () => ops.forEach((f) => f()) }; } };
}
function job(server, texts, signed){
  const db = fake(), sent = [];
  const http = async (path, body) => { if (body) sent.push(...body.input); return server(path, body); };
  const e = E({ db, http, logger: { error: () => {} }, onCall: (o, f) => f, onSchedule: (o, f) => f, HttpsError: class extends Error {}, signedInEmail: (r) => r.email, isFullWrite: async (x) => x === 'pi@x', contents: async () => texts, key: async () => 'k', secrets: [] });
  return { db, sent, e };
}
const works = (path, body) => path === '/models' ? { ok: true, status: 200, json: { data: [{ id: 'Qwen/Chat' }, { id: 'Qwen/Qwen3-Embedding-0.6B' }] } }
  : body.input.some((t) => t.length > 5000) ? { ok: false, status: 400, json: {} } : { ok: true, status: 200, json: { data: body.input.map((t, i) => ({ index: i, embedding: [t.length, 1] })).reverse() } };

test('it waits for a model, sends nothing until then, and nothing at night until somebody starts it', async () => {
  const w = job(() => ({ ok: true, status: 200, json: { data: [{ id: 'Qwen/Chat' }] } }), { 'a:1': 'one' });
  assert.deepStrictEqual(await w.e.embedNow({ email: 'pi@x' }), { state: 'waiting' });
  assert.deepStrictEqual([w.sent, w.db.docs['meta/embeddings'].on], [[], undefined]);
  const r = job(works, { 'a:1': 'one' });
  await r.e.embedNightly();
  assert.deepStrictEqual(r.sent, []);
  await assert.rejects(r.e.embedNow({ email: 'ana@x' }));
});
test('once started: only what’s new or changed, what’s gone is deleted, and a text that’s too long is sent shorter', async () => {
  const texts = { 'a:1': 'one', 'a:2': 'two two', 'a:3': 'x'.repeat(6000) }, j = job(works, texts);
  assert.deepStrictEqual(await j.e.embedNow({ email: 'pi@x' }), { state: 'done', model: 'Qwen/Qwen3-Embedding-0.6B', things: 3, left: 0 });
  assert.strictEqual(j.db.docs['meta/embeddings'].on, true);
  assert.strictEqual(j.sent[j.sent.length - 1].length, 1500);
  const a = E.unpack(j.db.docs['embeddings/a%3A1'].vec);
  assert.ok(Math.abs(a[0] / a[1] - 3) < 1e-4, 'each its own, whatever order they came back in');
  j.sent.length = 0; texts['a:2'] = 'two'; delete texts['a:1'];
  await j.e.embedNightly();
  assert.deepStrictEqual(j.sent, [], 'done a moment ago');
  j.db.docs['meta/embeddings'].doneAt = 1;
  await j.e.embedNightly();
  assert.deepStrictEqual(j.sent, ['two']);
  assert.ok(!j.db.docs['embeddings/a%3A1']);
});
test('a server that fails is said, and nothing kept is lost', async () => {
  const texts = { 'a:1': 'one' }; let down = false;
  const j = job((p, b) => down ? { ok: false, status: 503, json: {} } : works(p, b), texts);
  await j.e.embedNow({ email: 'pi@x' }); down = true;
  assert.strictEqual((await j.e.embedNow({ email: 'pi@x' })).state, 'failed');
  assert.ok(j.db.docs['embeddings/a%3A1'] && j.db.docs['meta/embeddings'].on && /503/.test(j.db.docs['meta/embeddings'].error));
});
