// Pinned and recent (stars.js): the pure parts. cleanTitle names a thing from the page's
// <title>; nameFor retakes it once the page says what it is; order ranks a person's things by
// their last visit; hrefOf opens a thing's page through BoldThings' TYPES. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function clientStars(){
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/stars.js'), 'utf8');
  const BOLD = { escapeHtml: (s) => String(s), onUser(){} };
  const BoldThings = {
    pageThing: () => '',
    parse: (t) => { const m = /^([a-z-]+):([^#]+)(?:#(.*))?$/.exec(String(t || '')); return m ? { type: m[1], id: m[2], part: m[3] || '', key: encodeURIComponent(t) } : null; },
    TYPES: {
      project: { href: (id) => 'project.html#id=' + id },
      guide: { href: (id, d, part) => 'guide.html?guide=' + encodeURIComponent(id) + (part ? '#' + part : '') },
      page: { href: (id, d, part) => (/\.html$/.test(id) ? id : 'index.html') + (part ? '#' + part : '') },
    },
  };
  const window = { BoldThings, BOLD };
  const ctx = {
    window, BOLD, BoldThings, self: null,
    document: { getElementById: () => null, querySelector: () => null, createElement: () => ({ setAttribute(){}, classList: { add(){}, toggle(){} } }) },
    location: { pathname: '', search: '', hash: '' },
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

test('order ranks things by their most recent visit first', () => {
  const out = stars.order({ a: { thing: 'page:a.html', at: 1 }, b: { thing: 'page:b.html', at: 3 }, c: { thing: 'page:c.html', at: 2 } });
  assert.strictEqual(out.map((x) => x.thing).join(','), 'page:b.html,page:c.html,page:a.html');
});

test('nameFor retakes a thing\'s name once the page says what it is, and only then', () => {
  assert.strictEqual(stars.nameFor({ name: 'Project' }, 'BOLD OS | BOLD Lab'), 'BOLD OS');
  assert.strictEqual(stars.nameFor({ name: 'BOLD OS' }, 'BOLD OS | BOLD Lab'), '');
  assert.strictEqual(stars.nameFor({ name: 'Project' }, 'Project | BOLD Lab'), '');
  assert.strictEqual(stars.nameFor(null, 'Project | BOLD Lab'), 'Project');
});

test('hrefOf opens a thing\'s page through BoldThings', () => {
  assert.strictEqual(stars.hrefOf('project:abc'), 'project.html#id=abc');
  assert.strictEqual(stars.hrefOf('guide:how-to#intro'), 'guide.html?guide=how-to#intro');
  assert.strictEqual(stars.hrefOf('page:people.html'), 'people.html');
  assert.strictEqual(stars.hrefOf('page:people.html#top'), 'people.html#top');
  assert.strictEqual(stars.hrefOf(''), '#');
  assert.strictEqual(stars.hrefOf('not-a-thing'), '#');
});
