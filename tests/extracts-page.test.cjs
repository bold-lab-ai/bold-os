// A project's Research tab (src/assets/js/pages/project-research.js): a reference's purpose and the extracts saved under a
// reference or a baseline. The real page script runs in linkedom against a fake Firestore that records every read, listener
// and write, so what each click writes (and what it never writes) is checked as the page sends it.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { parseHTML } = require('linkedom');
const source = fs.readFileSync('src/assets/js/pages/project-research.js', 'utf8');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const clone = x => JSON.parse(JSON.stringify(x));
const PURPOSES = ['uses', 'builds-on', 'compares', 'contrasts', 'motivates', 'background'];
const R = 'projectWorkspaces/p1/related', B = 'projectWorkspaces/p1/baselines';

// ---- a fake Firestore: paths, snapshots fed in by hand, every write and read recorded ----
function makeDb() {
  const store = {}, listeners = [], log = [], reads = [];
  const snap = rows => ({ docs: rows.map(r => ({ id: r.id, data: () => { const d = clone(r); delete d.id; return d; } })), size: rows.length, empty: !rows.length, metadata: { fromCache: false, hasPendingWrites: false },
    forEach(f) { this.docs.forEach(f); } });
  function coll(p) {
    return { path: p, orderBy() { return this; }, where() { return this; }, limit() { return this; },
      doc(id) { return docRef(p + '/' + id); },
      add(data) { log.push({ op: 'add', path: p, data: clone(data) }); return Promise.resolve(docRef(p + '/new')); },
      get() { reads.push(p); return Promise.resolve(snap(store[p] || [])); },
      onSnapshot(cb, err) { const l = { path: p, cb, err, active: true, unsubs: 0 }; listeners.push(l); return () => { l.active = false; l.unsubs++; }; } };
  }
  function docRef(p) {
    const i = p.lastIndexOf('/');
    return { path: p, id: p.slice(i + 1), collection(n) { return coll(p + '/' + n); },
      update(d) { log.push({ op: 'update', path: p, data: clone(d) }); return Promise.resolve(); },
      set(d, o) { log.push({ op: o && o.merge ? 'update' : 'set', path: p, data: clone(d) }); return Promise.resolve(); },
      delete() { log.push({ op: 'delete', path: p }); return Promise.resolve(); },
      get() { reads.push(p); return Promise.resolve({ exists: false, data: () => ({}) }); } };
  }
  const db = { collection: n => coll(n), log, reads, listeners,
    batch() { const ops = []; return { delete(r) { ops.push({ op: 'delete', path: r.path }); return this; }, update(r, d) { ops.push({ op: 'update', path: r.path, data: clone(d) }); return this; },
      set(r, d) { ops.push({ op: 'set', path: r.path, data: clone(d) }); return this; },
      commit() { log.push({ op: 'batch', ops }); return Promise.resolve(); } }; },
    seed(p, rows) { store[p] = rows; },
    emit(p, rows) { store[p] = rows; listeners.filter(l => l.active && l.path === p).forEach(l => l.cb(snap(rows))); },
    active(re) { return listeners.filter(l => l.active && re.test(l.path)); },
    writes() { return log; } };
  return db;
}

// ---- the page: real project-research.js, drawn as project.js draws it ----
function harness(oo) {
  const { document, window, Event } = parseHTML('<html><body><div id="panel"></div></body></html>');
  let focused = null;
  Object.defineProperty(document, 'activeElement', { get: () => focused });
  const db = makeDb(), confirmations = [];
  const state = { answer: true };
  const BOLD = { escapeHtml: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    confirmAction: p => { confirmations.push(p); return Promise.resolve(state.answer); } };
  const firebase = { firestore: { FieldValue: { serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }), delete: () => ({ __sentinel: 'delete' }) } },
    app: () => ({ functions: () => ({ httpsCallable: () => () => new Promise(() => {}) }) }) };
  const ctx = { document, window, BOLD, firebase, console, URL, Date, setTimeout, setImmediate, clearTimeout };
  vm.runInNewContext(source, ctx);
  const PR = window.ProjectResearch;
  const panel = document.getElementById('panel');
  const o = Object.assign({ db, pid: 'p1', me: 'ines@example.test', myName: 'Ines', canAdd: true, canEdit: true, whyNot: 'Only its people, PIs and admins add to it' }, oo || {});
  const card = { id: 'p1', title: 'P' };
  function patchSelects() {   // linkedom has no select.value: give each one what a browser's has
    panel.querySelectorAll('select').forEach(s => Object.defineProperty(s, 'value', { configurable: true,
      get() { const opts = [...s.querySelectorAll('option')]; const sel = opts.filter(x => x.hasAttribute('selected'))[0] || opts[0]; return sel ? (sel.getAttribute('value') != null ? sel.getAttribute('value') : sel.textContent) : ''; },
      set(v) { [...s.querySelectorAll('option')].forEach(x => { if ((x.getAttribute('value') != null ? x.getAttribute('value') : x.textContent) === v) x.setAttribute('selected', ''); else x.removeAttribute('selected'); }); } }));
  }
  function render() { panel.innerHTML = PR.html(card, null, redrawHtml, o); patchSelects(); PR.wire(panel, o, redrawWire); }
  function redrawHtml() { if (!(focused && focused.closest && focused.closest('.lp-form'))) render(); }   // project.js redrawResearch
  function redrawWire() { render(); }                                                                       // project.js's wire callback
  const h = { document, panel, db, o, PR, confirmations, state, Event, render,
    focus(el) { focused = el; }, blur() { focused = null; },
    // the lists, as Firestore would feed them
    load(related, baselines) { render(); db.emit(R, related || []); db.emit(B, baselines || []); db.emit('projectWorkspaces/p1/experiments', []); db.emit('projectWorkspaces/p1/benchmarks', []); } };
  return h;
}
const REF = (id, o) => Object.assign({ id, url: 'https://arxiv.org/abs/' + id, title: 'Paper ' + id, by: { email: 'pat@example.test', name: 'Pat' }, at: 1 }, o || {});
const EXTRACT = (id, o) => Object.assign({ id, text: 'Extract ' + id + ' word for word', by: { email: 'pat@example.test', name: 'Pat' }, at: Number(String(id).replace(/\D/g, '')) || 1 }, o || {});
const text = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
const buttons = scope => [...scope.querySelectorAll('button, a')];
const inFigure = el => !!el.closest('figure');
function row(h, title) { const li = [...h.panel.querySelectorAll('.lp-refs > li')].filter(l => { const t = l.querySelector('.lp-ref-title'); return t && text(t).indexOf(title) >= 0; })[0]; assert.ok(li, 'no row titled ' + title); return li; }
function btn(scope, label, where) {   // where: 'row' (outside any extract), 'extract' (inside one), or either
  const hit = buttons(scope).filter(b => text(b) === label && (where === 'row' ? !inFigure(b) : where === 'extract' ? inFigure(b) : true))[0];
  assert.ok(hit, 'no "' + label + '" button' + (where ? ' (' + where + ')' : '')); return hit;
}
function click(h, el) { if (el.hasAttribute('disabled')) return false; el.click(); return true; }   // a browser doesn't click a disabled button
function put(h, el, v) { h.focus(el); el.value = v; el.dispatchEvent(new h.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }
function submit(h, form) { const e = new h.Event('submit', { cancelable: true, bubbles: true }); form.dispatchEvent(e); h.blur(); }
const writesTo = (h, p) => h.db.writes().filter(w => w.path === p);

// ================= purpose =================
test('adding a reference with a purpose writes it; adding a baseline never writes one', async () => {
  const h = harness(); h.load([], []);
  click(h, h.panel.querySelector('[data-add=related]'));
  const form = h.panel.querySelector('form[data-form=related]'); assert.ok(form, 'the reference form opens');
  const sel = form.querySelector('select[name=purpose]'); assert.ok(sel, 'the reference form has a purpose dropdown');
  const opts = [...sel.querySelectorAll('option')];
  assert.deepEqual(opts.map(o => o.getAttribute('value')), [''].concat(PURPOSES), 'the empty choice, then the six');
  assert.match(text(opts[0]), /none selected/i, 'the empty choice says none is selected');
  assert.match(text(opts[0]), /purpose within project/i, 'and what the field is');
  assert.equal(form.querySelector('textarea'), null, 'no box to explain why');
  put(h, form.querySelector('input[name=url]'), 'https://arxiv.org/abs/2301.00001');
  put(h, sel, 'builds-on');
  submit(h, form); await settle();
  const adds = h.db.writes().filter(w => w.op === 'add' && w.path === R);
  assert.equal(adds.length, 1); assert.equal(adds[0].data.purpose, 'builds-on'); assert.equal(adds[0].data.url, 'https://arxiv.org/abs/2301.00001');
  assert.equal(adds[0].data.by.email, 'ines@example.test');
  // a baseline: no dropdown, and no purpose key at all
  h.load([], []);
  click(h, h.panel.querySelector('[data-add=baselines]'));
  const bform = h.panel.querySelector('form[data-form=baselines]'); assert.ok(bform);
  assert.equal(bform.querySelector('select'), null, 'a baseline has no purpose');
  put(h, bform.querySelector('input[name=url]'), 'https://arxiv.org/abs/2301.00002');
  submit(h, bform); await settle();
  const badds = h.db.writes().filter(w => w.op === 'add' && w.path === B);
  assert.equal(badds.length, 1); assert.equal('purpose' in badds[0].data, false);
});

test('editing a purpose writes only purpose, shows it as a tag, and can clear it', async () => {
  const h = harness(); h.load([REF('r1')], []);
  const unset = row(h, 'Paper r1').querySelector('.lp-tag'); assert.ok(unset, 'a pill when none is set'); assert.equal(text(unset), 'Purpose unstated');
  click(h, btn(row(h, 'Paper r1'), 'Edit', 'row'));
  let form = row(h, 'Paper r1').querySelector('form.lp-form'); assert.ok(form, 'the edit opens a form in the row');
  put(h, form.querySelector('select'), 'compares'); submit(h, form); await settle();
  const ups = writesTo(h, R + '/r1'); assert.equal(ups.length, 1); assert.equal(ups[0].op, 'update'); assert.deepEqual(ups[0].data, { purpose: 'compares' });
  h.db.emit(R, [REF('r1', { purpose: 'compares' })]);
  const tag = row(h, 'Paper r1').querySelector('.lp-tag'); assert.ok(tag, 'the purpose shows'); assert.equal(text(tag), 'Compared against in this project');
  assert.doesNotMatch(text(tag), /purpose/i, 'the pill is the value alone, not the field name again'); assert.doesNotMatch(text(row(h, 'Paper r1')), /unstated/, 'nothing says unstated once one is set'); assert.equal(row(h, 'Paper r1').querySelectorAll('.lp-tag').length, 1, 'one pill');
  click(h, btn(row(h, 'Paper r1'), 'Edit', 'row'));
  form = row(h, 'Paper r1').querySelector('form.lp-form');
  assert.equal(form.querySelector('select').value, 'compares', 'it starts on what is set');
  put(h, form.querySelector('select'), ''); submit(h, form); await settle();
  assert.deepEqual(writesTo(h, R + '/r1')[1].data, { purpose: '' });
});

test('a baseline row has no purpose control', () => {
  const h = harness(); h.load([], [REF('b1')]);
  assert.equal(buttons(row(h, 'Paper b1')).filter(b => text(b) === 'Edit' && !inFigure(b)).length, 0);
  assert.ok(buttons(row(h, 'Paper b1')).filter(b => text(b) === 'Extracts').length === 1, 'but it has Extracts');
});

// ================= extract listeners =================
test('opening the tab starts no extract listener and reads no extracts; each row opens and closes its own', async () => {
  const h = harness(); h.load([REF('r1'), REF('r2')], [REF('b1')]);
  assert.equal(h.db.active(/extracts$/).length, 0, 'no listener on open');
  assert.equal(h.db.reads.filter(p => /extracts$/.test(p)).length, 0, 'no read on open');
  const q1 = btn(row(h, 'Paper r1'), 'Extracts'); assert.equal(text(q1), 'Extracts', 'no number');
  click(h, q1);
  assert.deepEqual(h.db.active(/extracts$/).map(l => l.path), [R + '/r1/extracts']);
  h.db.emit(R + '/r1/extracts', [EXTRACT('q1'), EXTRACT('q2')]);
  assert.equal(text(btn(row(h, 'Paper r1'), 'Extracts')), 'Extracts', 'still no number with extracts in');
  assert.equal(row(h, 'Paper r1').querySelectorAll('figure').length, 2, 'each extract is a figure');
  assert.ok(row(h, 'Paper r1').querySelector('figure blockquote'), 'an extract is a blockquote');
  assert.ok(text(row(h, 'Paper r1')).indexOf('Extract q1 word for word') >= 0);
  click(h, btn(row(h, 'Paper r1'), 'Extracts'));   // close
  assert.equal(h.db.active(/extracts$/).length, 0, 'closing calls its unsubscribe');
  assert.equal(h.db.listeners.filter(l => /extracts$/.test(l.path))[0].unsubs, 1);
  assert.equal(row(h, 'Paper r1').querySelectorAll('figure').length, 0, 'closed: no extracts shown');
  click(h, btn(row(h, 'Paper r1'), 'Extracts')); click(h, btn(row(h, 'Paper r2'), 'Extracts')); click(h, btn(row(h, 'Paper b1'), 'Extracts'));
  assert.deepEqual(h.db.active(/extracts$/).map(l => l.path).sort(), [B + '/b1/extracts', R + '/r1/extracts', R + '/r2/extracts'].sort(), 'a baseline’s extracts sit under baselines');
  h.PR.stop();
  assert.equal(h.db.active(/./).length, 0, 'stop() closes every listener, the extracts’ too');
});

test('a reference that disappears closes its extract listener', async () => {
  const h = harness(); h.load([REF('r1'), REF('r2')], []);
  click(h, btn(row(h, 'Paper r1'), 'Extracts')); click(h, btn(row(h, 'Paper r2'), 'Extracts'));
  assert.equal(h.db.active(/extracts$/).length, 2);
  h.db.emit(R, [REF('r2')]);
  assert.deepEqual(h.db.active(/extracts$/).map(l => l.path), [R + '/r2/extracts']);
});

test('an extract snapshot that arrives after the project changed shows nothing', async () => {
  const h = harness(); h.load([REF('r1')], []);
  click(h, btn(row(h, 'Paper r1'), 'Extracts'));
  const old = h.db.listeners.filter(l => /extracts$/.test(l.path))[0];
  h.o.pid = 'p2'; h.render();   // another project: follow() restarts
  h.db.emit('projectWorkspaces/p2/related', [REF('r1')]);
  old.cb({ docs: [{ id: 'z', data: () => ({ text: 'STALE EXTRACT', by: { email: 'a@x', name: 'A' }, at: 1 }) }], metadata: { fromCache: false } });
  assert.equal(h.panel.textContent.indexOf('STALE EXTRACT'), -1);
  assert.equal(h.db.active(/projectWorkspaces\/p1\//).length, 0, 'nothing of the first project is still followed');
});

// ================= adding an extract =================
test('+ Extract writes text, by and at, nothing else, under a reference and under a baseline; no tags, no emoji', async () => {
  const h = harness(); h.load([REF('r1')], [REF('b1')]);
  for (const [title, coll] of [['Paper r1', R], ['Paper b1', B]]) {
    click(h, btn(row(h, title), 'Extracts')); h.db.emit(coll + '/' + title.slice(-2) + '/extracts', []);
    click(h, btn(row(h, title), '+ Extract'));
    const form = row(h, title).querySelector('form.lp-form'); assert.ok(form, 'the form is a .lp-form, so a redraw leaves it alone');
    const ta = form.querySelector('textarea'); assert.ok(ta);
    assert.ok(ta.classList.contains('no-tags') && ta.classList.contains('no-emoji'));
    put(h, ta, 'x -> y :tada: @Pat'); submit(h, form); await settle();
    const adds = h.db.writes().filter(w => w.op === 'add' && w.path === coll + '/' + title.slice(-2) + '/extracts');
    assert.equal(adds.length, 1, 'one write under ' + title);
    assert.deepEqual(Object.keys(adds[0].data).sort(), ['at', 'by', 'text']);
    assert.equal(adds[0].data.text, 'x -> y :tada: @Pat'); assert.deepEqual(adds[0].data.by, { email: 'ines@example.test', name: 'Ines' }); assert.equal(typeof adds[0].data.at, 'number');
  }
  assert.equal(h.db.writes().filter(w => w.path === R || w.path === B).length, 0, 'the extract form is not taken for an add-a-reference form');
});

test('an empty extract is not written', async () => {
  const h = harness(); h.load([REF('r1')], []);
  click(h, btn(row(h, 'Paper r1'), 'Extracts')); h.db.emit(R + '/r1/extracts', []);
  click(h, btn(row(h, 'Paper r1'), '+ Extract'));
  put(h, row(h, 'Paper r1').querySelector('textarea'), '   ');
  submit(h, row(h, 'Paper r1').querySelector('form.lp-form')); await settle();
  assert.equal(h.db.writes().length, 0);
});

test('an extract is at most 1000 characters: the box says so, and a longer one is not written', async () => {
  const h = harness(); h.load([REF('r1')], []);
  click(h, btn(row(h, 'Paper r1'), 'Extracts')); h.db.emit(R + '/r1/extracts', []);
  click(h, btn(row(h, 'Paper r1'), '+ Extract'));
  const ta = row(h, 'Paper r1').querySelector('textarea'); assert.equal(ta.getAttribute('maxlength'), '1000');
  put(h, ta, 'x'.repeat(1001)); submit(h, row(h, 'Paper r1').querySelector('form.lp-form')); await settle();
  assert.equal(h.db.writes().length, 0, 'nothing is written');
  assert.match(text(row(h, 'Paper r1')), /at most 1000 characters/);
  put(h, row(h, 'Paper r1').querySelector('textarea'), 'x'.repeat(1000)); submit(h, row(h, 'Paper r1').querySelector('form.lp-form')); await settle();
  assert.equal(h.db.writes().filter(w => w.op === 'add').length, 1, '1000 characters are written');
});

test('what is typed in an extract survives a redraw, and a snapshot while typing does not replace the box', async () => {
  const h = harness(); h.load([REF('r1')], []);
  click(h, btn(row(h, 'Paper r1'), 'Extracts')); h.db.emit(R + '/r1/extracts', []);
  click(h, btn(row(h, 'Paper r1'), '+ Extract'));
  const ta = row(h, 'Paper r1').querySelector('textarea'); put(h, ta, 'half a quo');   // the cursor stays in it
  h.db.emit(R + '/r1/extracts', [EXTRACT('q9')]);       // an extract lands from someone else, from the extracts' own listener
  h.db.emit(R, [REF('r1'), REF('r2')]);              // and the list changes
  assert.ok(h.panel.contains(ta), 'the box being typed in is the same one');
  assert.equal(ta.value, 'half a quo');
  h.blur(); h.db.emit(R + '/r1/extracts', [EXTRACT('q9'), EXTRACT('q10')]);   // the cursor leaves: the redraw may happen
  assert.equal(row(h, 'Paper r1').querySelector('textarea').value, 'half a quo', 'the draft is kept in the page’s state');
  assert.equal(row(h, 'Paper r1').querySelectorAll('figure').length, 2);
});

// ================= edit and remove =================
function open(h, id = 'r1', extracts) { click(h, btn(row(h, 'Paper ' + id), 'Extracts')); h.db.emit(R + '/' + id + '/extracts', extracts); }
const fig = (h, id) => { const f = [...h.panel.querySelectorAll('figure')].filter(x => text(x).indexOf('Extract ' + id + ' ') >= 0)[0]; assert.ok(f, 'no extract ' + id); return f; };

test('editing an extract’s text writes only the new text', async () => {
  const h = harness(); h.load([REF('r1')], []); open(h, 'r1', [EXTRACT('q1')]);
  click(h, btn(fig(h, 'q1'), 'Edit'));
  const form = fig(h, 'q1').querySelector('form.lp-form'); assert.ok(form, 'the edit is a .lp-form');
  const ta = form.querySelector('textarea'); assert.equal(ta.value, 'Extract q1 word for word', 'it starts on the text');
  assert.ok(ta.classList.contains('no-tags') && ta.classList.contains('no-emoji'));
  put(h, ta, 'The corrected -> text'); submit(h, form); await settle();
  const ups = writesTo(h, R + '/r1/extracts/q1'); assert.equal(ups.length, 1); assert.equal(ups[0].op, 'update');
  assert.deepEqual(ups[0].data, { text: 'The corrected -> text' });
});

test('Remove on an extract deletes that extract', async () => {
  const h = harness(); h.load([REF('r1')], []); open(h, 'r1', [EXTRACT('q1'), EXTRACT('q2')]);
  click(h, btn(fig(h, 'q2'), 'Remove')); await settle();
  assert.deepEqual(h.db.writes().filter(w => w.op === 'delete').map(w => w.path), [R + '/r1/extracts/q2']);
});

// ================= removing a reference =================
test('removing a reference asks first, names its extracts, and deletes them before the reference', async () => {
  const h = harness(); h.load([REF('r1')], []);
  h.db.seed(R + '/r1/extracts', [EXTRACT('q1'), EXTRACT('q2')]);
  click(h, btn(row(h, 'Paper r1'), 'Remove', 'row')); await settle();
  assert.equal(h.confirmations.length, 1, 'it asks');
  assert.match(h.confirmations[0].effects.join(' '), /2 extracts/);
  assert.match(h.confirmations[0].effects.join(' '), /deleted too/i);
  const w = h.db.writes();
  const ref = w.map((x, i) => x.op === 'delete' && x.path === R + '/r1' ? i : -1).filter(i => i >= 0);
  assert.equal(ref.length, 1, 'the reference is deleted');
  const extractDeletes = []; w.slice(0, ref[0]).forEach(x => { if (x.op === 'batch') x.ops.forEach(o => extractDeletes.push(o.path)); else if (x.op === 'delete') extractDeletes.push(x.path); });
  assert.deepEqual(extractDeletes.sort(), [R + '/r1/extracts/q1', R + '/r1/extracts/q2'], 'both extracts are gone before the reference');
  assert.equal(w.slice(ref[0] + 1).length, 0);
});

test('declining the removal deletes nothing', async () => {
  const h = harness(); h.load([REF('r1')], []); h.state.answer = false;
  h.db.seed(R + '/r1/extracts', [EXTRACT('q1')]);
  click(h, btn(row(h, 'Paper r1'), 'Remove', 'row')); await settle();
  assert.equal(h.confirmations.length, 1); assert.match(h.confirmations[0].effects.join(' '), /1 extract/);
  assert.equal(h.db.writes().length, 0);
});

test('a reference with no extracts is removed as before, and its popup names none', async () => {
  const h = harness(); h.load([REF('r1')], []); h.db.seed(R + '/r1/extracts', []);
  click(h, btn(row(h, 'Paper r1'), 'Remove', 'row')); await settle();
  assert.equal(h.confirmations.length, 1); assert.doesNotMatch(h.confirmations[0].effects.join(' '), /extract/i);
  assert.deepEqual(h.db.writes().filter(w => w.op === 'delete').map(w => w.path), [R + '/r1']);
  assert.ok(h.db.reads.indexOf(R + '/r1/extracts') >= 0, 'it read the extracts before the popup');
});

test('451 extracts are deleted in batches of at most 450, all before the reference', async () => {
  const h = harness(); h.load([], [REF('b1')]);
  h.db.seed(B + '/b1/extracts', Array.from({ length: 451 }, (_, i) => EXTRACT('q' + i)));
  click(h, btn(row(h, 'Paper b1'), 'Remove', 'row')); await settle();
  assert.match(h.confirmations[0].effects.join(' '), /451 extracts/);
  const w = h.db.writes(), batches = w.filter(x => x.op === 'batch');
  assert.deepEqual(batches.map(b => b.ops.length).sort((a, b) => b - a), [450, 1]);
  assert.equal(w[w.length - 1].op, 'delete'); assert.equal(w[w.length - 1].path, B + '/b1');
});

// ================= who may do what =================
test('someone who sees the project but is not on it: every control is greyed out, and this feature adds no reasons', async () => {
  const h = harness({ me: 'nell@example.test', myName: 'Nell', canAdd: false, canEdit: false }); h.load([REF('r1')], [REF('b1')]);
  open(h, 'r1', [EXTRACT('q1'), EXTRACT('q2')]);
  click(h, btn(row(h, 'Paper b1'), 'Extracts')); h.db.emit(B + '/b1/extracts', [EXTRACT('q3')]);
  for (const title of ['Paper r1', 'Paper b1']) {
    const controls = buttons(row(h, title)).filter(b => b.tagName === 'BUTTON' && text(b) !== 'Extracts');
    const labels = controls.map(text);
    for (const need of ['+ Extract', 'Remove', 'Edit']) assert.ok(labels.indexOf(need) >= 0, title + ' shows ' + need);
    for (const c of controls) { assert.ok(c.hasAttribute('disabled'), title + ': “' + text(c) + '” is disabled'); if (text(c) !== 'Remove' || inFigure(c)) assert.equal(c.getAttribute('title'), null, title + ': “' + text(c) + '” has no reason of this feature’s own'); assert.equal(click(h, c), false); }
  }
  assert.ok(buttons(row(h, 'Paper r1')).some(b => text(b) === 'Edit' && !inFigure(b)), 'the purpose Edit is there, greyed out');
  assert.ok(buttons(fig(h, 'q1')).some(b => text(b) === 'Edit') && buttons(fig(h, 'q1')).some(b => text(b) === 'Remove'));
  assert.equal(h.db.writes().length, 0, 'nothing was written');
});

test('the one who added a reference, though not on the project, may edit its purpose and its extracts', async () => {
  const h = harness({ me: 'pat@example.test', myName: 'Pat', canAdd: false, canEdit: false }); h.load([REF('r1')], []);
  open(h, 'r1', [EXTRACT('q1', { by: { email: 'ines@example.test', name: 'Ines' } })]);
  assert.equal(btn(row(h, 'Paper r1'), 'Edit', 'row').hasAttribute('disabled'), false, 'purpose');
  assert.equal(btn(fig(h, 'q1'), 'Edit').hasAttribute('disabled'), false, 'an extract’s Edit');
  assert.equal(btn(fig(h, 'q1'), 'Remove').hasAttribute('disabled'), false, 'an extract’s Remove');
});


test('an extract has only Edit and Remove: no Verify or Undo, whatever else it carries', async () => {
  const h = harness(); h.load([REF('r1')], [REF('b1')]);
  const old = { human: { by: { email: 'ines@example.test', name: 'Ines' }, at: 5 } };   // a mark left by an earlier build
  open(h, 'r1', [EXTRACT('q1'), EXTRACT('q2', old)]);
  click(h, btn(row(h, 'Paper b1'), 'Extracts')); h.db.emit(B + '/b1/extracts', [EXTRACT('q3', old)]);
  assert.equal(h.panel.querySelectorAll('figure').length, 3);
  assert.doesNotMatch(text(h.panel), /Verif|Undo|Not verified/);
  assert.deepEqual([...new Set(buttons(h.panel).filter(inFigure).map(text))].sort(), ['Edit', 'Remove']);
});
