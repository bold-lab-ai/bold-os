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

test('keeps text fields and textareas, never selects, secrets, files, search or checkboxes', () => {
  const d = el('body', {}, [
    el('input', { id: 'a', type: 'text' }), el('input', { id: 'b' }), el('textarea', { id: 'c' }), el('select', { id: 'd' }),
    el('input', { id: 'e', type: 'password' }), el('input', { id: 'f', type: 'file' }), el('input', { id: 'g', type: 'checkbox' }),
    el('input', { id: 'apiToken', type: 'text' }), el('div', { class: 'search-box' }, [el('input', { id: 'h' })]),
    el('div', { 'data-no-draft': '' }, [el('textarea', { id: 'i' })]), el('input', { id: 'j', role: 'combobox' })]);
  const keep = ['a', 'b', 'c'], skip = ['d', 'e', 'f', 'g', 'apiToken', 'h', 'i', 'j'];
  keep.forEach(id => assert.ok(D.eligible(byId(d, id)), id + ' kept'));
  skip.forEach(id => assert.ok(!D.eligible(byId(d, id)), id + ' not kept'));
});

test('a field is keyed by data-draft-key, or its id with its tag and label; never by its place (PR #54)', () => {
  const who = el('input', { name: 'who' }), tas = [el('textarea'), el('textarea')];
  const title = el('input', { id: 'fieldInput', 'aria-label': 'Title' }), collab = el('input', { id: 'fieldInput', 'aria-label': 'Collaborators' });
  const d = el('body', {}, [
    el('input', { id: 'pfTitle' }), el('input', { 'data-draft-key': 'note', id: 'x' }),
    el('div', { id: 'form1' }, [who, ...tas]),
    el('div', {}, [el('textarea', { id: 'f-1700000000000' })])]);
  assert.strictEqual(D.fieldKey(byId(d, 'pfTitle')), '#pfTitle|input|');
  assert.strictEqual(D.fieldKey(byId(d, 'x')), 'k:note');
  assert.notStrictEqual(D.fieldKey(title), D.fieldKey(collab), 'one id for every edited field: told apart by label');
  assert.strictEqual(D.fieldKey(who), null, 'a name under an ancestor is no key');
  assert.strictEqual(D.fieldKey(tas[0]), null, 'a place on the page is no key: one thread\'s reply box would be another\'s');
  assert.strictEqual(D.fieldKey(byId(d, 'f-1700000000000')), null, 'a made-up id is no key');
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

test('in a form drawn for one record (data-draft-scope), each field is kept under that record and its name there', () => {
  const r1 = el('textarea', { class: 'md-field' }), r2 = el('textarea', { class: 'md-field' });
  const title = el('input', { class: 'bs-w-title' }), text = el('textarea', { class: 'md-field no-tags' });
  const named = el('input', { name: 'topic' }), fixedId = el('input', { id: 'jfName' }), fixedId2 = el('input', { id: 'jfName' });
  const twoA = el('textarea'), twoB = el('textarea'), self = el('textarea', { 'data-draft-scope': 'comments', 'data-key': 'p:7' });
  el('body', {}, [
    el('form', { 'data-draft-scope': 'reply:m1' }, [r1]), el('form', { 'data-draft-scope': 'reply:m2' }, [r2]),
    el('form', { 'data-draft-scope': 'new-post' }, [title, text]),
    el('form', { 'data-draft-scope': 'rota:Edit:s1' }, [named]),
    el('div', { 'data-draft-scope': 'jr-changes:a' }, [fixedId]), el('div', { 'data-draft-scope': 'jr-changes:b' }, [fixedId2]),
    el('div', { 'data-draft-scope': 'x' }, [twoA, twoB]), self]);
  assert.strictEqual(D.fieldKey(r1), 's:reply:m1|textarea|only');
  assert.notStrictEqual(D.fieldKey(r1), D.fieldKey(r2), 'one thread’s reply is never another’s');
  assert.strictEqual(D.fieldKey(title), 's:new-post|input|c:bs-w-title');
  assert.strictEqual(D.fieldKey(text), 's:new-post|textarea|only', 'the shared classes name nothing');
  assert.strictEqual(D.fieldKey(named), 's:rota:Edit:s1|input|n:topic');
  assert.notStrictEqual(D.fieldKey(fixedId), D.fieldKey(fixedId2), 'the same ids drawn for two records: kept apart by the record');
  assert.strictEqual(D.fieldKey(twoA), null, 'two nameless fields in one form: neither is kept');
  assert.strictEqual(D.fieldKey(self), 's:comments|textarea|d:p:7', 'a box can be its own scope, named by its data-key');
});
