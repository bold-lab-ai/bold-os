// A web address in a project/paper abstract is a clickable link — whether typed
// plain or wrapped in $…$ (which used to be read as a formula) — while real
// maths is still set with KaTeX (src/assets/js/card-model.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function load(katex){
  const ctx = {
    BOLD: {
      escapeHtml: esc,
      IMAGE: /!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/g,
      imageHtml: (alt, url) => '<a class="md-img-link" href="' + esc(url) + '" target="_blank" rel="noopener"><img class="md-img" src="' + esc(url) + '" alt="' + esc(alt) + '"></a>'
    },
    katex: katex
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('src/assets/js/card-model.js', 'utf8'), ctx);
  return ctx;
}
const KATEX = { renderToString: (src) => '<span class="katex" data-tex="' + esc(src) + '"></span>' };
const LINK = /<a href="https:\/\/dev\.bold-lab\.ai" target="_blank" rel="noopener">https:\/\/dev\.bold-lab\.ai<\/a>/;
const LINK_PERIOD = new RegExp(LINK.source + '\\.');

test('a URL in an abstract is a link, its closing punctuation kept out of the link', () => {
  const h = load(KATEX).renderAbstractHtml('If interested, join the project and/or go to https://dev.bold-lab.ai.');
  assert.match(h, LINK_PERIOD);
  assert.doesNotMatch(h, /class="katex"/);
});

test('a URL wrapped in $…$ (read as a formula) is a link, not maths', () => {
  const h = load(KATEX).renderAbstractHtml('go to $https://dev.bold-lab.ai$.');
  assert.match(h, LINK_PERIOD);
  assert.doesNotMatch(h, /class="katex"/);
});

test('real maths is still rendered with KaTeX, and a URL beside it is a link', () => {
  const h = load(KATEX).renderAbstractHtml('The loss is $L = x^2$; the site is https://dev.bold-lab.ai.');
  assert.match(h, /class="katex" data-tex="L = x\^2"/);
  assert.match(h, LINK_PERIOD);
});

test('the no-KaTeX fallback also linkifies URLs', () => {
  const h = load(undefined).renderAbstractHtml('See https://dev.bold-lab.ai. for more.');
  assert.match(h, LINK_PERIOD);
});
