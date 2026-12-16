// What everything is about (functions/embeddings.js): its words, and the nightly run against a made-up server.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../functions/embeddings.js');

test('a thing’s words: its title, what it says and its replies, once each, with no emails, links or whoever wrote it', () => {
  assert.strictEqual(E.contextOf('conversation', [{ title: 'GPUs', name: 'Ana Costa', body: 'Ask **me** at ana@x.io, see [the page](https://x.io/a) ![p](https://x.io/b.png)' }], ['Thanks <@U1>', '']), 'GPUs\nAsk me at see the page\nThanks');
  assert.strictEqual(E.contextOf('project', [{ title: 'P', abstract: 'Plans.', keywords: ['rl', 'agents'] }, { title: 'P', members: ['a@x.io'] }]), 'P\nPlans.\nrl, agents');
  assert.strictEqual(E.contextOf('guide', [{ title: 'G', parts: [{ title: 'One', body: 'Do it.' }] }]), 'G\nOne\nDo it.');
  assert.ok(E.contextOf('guide', [{ title: 'G', description: 'long '.repeat(5000) }]).length <= 8000);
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
  assert.deepStrictEqual(await j.e.embedNow({ email: 'pi@x' }), { state: 'done', model: 'Qwen/E', things: 3, left: 0 });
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
test('everything is placed once it’s all done, again only when something changes', async () => {
  const texts = { 'a:1': 'one', 'a:2': 'two two', 'a:3': 'three three three', 'a:4': 'x' }, j = job(works, texts), at = () => j.db.docs['meta/embeddingPlaces'];
  await j.e.embedNow({ email: 'pi@x' });
  const first = at();
  assert.deepStrictEqual(Object.keys(JSON.parse(first.json)).sort(), Object.keys(texts));
  await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(at(), first);
  assert.deepStrictEqual(Object.keys(JSON.parse(first.maps)), ['5', '12', '30', '50', '80']);
  assert.ok(Object.values(JSON.parse(first.maps)).every((m) => Object.keys(m).length === 4 && m['a:1'].length === 3));
  // Placed before there were these: only they're worked out.
  j.db.docs['meta/embeddingPlaces'] = { from: first.from, json: first.json, at: 1 }; await j.e.embedNow({ email: 'pi@x' });
  assert.deepStrictEqual([at().json, at().maps], [first.json, first.maps]);
  delete texts['a:4']; await j.e.embedNow({ email: 'pi@x' });
  assert.strictEqual(Object.keys(JSON.parse(at().json)).length, 3);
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
