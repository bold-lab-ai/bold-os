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

test('there are always three sets of keys, and each has Claude, GPT and Gemini', async () => {
  const out = await setup().run({ action: 'list' }, 'pi@x.org');
  assert.deepEqual(out.scopes.map((s) => s.title), ['Code review', 'Feature building', 'BOLD.OS']);
  const win = { }; const ctx = { window: win, BOLD: { escapeHtml: String } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/settings-keys.js'), 'utf8'), ctx);
  const html = win.BoldApiKeys.html(out, { open: 'general/gpt' }, String);
  for (const id of ['code-review', 'feature-building', 'general']) for (const p of make._internal.PROVIDERS) assert.ok(html.includes('data-key-of="' + id + '/' + p + '"'));
  assert.match(html, /type="password"/);
});

test('a key is kept encrypted, never listed or logged, and read back by the code that uses it', async () => {
  const k = setup(), out = await k.run({ action: 'set', scope: 'general', provider: 'claude', key: ' ' + KEY + ' ' }, 'pi@x.org');
  assert.equal(out.checked, 'ok');
  assert.equal(out.scopes[2].keys.claude.last4, '1234');
  for (const s of [JSON.stringify(out), JSON.stringify(k.docs), k.logs.join()]) assert.ok(!s.includes(KEY));
  assert.ok(!JSON.stringify(out).includes('enc'));
  assert.equal(await k.keyFor('general', 'claude', () => 'old'), KEY);
  assert.equal(await k.keyFor('code-review', 'claude', () => 'old'), 'old');
});

test('a key moved to another scope or provider doesn’t open: the old one is used', async () => {
  const k = setup();
  await k.run({ action: 'set', scope: 'general', provider: 'claude', key: KEY }, 'a');
  k.docs['code-review'] = { keys: { claude: k.docs.general.keys.claude } };
  assert.equal(await k.keyFor('code-review', 'claude', () => 'old'), 'old');
});

test('without the server’s secret (a preview), nothing is saved', async () => {
  const k = setup({ secret: () => 'preview' });
  assert.equal((await k.run({ action: 'list' }, 'a')).ready, false);
  await assert.rejects(k.run({ action: 'set', scope: 'general', provider: 'claude', key: KEY }, 'a'), { code: 'failed-precondition' });
  assert.equal(await k.keyFor('general', 'claude', () => 'old'), 'old');
});

test('a key its provider refuses isn’t saved; one that can’t be checked is', async () => {
  const no = setup({ fetch: async () => ({ ok: false, status: 401 }) });
  await assert.rejects(no.run({ action: 'set', scope: 'general', provider: 'gpt', key: KEY }, 'a'), /refused/);
  assert.deepEqual(no.docs, {});
  const gemini = setup({ fetch: async () => ({ ok: false, status: 400, text: async () => '{"reason":"API_KEY_INVALID"}' }) });
  await assert.rejects(gemini.run({ action: 'set', scope: 'general', provider: 'gemini', key: KEY }, 'a'), /refused/);
  const down = setup({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.run({ action: 'set', scope: 'general', provider: 'gpt', key: KEY }, 'a')).checked, 'unknown');
});

test('sets of keys can be added, renamed and removed, but not the ones BOLD.OS uses', async () => {
  const k = setup();
  let out = await k.run({ action: 'addScope', title: 'Reading group' }, 'a');
  const id = out.scopes[3].id;
  await k.run({ action: 'set', scope: id, provider: 'gemini', key: KEY }, 'a');
  out = await k.run({ action: 'renameScope', scope: id, title: 'Reading' }, 'a');
  assert.equal(out.scopes[3].title, 'Reading');
  assert.equal(out.scopes[3].keys.gemini.last4, '1234');
  out = await k.run({ action: 'remove', scope: id, provider: 'gemini' }, 'a');
  assert.deepEqual(out.scopes[3].keys, {});
  await assert.rejects(k.run({ action: 'addScope', title: 'code review' }, 'a'), /already/);
  await assert.rejects(k.run({ action: 'removeScope', scope: 'general' }, 'a'), /uses these/);
  assert.equal((await k.run({ action: 'removeScope', scope: id }, 'a')).scopes.length, 3);
  await assert.rejects(k.run({ action: 'set', scope: id, provider: 'gpt', key: KEY }, 'a'), { code: 'not-found' });
  await assert.rejects(k.run({ action: 'set', scope: 'general', provider: 'llama', key: KEY }, 'a'), /Claude, GPT or Gemini/);
});
