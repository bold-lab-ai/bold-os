// Pinned and recent (stars.js): the pure parts. cleanTitle names a page from its <title>;
// nameFor retakes it once the page says what it is; order ranks a person's pages by their last
// visit; norm keeps an address as its exact page (file + query + hash); addr is the current page.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function clientStars(opts){
  opts = opts || {};
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/stars.js'), 'utf8');
  const BOLD = { escapeHtml: (s) => String(s), onUser(){} };
  const BoldThings = { NEVER: opts.never || [] };
  const window = { BoldThings, BOLD };
  const ctx = {
    window, BOLD, BoldThings, self: null,
    document: { getElementById: () => null, querySelector: () => null, createElement: () => ({ setAttribute(){}, classList: { add(){}, toggle(){} } }) },
    location: opts.location || { pathname: '', search: '', hash: '' },
    localStorage: { getItem: () => null, setItem(){} },
  };
  ctx.self = ctx;
  vm.runInNewContext(src, ctx);
  return BOLD.stars;
}

const stars = clientStars();

test('cleanTitle drops the site\'s own tag from a page\'s title', () => {
  assert.strictEqual(stars.cleanTitle('Project | BOLD Lab'), 'Project');
  assert.strictEqual(stars.cleanTitle('GPU servers | BOLD Lab'), 'GPU servers');
  assert.strictEqual(stars.cleanTitle('How to ship | BOLD.OS'), 'How to ship');
  assert.strictEqual(stars.cleanTitle('BOLD LLM · BOLD Lab'), 'BOLD LLM');
  assert.strictEqual(stars.cleanTitle(''), 'BOLD.OS');
});

test('order ranks pages by their most recent visit first', () => {
  const out = stars.order({ a: { href: 'page:a.html', at: 1 }, b: { href: 'page:b.html', at: 3 }, c: { href: 'page:c.html', at: 2 } });
  assert.strictEqual(out.map((x) => x.href).join(','), 'page:b.html,page:c.html,page:a.html');
});

test('nameFor retakes a page\'s name once the page says what it is, and only then', () => {
  assert.strictEqual(stars.nameFor({ name: 'Project' }, 'BOLD OS | BOLD Lab'), 'BOLD OS');
  assert.strictEqual(stars.nameFor({ name: 'BOLD OS' }, 'BOLD OS | BOLD Lab'), '');
  assert.strictEqual(stars.nameFor({ name: 'Project' }, 'Project | BOLD Lab'), '');
  assert.strictEqual(stars.nameFor(null, 'Project | BOLD Lab'), 'Project');
});

test('norm keeps an address as its exact page: file + query + hash', () => {
  assert.strictEqual(stars.norm('project.html#id=A&tab=work&card=C1'), 'project.html#id=A&tab=work&card=C1');
  assert.strictEqual(stars.norm('https://bold-lab-ai.github.io/bold-os/project.html#id=A'), 'project.html#id=A');
  assert.strictEqual(stars.norm('/pr-79/problem.html?problem=Z'), 'problem.html?problem=Z');
  assert.strictEqual(stars.norm('list-item.html?id=W'), 'list-item.html?id=W');
  assert.strictEqual(stars.norm('people.html#top'), 'people.html#top');
  assert.strictEqual(stars.norm('people.html'), 'people.html');
  assert.strictEqual(stars.norm('people'), 'people.html');
  assert.strictEqual(stars.norm(''), 'index.html');
});

test('addr is the current page, empty for a never-monitor page', () => {
  const card = clientStars({ location: { pathname: '/pr-79/project.html', search: '', hash: '#id=A&card=C' } });
  assert.strictEqual(card.addr(), 'project.html#id=A&card=C');
  const hidden = clientStars({ location: { pathname: '/settings.html', search: '', hash: '' }, never: ['settings.html'] });
  assert.strictEqual(hidden.addr(), '');
});
