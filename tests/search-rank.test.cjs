// Search ranking (src/assets/js/search-rank.js, copied to functions/ on deploy), shared by the site's search and the agents': the whole before its words (#251).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/search-rank.js'), 'utf8'), ctx);
const R = ctx.module.exports;

const items = [
  { title: 'Behind the Tokens', where: 'Talk', text: 'Intelligence is possible only because the world has structure. ' + 'Filler words go here. '.repeat(20) + 'Deep models learn it.' },
  { title: 'DreamTeam', where: 'Project', text: 'Foundation world models can simulate diverse environments.' },
  { title: 'Sparse world models for control', where: 'Project', text: 'Planning.' },
  { title: 'World models', where: 'Project', text: 'A line of work.' },
  { title: 'Models of the world', where: 'Talk', text: 'A talk.' },
];
const titles = (q) => Array.from(R.rank(items, q), (r) => r.item.title);

test('a title that is the query comes first, then the phrase in a title, then in a text', () => {
  assert.deepStrictEqual(titles('world models').slice(0, 3), ['World models', 'Sparse world models for control', 'DreamTeam']);
});

test('the words close together come before the words far apart', () => {
  const t = titles('world models');
  assert.ok(t.indexOf('Models of the world') < t.indexOf('Behind the Tokens'));
});

test('every word must match: one that has only the first word is left out', () => {
  assert.ok(!titles('world tokens').includes('World models'));
  assert.deepStrictEqual(titles('world tokens'), ['Behind the Tokens']);
});

test('a phrase is found through plurals and British spellings', () => {
  const r = R.rank([{ title: 'Generalisation in world models', where: '', text: '' }], 'generalization in world model');
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].tier, 4);
});

test('autocomplete prefixLast matches 2-char trailing prefixes and raw un-stemmed prefixes without breaking default search', () => {
  const docs = [
    { title: 'World models', where: 'Project', text: '' },
    { title: 'Studies overview', where: 'Guide', text: '' },
    { title: 'Generalisation guide', where: 'Guide', text: '' },
  ];
  // Default rank: "mo" does not match "models" (only partial match on "world").
  const def = R.rank(docs, 'world mo');
  assert.strictEqual(def.filter((h) => !h.partial).length, 0);
  // With prefixLast: both words match ("world" exact + "mo" prefix of "models").
  const pre = R.rank(docs, 'world mo', { prefixLast: true });
  assert.strictEqual(pre.filter((h) => !h.partial).length, 1);
  assert.strictEqual(pre[0].item.title, 'World models');
  assert.deepStrictEqual(Array.from(R.rank(docs, 'studie', { prefixLast: true }), (h) => h.item.title), ['Studies overview']);
  assert.deepStrictEqual(Array.from(R.rank(docs, 'generalis', { prefixLast: true }), (h) => h.item.title), ['Generalisation guide']);
  // Default search still never matches "rl" inside "world".
  assert.strictEqual(R.rank(docs, 'rl').length, 0);
});

test('autocomplete fuzzy mode tolerates typos and ranks exact/prefix matches ahead of fuzzy ones', () => {
  const docs = [
    { title: 'BOLDiquette', where: 'Handbook', text: '' },
    { title: 'Projects', where: 'Section', text: '' },
    { title: 'Projections', where: 'Talk', text: '' },
  ];
  assert.deepStrictEqual(Array.from(R.rank(docs, 'boldiquet', { prefixLast: true, fuzzy: true }), (h) => h.item.title), ['BOLDiquette']);
  const res = Array.from(R.rank(docs, 'proejct', { prefixLast: true, fuzzy: true }), (h) => h.item.title);
  assert.strictEqual(res[0], 'Projects');
});

test('edgePrefixes, indexTerms, and queryAnchors index raw, stemmed, and lab synonym forms cleanly', () => {
  const prefs = Array.from(R.edgePrefixes('Reinforcement Learning Studies', 90));
  assert.ok(prefs.includes('re'));
  assert.ok(prefs.includes('reinforcem'));
  assert.ok(prefs.includes('rl'));
  assert.ok(prefs.includes('studie'));
  assert.ok(prefs.includes('study'));

  const terms = Array.from(R.indexTerms('How to use Reinforcement Learning for control', 160));
  assert.ok(terms.includes('rl'));
  assert.ok(terms.includes('control'));
  assert.ok(!terms.includes('how'));

  const a1 = R.queryAnchors('how to submit a sparse paper');
  assert.deepStrictEqual(Array.from(a1.prefixAnchors), ['submit', 'sparse']);
  const a2 = R.queryAnchors('rl');
  assert.deepStrictEqual(Array.from(a2.prefixAnchors), ['rl']);
});

test('inlineCompletion produces non-destructive ghost text only for direct folded prefixes', () => {
  assert.deepStrictEqual(Object.assign({}, R.inlineCompletion('boldiq', 'BOLDiquette')), { rest: 'uette', full: 'BOLDiquette' });
  assert.deepStrictEqual(Object.assign({}, R.inlineCompletion('gpu s', 'GPU servers')), { rest: 'ervers', full: 'GPU servers' });
  assert.deepStrictEqual(Object.assign({}, R.inlineCompletion('world ', 'World models')), { rest: 'models', full: 'World models' });
  assert.strictEqual(R.inlineCompletion('models', 'World models'), null);
  assert.strictEqual(R.inlineCompletion('BOLDiquette', 'BOLDiquette'), null);
});
