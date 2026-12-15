// A section's page shows its parts as a second menu bar under the section tabs
// (pages/guide.js): a part far down the page is one click away, and the part on
// show is marked, as in the contents. The bar's markup is a pure function
// (guide-subtabs.js), tested here directly. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The module is UMD; load it the way the repo loads page scripts (vm), with a
// module shim so its CommonJS branch runs and hands back the exports.
function loadModule(file){
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { module: mod, self: {} });
  return mod.exports;
}
const S = loadModule('src/assets/js/guide-subtabs.js');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const anchorOf = (p) => 'p-' + p.id;
const PARTS = [
  { id: 'general-boldiquette', title: 'General BOLDiquette' },
  { id: 'labiquette', title: 'Labiquette' },
  { id: 'slackiquette', title: 'Slackiquette' },
  { id: 'bold-code-of-conduct', title: 'The BOLD Code of Conduct' },
];

test('the current section gets a bar of links to its parts', () => {
  assert.equal(
    S.html('Norms', PARTS, anchorOf, esc),
    '<nav class="gd-subtabs" aria-label="Parts of Norms">' +
      '<a href="#p-general-boldiquette">General BOLDiquette</a>' +
      '<a href="#p-labiquette">Labiquette</a>' +
      '<a href="#p-slackiquette">Slackiquette</a>' +
      '<a href="#p-bold-code-of-conduct">The BOLD Code of Conduct</a></nav>'
  );
});

test('part titles and anchors are escaped and run through the page’s anchor', () => {
  assert.equal(
    S.html('Sec', [{ id: 'x', title: 'A <b> & "q"' }, { id: 'y', title: 'Plain' }], (p) => 'a-' + p.id, esc),
    '<nav class="gd-subtabs" aria-label="Parts of Sec">' +
      '<a href="#a-x">A &lt;b&gt; &amp; &quot;q&quot;</a>' +
      '<a href="#a-y">Plain</a></nav>'
  );
});

test('a section with fewer than two parts gets no bar', () => {
  assert.equal(S.html('People', [{ id: 'who-is-bold', title: 'Who is BOLD' }], anchorOf, esc), '');
});

test('a page without sections gets no bar, and an unnamed section reads “Other”', () => {
  assert.equal(S.html(null, PARTS, anchorOf, esc), '');
  assert.ok(S.html('', PARTS, anchorOf, esc).includes('aria-label="Parts of Other"'));
});

test('the module sets a global for the browser (no module system)', () => {
  const win = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src/assets/js/guide-subtabs.js'), 'utf8'), { self: win });
  assert.equal(typeof win.BoldGuideSubtabs.html, 'function');
});

test('the page draws it under the tabs, and the part on show is marked in it', () => {
  const js = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/guide.js'), 'utf8');
  assert.match(js, /return BoldGuideSubtabs\.html\(t, t === null \? \[\] : shown\(\), anchor, esc\);/, 'the page builds the bar from the shared function');
  assert.equal((js.match(/tabsHtml\(\) \+\s*subTabsHtml\(\) \+/g) || []).length, 2, 'the page and the viewed version both draw it under the tabs');
  assert.match(js, /querySelectorAll\('\.guide-contents a, \.gd-subtabs a'\)/, 'the part on show is marked, as in the contents');
  const css = fs.readFileSync(path.join(__dirname, '../src/assets/css/pages/guide.css'), 'utf8');
  assert.match(css, /\.gd-subtabs\{display:flex; flex-wrap:wrap;/);
  assert.match(css, /\.gd-subtabs a\.is-current\{color:var\(--ink\); font-weight:600;\}/);
});

test('every page that loads the guide script loads the sub-tabs module first', () => {
  const pages = [];
  (function walk(dir){
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.html')) pages.push(p);
    }
  })(path.join(__dirname, '..', 'src/pages'));
  const using = pages.filter((p) => fs.readFileSync(p, 'utf8').includes('pages/guide.js'));
  assert.ok(using.length, 'sanity: some pages use the guide script');
  for (const p of using) {
    const scriptsLine = fs.readFileSync(p, 'utf8').split('\n').find((l) => l.trim().startsWith('scripts:'));
    const scripts = (scriptsLine.match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
    const i = scripts.indexOf('guide-subtabs.js'), g = scripts.indexOf('pages/guide.js');
    assert.ok(i !== -1 && i < g, path.relative(process.cwd(), p) + ' loads guide-subtabs.js before pages/guide.js');
  }
});
