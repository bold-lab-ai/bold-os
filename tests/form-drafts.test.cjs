// Drafts (form-drafts.js): what someone types into a form is kept until it's sent, so going back
// to the page puts it back. These test its pure parts: which fields it keeps, under what key,
// and when it puts a draft back.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/form-drafts.js'), 'utf8'), ctx);
const D = ctx.window.BoldDrafts;

// Just enough of the DOM for fieldKey and eligible: el(tag, attrs, children).
function el(tag, attrs = {}, kids = []){
  const e = { tagName: tag.toUpperCase(), attrs, kids, parentElement: null,
    get id(){ return attrs.id || ''; },
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    matches(sel){ return sel.split(',').some(s => { s = s.trim();
      if (s[0] === '.') return (attrs.class || '').split(' ').includes(s.slice(1));
      const m = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(s); if (m) return m[1] in attrs && (m[2] === undefined || attrs[m[1]] === m[2]);
      return s === tag; }); },
    closest(sel){ for (let p = e; p; p = p.parentElement) if (p.matches(sel)) return p; return null; },
    querySelectorAll(sel){ const out = []; (function walk(n){ n.kids.forEach(k => { if (k.matches(sel)) out.push(k); walk(k); }); })(e); return out; } };
  kids.forEach(k => { k.parentElement = e; });
  return e;
}
function find(root, test){ return [root, ...root.querySelectorAll('input, textarea, select, div')].find(test); }
const byId = (root, id) => find(root, n => n.id === id);

test('keeps text fields, textareas and selects, never secrets, files, search or checkboxes', () => {
  const d = el('body', {}, [
    el('input', { id: 'a', type: 'text' }), el('input', { id: 'b' }), el('textarea', { id: 'c' }), el('select', { id: 'd' }),
    el('input', { id: 'e', type: 'password' }), el('input', { id: 'f', type: 'file' }), el('input', { id: 'g', type: 'checkbox' }),
    el('input', { id: 'apiToken', type: 'text' }), el('div', { class: 'search-box' }, [el('input', { id: 'h' })]),
    el('div', { 'data-no-draft': '' }, [el('textarea', { id: 'i' })]), el('input', { id: 'j', role: 'combobox' })]);
  const keep = ['a', 'b', 'c', 'd'], skip = ['e', 'f', 'g', 'apiToken', 'h', 'i', 'j'];
  keep.forEach(id => assert.ok(D.eligible(byId(d, id)), id + ' kept'));
  skip.forEach(id => assert.ok(!D.eligible(byId(d, id)), id + ' not kept'));
});

test('a field is keyed by data-draft-key, its id, or its place under an ancestor with an id', () => {
  const who = el('input', { name: 'who' }), tas = [el('textarea'), el('textarea')], loose = el('textarea', { class: 'loose' });
  const d = el('body', {}, [
    el('input', { id: 'pfTitle' }), el('input', { 'data-draft-key': 'note', id: 'x' }),
    el('div', { id: 'form1' }, [who, ...tas]),
    el('div', {}, [el('textarea', { id: 'f-1700000000000' })]), loose]);
  assert.strictEqual(D.fieldKey(byId(d, 'pfTitle')), '#pfTitle');
  assert.strictEqual(D.fieldKey(byId(d, 'x')), 'k:note');
  assert.strictEqual(D.fieldKey(who), '#form1 [name=who]');
  assert.strictEqual(D.fieldKey(tas[0]), '#form1 textarea:1');
  assert.strictEqual(D.fieldKey(tas[1]), '#form1 textarea:2');
  assert.strictEqual(D.fieldKey(byId(d, 'f-1700000000000')), null, 'a made-up id is no key');
  assert.strictEqual(D.fieldKey(loose), null, 'nothing stable to key it by');
});

test('a draft goes back only into a field still holding what it held before they typed', () => {
  const e = { v: 'my abstract', b: '' };
  assert.strictEqual(D.restoreValue(e, ''), 'my abstract', 'a new, empty form');
  assert.strictEqual(D.restoreValue(e, 'something else'), null, 'the page filled it differently');
  assert.strictEqual(D.restoreValue({ v: 'edited text', b: 'saved text' }, 'saved text'), 'edited text', 'an edit form');
  assert.strictEqual(D.restoreValue({ v: 'same', b: '' }, 'same'), null, 'already there');
  assert.strictEqual(D.restoreValue(null, ''), null);
});

test('drafts are per page, query and hash, and kept 30 days', () => {
  assert.strictEqual(D.pageKey({ pathname: '/bold-os/project.html', search: '', hash: '#id=abc' }), '/bold-os/project.html#id=abc');
  const now = Date.now();
  assert.ok(D.fresh({ t: now - 864e5, f: {} }, now));
  assert.ok(!D.fresh({ t: now - 31 * 864e5, f: {} }, now));
  assert.ok(!D.fresh(null, now));
});
