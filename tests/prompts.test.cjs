// Sofya's prompts (functions/prompt-list.js, prompts.js): filling in the gaps, what can't be saved, and reading them from
// the site.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../functions/prompt-list');
const Prompts = require('../functions/prompts');
const B = require('../functions/branches');

test('gaps are filled in, parts come and go, and what’s filled in is never read for gaps', () => {
  assert.equal(L.render('Hi {{a}}.', { a: 'Ann' }), 'Hi Ann.');
  assert.equal(L.render('A{{#x}} yes{{/x}}{{^x}} no{{/x}}', { x: true }), 'A yes');
  assert.equal(L.render('A{{#x}} yes{{/x}}{{^x}} no{{/x}}', {}), 'A no');
  const lines = 'A\n{{#x}}\nB\n{{/x}}\nC';
  assert.equal(L.render(lines, { x: 1 }), 'A\nB\nC');
  assert.equal(L.render(lines, {}), 'A\nC');
  assert.equal(L.render('{{a}} {{b}}', { a: '{{b}} $& {{#x}}', b: '2' }), '{{b}} $& {{#x}} 2');
});

test('every prompt has what it starts as, which works; only the two that began on the site have none', () => {
  for (const p of L.LIST) {
    const s = Prompts.seed(p.key);
    assert.equal(!s, !!p.plain, p.key);
    if (s) assert.equal(L.issue(p.key, s), '', p.key);
  }
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '../functions/prompts')).sort(), L.LIST.filter((p) => !p.plain).map((p) => p.key + '.md').sort());
});

test('every prompt asked for in the code is on the list', () => {
  const dir = path.join(__dirname, '../functions');
  const asked = fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/prompts\.get\('([^']+)'\)|\bseed\('([^']+)'\)/g)].map((m) => m[1] || m[2]));
  assert.ok(asked.length > 10);
  for (const k of asked) assert.ok(L.of(k), k);
});

test('a change that would stop Sofya working can’t be proposed, nor one to a prompt that’s locked', () => {
  const was = Prompts.seed('sofya-one-liner');
  const change = (key, body) => B.validChange('skills/' + key, { kind: 'skill', note: 'n', before: null, after: { title: 'T', description: 'D', body, files: [] } });
  assert.equal(change('sofya-one-liner', was + '\nBe kind.').after.body, was + '\nBe kind.');
  assert.throws(() => change('sofya-one-liner', was.replace('{{project}}', '')), /needs \{\{project\}\}/);
  assert.throws(() => change('sofya-one-liner', was + '{{projct}}'), /doesn’t know \{\{projct\}\}/);
  assert.throws(() => change('sofya-one-liner', was.replace('{{/has_one}}', '')), /never closed|isn’t open/);
  assert.throws(() => change('sofya-one-liner', ' '), /empty/);
  assert.throws(() => change('sofya-unprompted', Prompts.seed('sofya-unprompted')), /voted on/);
  assert.equal(change('home-letter', 'Write {{anything}}').after.body, 'Write {{anything}}');
  assert.equal(change('paper-review', '').after.body, '', 'any other skill as before');
});

function site(docs){
  const errors = [], reads = { n: 0 };
  let t = 0;
  const db = { collection: () => ({ doc: (k) => ({
    get: async () => { reads.n++; if (docs === 'down') throw new Error('down'); return { exists: k in docs, data: () => docs[k] }; },
    create: async (d) => { if (k in docs) throw Object.assign(new Error('there'), { code: 6 }); docs[k] = d; } }) }) };
  return { p: Prompts({ db, logger: { error: (m, x) => errors.push(x) }, now: () => t }), docs, errors, reads, later: () => { t += 61000; } };
}
test('read from the site, at most a minute old', async () => {
  const s = site({ 'sofya-knowledge': { body: ' Know less. ' } });
  assert.equal(await s.p.get('sofya-knowledge'), 'Know less.');
  s.docs['sofya-knowledge'].body = 'Know more.';
  assert.equal(await s.p.get('sofya-knowledge'), 'Know less.');
  assert.equal(s.reads.n, 1);
  s.later();
  assert.equal(await s.p.get('sofya-knowledge'), 'Know more.');
});
test('the ones not on the site yet are put there as they were, never over one that is', async () => {
  const s = site({ 'sofya-tools': { body: 'Mine, {{person}}.' } });
  assert.equal(await s.p.get('sofya-pitch'), Prompts.seed('sofya-pitch'));
  assert.equal(Object.keys(s.docs).length, L.LIST.filter((p) => !p.plain).length);
  assert.equal(s.docs['sofya-tools'].body, 'Mine, {{person}}.');
  assert.deepEqual(s.errors, []);
  assert.equal(await s.p.get('home-letter'), '', 'nothing to start from: whoever asks says so');
});
test('one that can’t work, or can’t be read, never leaves Sofya without a prompt, and is logged', async () => {
  const s = site({ 'sofya-one-liner': { body: 'Say something nice.' } });
  assert.equal(await s.p.get('sofya-one-liner'), Prompts.seed('sofya-one-liner'));
  assert.match(s.errors[0].wrong, /\{\{project\}\}/);
  const d = site('down');
  assert.equal(await d.p.get('sofya-tools'), Prompts.seed('sofya-tools'));
  assert.equal(d.errors.length, 1);
});
