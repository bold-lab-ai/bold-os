// Requests for a coding agent subscription (coding-agents.html, src/assets/js/agent-request.js; 2026-12-02):
// what the form takes, and the list's order and counts. Its rules: tests/agent-requests.emulator.cjs.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/agent-request.js'), 'utf8'), ctx);
const R = ctx.BoldAgentRequest;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('the four answers, trimmed, the email in lower case', () => {
  assert.deepStrictEqual(plain(R.normalize({ sponsored: false, accountEmail: ' Ada.Lovelace@Uni.ac.uk ', provider: ' Anthropic ', price: ' $100 a month ' })),
    { value: { sponsored: false, accountEmail: 'ada.lovelace@uni.ac.uk', provider: 'Anthropic', price: '$100 a month' } });
  assert.strictEqual(R.normalize({ sponsored: true, accountEmail: 'ada@uni.ac.uk', provider: 'Anthropic', price: '$100 a month' }).value.sponsored, true);
});

test('each is needed, and says which is missing', () => {
  const ok = { sponsored: false, accountEmail: 'ada@uni.ac.uk', provider: 'Anthropic', price: '$100 a month' };
  // Whether BOLD already sponsors an account: yes or no, asked first, never taken as no when left out.
  assert.strictEqual(R.normalize(Object.assign({}, ok, { sponsored: undefined })).field, 'sponsored');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { sponsored: 'yes' })).field, 'sponsored');
  assert.strictEqual(R.normalize({ accountEmail: '' }).field, 'sponsored');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { accountEmail: '' })).field, 'accountEmail');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { accountEmail: 'ada at uni' })).field, 'accountEmail');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { accountEmail: 'a b@uni.ac.uk' })).field, 'accountEmail');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { provider: '  ' })).field, 'provider');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { price: '' })).field, 'price');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { provider: 'x'.repeat(121) })).field, 'provider');
  assert.strictEqual(R.normalize(Object.assign({}, ok, { price: 'x'.repeat(121) })).field, 'price');
  assert.strictEqual(R.normalize(undefined).field, 'sponsored');
  assert.ok(R.normalize(ok).value);
});

test('the list: your own first, then the newest', () => {
  const list = [{ id: 'a', by: { email: 'a@x.org' }, at: 3 }, { id: 'me', by: { email: 'me@x.org' }, at: 1 }, { id: 'b', by: { email: 'b@x.org' }, at: 5 }];
  assert.deepStrictEqual(R.sorted(list, 'ME@x.org').map((q) => q.id), ['me', 'b', 'a']);
  assert.deepStrictEqual(R.sorted(list, '').map((q) => q.id), ['b', 'a', 'me']);
  assert.deepStrictEqual(plain(R.sorted(null, 'me@x.org')), []);
});

test('how many already have an account BOLD sponsors', () => {
  assert.strictEqual(R.sponsoredCount([{ sponsored: true }, { sponsored: false }, {}, { sponsored: true }, null]), 2);
  assert.strictEqual(R.sponsoredCount(null), 0);
});

test('how many asked for each provider, however it was typed', () => {
  assert.deepStrictEqual(plain(R.byProvider([{ provider: 'OpenAI' }, { provider: 'Anthropic' }, { provider: ' anthropic ' }, { provider: '' }, {}])),
    [{ provider: 'Anthropic', n: 2 }, { provider: 'OpenAI', n: 1 }]);
});
