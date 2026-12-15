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
  const ask = async (to, { input }) => { sent.push(...input); return server(input); };
  const to = { url: 'https://x.io/v1/embeddings', model: 'Qwen/E', key: 'k' };
  const e = E({ db, ask, endpoint: async () => to, logger: { error: () => {} }, onCall: (o, f) => f, onSchedule: (o, f) => f, HttpsError: class extends Error {}, signedInEmail: (r) => r.email, isFullWrite: async (x) => x === 'pi@x', contents: async () => texts, secrets: [] });
  return { db, sent, to, e };
}
const works = (input) => input.some((t) => t.length > 5000) ? { ok: false, status: 400, json: {} } : { ok: true, status: 200, json: { data: input.map((t, i) => ({ index: i, embedding: [t.length, 1] })).reverse() } };

test('nothing is sent at night until a PI or admin starts it', async () => {
  const r = job(works, { 'a:1': 'one' });
  await r.e.embedNightly();
  await assert.rejects(r.e.embedNow({ email: 'ana@x' }));
  assert.deepStrictEqual(r.sent, []);
});
test('another address or model: everything is worked out again', async () => {
  const j = job(works, { 'a:1': 'one', 'a:2': 'two' });
  await j.e.embedNow({ email: 'pi@x' }); await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(j.sent.length, 2);
  j.to.url = 'https://y.io/v1/embeddings'; await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(j.sent.length, 4);
});
test('once started: only what’s new or changed, what’s gone is deleted, and a text that’s too long is sent shorter', async () => {
  const texts = { 'a:1': 'one', 'a:2': 'two two', 'a:3': 'x'.repeat(6000) }, j = job(works, texts);
  assert.deepStrictEqual(await j.e.embedNow({ email: 'pi@x' }), { state: 'done', model: 'Qwen/E', things: 3, left: 0, on: true });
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
  const j = job((x) => down ? { ok: false, status: 503, json: {} } : works(x), texts);
  await j.e.embedNow({ email: 'pi@x' }); down = true; texts['a:2'] = 'two';
  assert.strictEqual((await j.e.embedNow({ email: 'pi@x' })).state, 'failed');
  assert.ok(j.db.docs['embeddings/a%3A1'] && j.db.docs['meta/embeddings'].on && /503/.test(j.db.docs['meta/embeddings'].error));
});
test('a server that refuses everything has failed, not finished', async () => {
  const j = job(() => ({ ok: false, status: 400, json: {} }), { 'a:1': 'one', 'a:2': 'two' });
  assert.strictEqual((await j.e.embedNow({ email: 'pi@x' })).state, 'failed');
  assert.ok(!j.db.docs['meta/embeddings'].on);
});
test('a single refusal after shortening leaves one outstanding and no completion time', async () => {
  const j = job(() => ({ ok: false, status: 413 }), { 'a:1': 'one' });
  const result = await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(result.state, 'failed');
  assert.strictEqual(result.left, 1);
  assert.match(result.error, /refused 1 text/);
  assert.ok(!j.db.docs['meta/embeddings'].doneAt && !j.db.docs['embeddings/a%3A1']);
});

test('a mixed batch saves the successes and retries only the refusal on the next nightly run', async () => {
  let refuse = false;
  const texts = { 'a:1': 'one' };
  const j = job(input => refuse && input.includes('two') ? { ok: false, status: 422 } : works(input), texts);
  await j.e.embedNow({ email: 'pi@x' });
  refuse = true;
  texts['a:2'] = 'two';
  texts['a:3'] = 'three';
  const result = await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(result.state, 'failed');
  assert.strictEqual(result.left, 1);
  assert.ok(j.db.docs['embeddings/a%3A3'] && !j.db.docs['embeddings/a%3A2']);
  j.sent.length = 0;
  refuse = false;
  await j.e.embedNightly();
  assert.deepStrictEqual(j.sent, ['two']);
  assert.strictEqual(j.db.docs['meta/embeddings'].state, 'done');
  assert.strictEqual(j.db.docs['meta/embeddings'].error, '');
});

test('partial progress on the first run enables nightly retries of only the remaining text', async () => {
  let refuse = true;
  const j = job(input => refuse && input.includes('two') ? { ok: false, status: 422 } : works(input), { a: 'one', b: 'two' });
  const result = await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(result.state, 'failed');
  assert.strictEqual(result.left, 1);
  assert.strictEqual(result.on, true);
  assert.strictEqual(j.db.docs['meta/embeddings'].on, true);
  j.sent.length = 0;
  refuse = false;
  await j.e.embedNightly();
  assert.deepStrictEqual(j.sent, ['two']);
  assert.strictEqual(j.db.docs['meta/embeddings'].state, 'done');
});

test('a persistent bad request stops after at most one batch and its individual checks', async () => {
  let calls = 0;
  const texts = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [i, String(i)]));
  const j = job(() => { calls++; return { ok: false, status: 400 }; }, texts);
  const result = await j.e.embedNow({ email: 'pi@x' });
  assert.ok(calls <= 17, calls + ' requests');
  assert.strictEqual(result.left, 128);
  assert.strictEqual(result.on, false);
  assert.match(result.error, /400/);
});

test('transport errors stop the batch and are never reported as text refusals', async () => {
  for (const first of [true, false]) {
    let calls = 0;
    const j = job(() => {
      if (++calls === 1 && !first) return { ok: false, status: 422 };
      throw new Error('Connection lost');
    }, { a: 'one', b: 'two' });
    const result = await j.e.embedNow({ email: 'pi@x' });
    assert.match(result.error, /Connection lost/);
    assert.strictEqual(calls, first ? 1 : 2);
    assert.strictEqual(result.on, false);
  }
});

test('a disconnect during individual requests keeps earlier successes and stops immediately', async () => {
  let calls = 0, recovered = false;
  const j = job(input => {
    if (recovered) return works(input);
    calls++;
    if (input.length > 1) return { ok: false, status: 413 };
    if (input.includes('two')) throw new Error('Connection lost');
    return works(input);
  }, { a: 'one', b: 'two', c: 'three' });
  const result = await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(calls, 3);
  assert.strictEqual(result.left, 2);
  assert.strictEqual(result.on, true);
  assert.match(result.error, /Connection lost/);
  recovered = true;
  j.sent.length = 0;
  await j.e.embedNightly();
  assert.deepStrictEqual(j.sent, ['two', 'three']);
});
