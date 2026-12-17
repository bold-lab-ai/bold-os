const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const make = require('../functions/api-keys.js');
const KEY = 'sk-ant-abcdefghijklmnop1234';
const DEL = Symbol('delete');
class HttpsError extends Error { constructor(code, m){ super(m); this.code = code; } }

function setup(over){
  const docs = {}, logs = [];
  const snap = (id) => ({ id, exists: !!docs[id], data: () => docs[id] });
  const merge = (a, b) => { for (const k of Object.keys(b)) { if (b[k] === DEL) delete a[k]; else if (b[k] && typeof b[k] === 'object') a[k] = merge(Object.assign({}, a[k]), b[k]); else a[k] = b[k]; } return a; };
  const db = { collection: () => ({ doc: (id) => ({ get: async () => snap(id), set: async (d, o) => { docs[id] = o && o.merge ? merge(Object.assign({}, docs[id]), d) : d; }, delete: async () => { delete docs[id]; } }), get: async () => ({ docs: Object.keys(docs).map(snap) }) }) };
  const log = (...a) => logs.push(JSON.stringify(a));
  const x = make(Object.assign({ db, secret: () => 'ab'.repeat(32), FieldValue: { delete: () => DEL }, HttpsError, logger: { info: log, error: log }, fetch: async () => ({ ok: true, status: 200 }), now: () => 5 }, over));
  return Object.assign(x, { docs, logs });
}

test('there is one key each for Sofya, Claude, GPT and Gemini', async () => {
  const k = setup(), out = await k.run({ action: 'list' }, 'pi@x.org');
  assert.deepEqual(out.keys, {});
  const win = { }; const ctx = { window: win, BOLD: { escapeHtml: String } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/settings-keys.js'), 'utf8'), ctx);
  const html = win.BoldApiKeys.html(out, { open: 'gpt' }, String);
  assert.equal(html.match(/data-key-of=/g).length, 4);
  for (const p of make._internal.PROVIDERS) assert.ok(html.includes('data-key-of="' + p + '"'));
  assert.match(html, /type="password"/);
  await k.run({ action: 'set', provider: 'gpt', key: KEY }, 'a');
  const two = await k.run({ action: 'set', provider: 'gpt', key: KEY + '5678' }, 'a');
  assert.equal(two.keys.gpt.last4, '5678');
  assert.equal(Object.keys(two.keys).length, 1);
});

test('a key is kept encrypted, never listed or logged, and read back by the code that uses it', async () => {
  const k = setup(), out = await k.run({ action: 'set', provider: 'claude', key: ' ' + KEY + ' ' }, 'pi@x.org');
  assert.equal(out.checked, 'ok');
  assert.equal(out.keys.claude.last4, '1234');
  for (const s of [JSON.stringify(out), JSON.stringify(k.docs), k.logs.join()]) assert.ok(!s.includes(KEY));
  assert.ok(!JSON.stringify(out).includes('enc'));
  assert.equal(await k.keyFor('claude', () => 'old'), KEY);
});

test('a key moved to another provider doesn’t open: the old one is used', async () => {
  const k = setup();
  await k.run({ action: 'set', provider: 'claude', key: KEY }, 'a');
  k.docs.lab.keys.gpt = k.docs.lab.keys.claude;
  assert.equal(await k.keyFor('gpt', () => 'old'), 'old');
});

test('without the server’s secret (a preview), nothing is saved', async () => {
  const k = setup({ secret: () => 'preview' });
  assert.equal((await k.run({ action: 'list' }, 'a')).ready, false);
  await assert.rejects(k.run({ action: 'set', provider: 'claude', key: KEY }, 'a'), { code: 'failed-precondition' });
  assert.equal(await k.keyFor('claude', () => 'old'), 'old');
});

test('a key its provider refuses isn’t saved; one that can’t be checked is', async () => {
  const no = setup({ fetch: async () => ({ ok: false, status: 401 }) });
  await assert.rejects(no.run({ action: 'set', provider: 'gpt', key: KEY }, 'a'), /refused/);
  assert.deepEqual(no.docs, {});
  const gemini = setup({ fetch: async () => ({ ok: false, status: 400, text: async () => '{"reason":"API_KEY_INVALID"}' }) });
  await assert.rejects(gemini.run({ action: 'set', provider: 'gemini', key: KEY }, 'a'), /refused/);
  const down = setup({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.run({ action: 'set', provider: 'gpt', key: KEY }, 'a')).checked, 'unknown');
});

test('a key can be removed, and only the three providers have one', async () => {
  const k = setup();
  await k.run({ action: 'set', provider: 'claude', key: KEY }, 'a');
  assert.deepEqual((await k.run({ action: 'remove', provider: 'claude' }, 'a')).keys, {});
  assert.equal(await k.keyFor('claude', () => 'old'), 'old');
  await assert.rejects(k.run({ action: 'set', provider: 'llama', key: KEY }, 'a'), /Sofya, Claude, GPT or Gemini/);
  await assert.rejects(k.run({ action: 'addScope', title: 'x' }, 'a'), /Unknown action/);
});
