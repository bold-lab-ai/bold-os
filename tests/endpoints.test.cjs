// Sofya's and the embeddings' endpoints (functions/endpoints.js): what's saved, what's shown, and where each key may go.
const test = require('node:test');
const assert = require('node:assert/strict');
const make = require('../functions/endpoints.js');

const KEY = 'sk-other-0123456789-1234', URL2 = 'https://api.other.org/v1/embeddings';
function setup(o = {}){
  const docs = {}, asked = [], logs = [];
  const ref = (id) => ({ get: async () => ({ exists: !!docs[id], data: () => docs[id] }), set: async (v) => { docs[id] = v; }, delete: async () => { delete docs[id]; } });
  const log = (...a) => logs.push(JSON.stringify(a));
  const k = make({ db: { collection: () => ({ doc: ref }) }, secret: () => 'ab'.repeat(32), ownKey: () => 'sofya-key', logger: { info: log, warn: log },
    HttpsError: class extends Error { constructor(code, m){ super(m); this.code = code; } },
    ask: async (e, body) => { asked.push(Object.assign({ body }, e)); return o.answer ? o.answer() : { ok: true, status: 200, json: { data: [{ index: 0, embedding: [1, 2, 3] }] } }; } });
  return Object.assign(k, { docs, asked, logs });
}
const set = (k, d) => k.run(Object.assign({ action: 'set', kind: 'embeddings', url: URL2, model: 'm' }, d), 'pi@x.org');

test('until one is set, Sofya’s server with its own key; after a reset too', async () => {
  const k = setup(), own = { url: make.KINDS.embeddings.url, model: make.KINDS.embeddings.model, key: 'sofya-key' };
  assert.deepEqual(await k.endpoint('embeddings'), own);
  await set(k, { key: KEY });
  assert.deepEqual(await k.endpoint('embeddings'), { url: URL2, model: 'm', key: KEY });
  assert.equal((await k.run({ action: 'reset', kind: 'embeddings' }, 'a')).custom, false);
  assert.deepEqual(await k.endpoint('embeddings'), own);
});
test('the key is kept encrypted, and neither shown nor logged', async () => {
  const k = setup(), out = await set(k, { key: KEY });
  assert.equal(out.last4, '1234');
  for (const s of [JSON.stringify(out), JSON.stringify(await k.run({ action: 'get', kind: 'embeddings' }, 'a')), JSON.stringify(k.docs), k.logs.join()]) assert.ok(!s.includes(KEY));
  assert.ok(!('enc' in out));
});
test('a key stays with its server: Sofya’s never goes elsewhere, nor a saved one', async () => {
  const k = setup();
  await assert.rejects(set(k, {}), /Add the API key for api\.other\.org/);
  await set(k, { key: KEY });
  await set(k, { model: 'm2' });
  assert.equal(k.asked[1].key, KEY);
  await assert.rejects(set(k, { url: 'https://evil.example/v1/embeddings' }), /Add the API key/);
  await assert.rejects(set(k, { url: make.KINDS.embeddings.url, key: KEY }), /under API keys/);
  await set(k, { url: make.KINDS.embeddings.url });
  assert.equal(k.asked[2].key, 'sofya-key');
  assert.equal(k.asked.length, 3);
});
test('one that doesn’t answer with an embedding isn’t saved', async () => {
  for (const [answer, why] of [[() => ({ ok: false, status: 401, json: {} }), /refused/], [() => ({ ok: true, status: 200, json: {} }), /not with an embedding/], [() => { throw new Error('offline'); }, /didn’t answer/]]) {
    const k = setup({ answer });
    await assert.rejects(set(k, { key: KEY }), why);
    assert.deepEqual(k.docs, {});
  }
});
test('only a public https address, without a key in it', () => {
  for (const u of ['', 'x', 'http://a.org/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://2130706433/v1', 'https://[::1]/v1', 'https://metadata.google.internal/x', 'https://a:b@c.org/v1']) assert.ok(make.addressOf(u).error, u);
  assert.equal(make.addressOf(' https://a.org/v1/embeddings?api-version=1#x ').url, 'https://a.org/v1/embeddings?api-version=1');
});
test('completions and embeddings are two: each tried its own way, and neither’s key opens as the other’s', async () => {
  const k = setup({ answer: () => ({ ok: true, status: 200, json: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } }) });
  await assert.rejects(set(k, { key: KEY }), /not with an embedding/);
  await set(k, { kind: 'completions', key: KEY });
  assert.ok(k.asked[1].body.messages && !k.asked[1].body.input);
  assert.deepEqual([(await k.endpoint('completions')).url, (await k.endpoint('embeddings')).url], [URL2, make.KINDS.embeddings.url]);
  k.docs.embeddings = k.docs.completions;
  await assert.rejects(k.endpoint('embeddings'));
  await assert.rejects(k.run({ action: 'get', kind: 'constructor' }, 'a'), /Completions or embeddings/);
});
