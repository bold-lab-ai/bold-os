// One item of a collection (functions/collections.js), on a page: its header (title, probation, what's proposed for it, the buttons
// to change it), its fields, the sections its collection adds (lists.js extend), its form, its comments (lists.js) and its
// history. On every item's own page (pages/list-item.js), and as the header of one that has a page built for it (an event's:
// pages/event.js). Who changes it at once, and whether anyone else proposes to, is its collection's `changes`. #edit opens
// its form; #<a section's id>, that tab.
//
// BoldItem.mount({ body, store: its Firestore collection, id, isNew?, db?, header?: only that, `body` being the page's .hero, with
//   the form and the text in it, public?: read signed out too (public-db.js), side?: the column beside the page (bold.css .side-col) its
//   details go in, each changed on its own with a pencil, as its title and description are, in place of one form (the rows: X.rows),
//   history?: the id of the section for its history, comments?: false for none (two items on a page: an occurrence, under its series), onItem?(item or null), false to draw nothing: it's leaving for another page }) → { redraw(), item() }.
window.BoldItem = { mount: function(o){
  var body = o.body, def = BoldCollections.of(o.store).def, esc = BOLD.escapeHtml, L = window.BoldLists, X = L.extra(def.extra || def.key), store = o.store, db = o.db || firebase.firestore(BOLD.getApp());
  var params = new URLSearchParams(location.search), isNew = !!o.isNew, id = o.id || '';
  var ref = !isNew && /^[A-Za-z0-9_-]{1,80}$/.test(id) ? db.collection(store).doc(id) : null;
  var x = null, was = null, loaded = false, waiting = [], known = [], form = isNew ? 'new' : '', busy = false, notice = '';
  var One = def.one.charAt(0).toUpperCase() + def.one.slice(1);
  var BACK = '<a class="back-link" href="' + def.page + '">&larr; ' + esc(def.all ? def.title : 'All ' + def.plural) + '</a>';
  var KEYS = def.asked.map(function(f){ return f.key; }), FILES = def.fields.filter(function(f){ return f.type === 'file'; });
  var TITLE = def.titled.key, TEXT = def.text.key;

  function side(d){ var o = {}, v = def.flat(d || {}); KEYS.forEach(function(k){ if (v[k] !== undefined) o[k] = v[k]; }); return o; }
  function mine(){ return waiting.filter(function(q){ return q.id === BOLD.branchId(); })[0] || null; }
  // The item as shown: as the branch you're on makes it.
  function fresh(){ return x ? null : waiting.filter(function(q){ return q.kind === 'new'; })[0] || null; }   // proposed, not yet on the list
  function shown(){ var q = mine() || fresh(); return q && q.after && q.kind !== 'delete' ? Object.assign({}, x, q.after) : x; }
  // Changed at once, rather than proposed (`changes`): by whoever added it, a PI or an admin, and not while on a branch; on
  // some lists by whoever has the page's Edit, or by PIs and admins alone.
  function atOnce(){
    if (def.changes === 'edit') return true;
    if (def.changes === 'staff') return BOLD.isFullWrite();
    if (def.changes === 'review') return false;
    return (def.changes === 'own' || !BOLD.branch()) && !!x && !!L.mail() && (BOLD.isFullWrite() || (X.owns ? X.owns(x) : String(x.createdBy || '').toLowerCase() === L.mail()));
  }
  // Why this person can't change it, or add one, or ''.
  function off(){ return isNew ? L.cannotAdd(def) : !BOLD.can(def.area, 'edit') ? BOLD.cannotReason(def.area, 'edit') : def.changes === 'staff' && !BOLD.isFullWrite() ? 'Only PIs and admins change ' + def.title : def.changes === 'own' && x && !atOnce() ? 'Only PIs and admins, and ' + (X.whose || 'whoever added it') + ', can change this ' + def.one : ''; }

  function optionOf(o){ return Array.isArray(o) ? o : [o, o]; }
  function valueHtml(f, v){
    if (f.type === 'check') return v ? 'Yes' : '';
    if (f.type === 'number' && !v && !f.required) return '';
    if (v === undefined || v === null || v === '') return '';
    if (f.type === 'url') return '<a href="' + esc(v) + '" target="_blank" rel="noopener noreferrer">' + esc(String(v).replace(/^https?:\/\//, '').replace(/\/$/, '')) + '</a>';
    if (f.type === 'markdown') return '<div class="md-desc">' + BoldMarkdown.render(v) + '</div>';
    if (f.type === 'lines') return f.code ? BOLD.copyBoxHtml(v) : '<p class="li-lines">' + esc(v) + '</p>';
    if (f.type === 'select') { var o = f.options.map(optionOf).filter(function(c){ return c[0] === v; })[0] || [v, v]; return L.dot(o) + esc(o[1]); }
    if (f.type === 'date') return esc(new Date(v + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));
    // A person's or a project's name comes after (names).
    if (f.type === 'person' || f.type === 'project' || f.type === 'item') return '<span class="li-named" data-type="' + f.type + '" data-of="' + esc(f.of || '') + '" data-key="' + esc(f.key) + '" data-id="' + esc(v) + '">…</span>';
    return esc(v);
  }
  function inputHtml(f, v){
    var a = ' data-key="' + esc(f.key) + '"', max = f.max && f.type !== 'number' ? ' maxlength="' + f.max + '"' : '';
    v = v === undefined || v === null ? '' : v;
    var hint = f.hint ? '<span class="event-form-hint">' + esc(f.hint) + '</span>' : '';
    if (f.type === 'check') return '<label class="jn-check"><input type="checkbox"' + a + (v ? ' checked' : '') + '> ' + esc(f.label) + '</label>';
    var name = esc(f.label) + (f.required ? '' : ' (optional)') + hint;
    if (f.type === 'files') return '<div class="li-files"' + a + '><p class="event-form-head">' + name + '</p>' + BoldFilesField.html(v || []) + '</div>';
    if (f.type === 'json') { v = typeof v === 'string' ? v : JSON.stringify(v || {}, null, 2); }
    if (f.type === 'lines' || f.type === 'json') return '<label>' + name + '<textarea rows="' + (f.rows || 3) + '" class="no-tags' + (f.code || f.type === 'json' ? ' no-emoji li-code" spellcheck="false' : '') + '"' + a + max + '>' + esc(v) + '</textarea></label>';
    if (f.type === 'markdown') return '<label>' + name + '<textarea class="md-field" rows="5"' + a + max + ' data-preview-class="md-desc">' + esc(v) + '</textarea></label>';
    if (f.type === 'person' || f.type === 'project' || f.type === 'item') return '<label>' + name + '<select' + a + ' data-choices="' + f.type + '" data-of="' + esc(f.of || '') + '"><option value="' + esc(v) + '">' + (v ? '…' : '') + '</option></select></label>';
    if (f.type === 'select') return '<label>' + name + '<select' + a + '>' + (f.required && v ? '' : '<option value="">' + (f.required ? 'Choose…' : '') + '</option>') + f.options.map(optionOf).map(function(o){
      return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
    return '<label>' + name + '<input type="' + (f.type === 'url' ? 'url" spellcheck="false' : f.type === 'number' ? 'number" step="' + (f.whole ? 1 : 'any') + (f.min !== undefined ? '" min="' + f.min : '') + (f.max !== undefined ? '" max="' + f.max : '') : f.type) + '"' + a + max + ' value="' + esc(v) + '"></label>';
  }
  function formHtml(d){
    return '<div class="event-form li-form" data-draft-scope="' + esc(store + ':' + (id || 'new')) + '">' +
      (function(v){ return def.asked.map(function(f){ return f.when ? '<div data-when="' + esc(f.when) + '">' + inputHtml(f, v[f.key]) + '</div>' : inputHtml(f, v[f.key]); }).join(''); })(side(d)) +
      FILES.map(function(f){ return fileInputHtml(f, d[f.key]); }).join('') +
      (isNew && def.ids ? '<label>' + esc(def.ids.label) + (def.ids.required ? '' : ' (optional)') + '<span class="event-form-hint">' + esc(def.ids.hint || '') + '</span><input type="text" class="li-id no-tags no-emoji" spellcheck="false" maxlength="' + (def.ids.max || 60) + '"></label>' : '') +
      (isNew && !REVIEW ? L.whyHtml() : noteHtml(isNew ? 'What it’s for, for whoever reviews it' : atOnce() ? 'What you changed (optional)' : 'What you changed, and why')) + endHtml(isNew && !REVIEW ? 'Add the ' + def.one : atOnce() ? 'Save' : go(isNew ? 'Propose it' : 'Propose the change'), !atOnce() && (!isNew || REVIEW));
  }
  // A file (functions/item-files.js): chosen here, saved after the rest.
  function size(n){ return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function fileInputHtml(f, v){
    var has = v && v.path;
    return '<label>' + esc(f.label) + ' (optional)<span class="event-form-hint">' + (has ? 'Now: ' + esc(v.name) + ' (' + size(v.size || 0) + '). Choose another to replace it. ' : '') + esc(f.hint || '') + '</span>' +
      '<input type="file" data-file="' + esc(f.key) + '" accept=".zip,.pdf,.tex,.sty,.bib,.txt,.md,.docx,.pptx"></label>' + (has ? '<label class="jn-check"><input type="checkbox" data-drop="' + esc(f.key) + '"> Remove the file</label>' : '');
  }
  function fileHtml(f, v){
    return !v || !v.path ? '' : '<div class="li-file"><button type="button" class="btn-box is-primary li-get" data-field="' + esc(f.key) + '">Download</button> <span class="proj-meta">' + esc(v.name) + ' · ' + size(v.size || 0) +
      (v.at ? ' · updated ' + esc(new Date(v.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })) : '') + '</span><p class="ev-error" hidden></p></div>';
  }
  // What's to do with the files once it's saved → a function (id) → Promise; or { error }.
  function filesOf(el){
    var todo = [], bad = '';
    FILES.forEach(function(f){
      var pick = el.querySelector('[data-file="' + f.key + '"]'), drop = el.querySelector('[data-drop="' + f.key + '"]'), file = pick && pick.files[0];
      if (file && file.size > 5 * 1024 * 1024) bad = f.label + ' must be 5 MB or smaller.';
      if (file) todo.push(function(to){
        return new Promise(function(ok, no){ var r = new FileReader(); r.onload = function(){ ok(String(r.result).split(',')[1] || ''); }; r.onerror = function(){ no(new Error('Couldn’t read the file.')); }; r.readAsDataURL(file); })
          .then(function(b64){ return L.call({ action: 'upload', store: store, id: to, field: f.key, name: file.name, file: b64 }); });
      });
      else if (drop && drop.checked) todo.push(function(to){ return L.call({ action: 'unfile', store: store, id: to, field: f.key }); });
    });
    return { error: bad, any: todo.length > 0, go: function(to){ return todo.reduce(function(p, t){ return p.then(function(){ return t(to); }); }, Promise.resolve()); } };
  }
  // A field asked for only if another is set.
  function whens(){
    Array.prototype.forEach.call(body.querySelectorAll('.li-form [data-when]'), function(w){ var on = body.querySelector('.li-form [data-key="' + w.getAttribute('data-when') + '"]'); w.hidden = !(on && (on.type === 'checkbox' ? on.checked : on.value)); });
  }
  body.addEventListener('change', whens);
  function noteHtml(label){ return '<label>' + label + '<input type="text" class="li-note" maxlength="300"></label>'; }
  var REVIEW = def.changes === 'review';
  function go(text){ var b = BOLD.branch(); return b ? 'Commit to ' + (b.num ? '#' + b.num : 'the change you’re on') : text; }
  // drafts: it's a proposal, so it can be saved as a draft, for nobody to review yet (not onto a branch that's open already).
  function endHtml(go, drafts){
    return '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save">' + esc(go) + '</button>' + (drafts && !BOLD.branch() ? '<button type="button" class="ev-save ev-stage li-draft">Save draft</button>' : '') + '<button type="button" class="ev-cancel">Cancel</button></div></div>';
  }
  function read(){
    var out = {};
    Array.prototype.forEach.call(body.querySelectorAll('.li-form [data-key]'), function(i){ out[i.getAttribute('data-key')] = i.classList.contains('li-files') ? BoldFilesField.read(i) : i.type === 'checkbox' ? i.checked : i.value; });
    return out;
  }

  // The people and projects named on the page, and those to choose from in its form, once they're loaded.
  function names(){
    Array.prototype.forEach.call(body.querySelectorAll('.li-named'), function(s){
      var type = s.getAttribute('data-type'), v = s.getAttribute('data-id');
      L.choices(type, s.getAttribute('data-of')).then(function(l){
        var o = l.filter(function(c){ return c[0] === v; })[0];
        s.innerHTML = o ? '<a href="' + esc(L.choiceHref(type, o)) + '">' + esc(o[1]) + '</a>' : 'Someone or something that’s gone';
        // The page goes back to what it's in (`within`).
        var back = o && def.within === s.getAttribute('data-key') && body.querySelector('.back-link');
        if (back) { back.href = L.choiceHref(type, o); back.textContent = '← ' + o[1]; }
      }, function(){ s.textContent = 'Couldn’t load the name'; });
    });
    Array.prototype.forEach.call(body.querySelectorAll('select[data-choices]'), function(s){
      var now = s.value, type = s.getAttribute('data-choices');
      L.choices(type, s.getAttribute('data-of')).then(function(l){
        s.innerHTML = '<option value=""></option>' + l.map(function(c){ return '<option value="' + esc(c[0]) + '"' + (c[0] === now ? ' selected' : '') + '>' + esc(c[1]) + '</option>'; }).join('');
      }, function(){ fail('Couldn’t load who or what to choose from. Reload the page.'); });
    });
  }

  // The list's own sections of an item's page (lists.js extend): under its fields, or each in a tab.
  var tab = '';
  function tabsHtml(secs){
    if (!secs.length) return '';
    return '<div class="tabs" role="tablist" aria-label="' + esc(One) + '">' + [{ id: '', title: 'Overview' }].concat(secs).map(function(s){
      return '<button type="button" class="tab li-tab' + (s.id === tab ? ' active' : '') + '" data-tab="' + esc(s.id) + '" role="tab" aria-selected="' + (s.id === tab) + '">' + esc(s.title) + '</button>'; }).join('') + '</div>';
  }
  window.addEventListener('hashchange', function(){ if (!form && loaded) render(); });

  function waitingHtml(){
    var on = mine(), list = waiting.filter(function(q){ return q !== on; });
    return (on ? '<p class="event-form-hint">' + (on.kind === 'delete' ? 'The proposed change you’re on removes it' : 'Shown as the proposed change you’re on makes it') + ': <a href="' + esc(BOLD.branchPage(on.id)) + '">see it</a>.</p>' : '') +
      list.map(function(q){
        return '<p class="event-form-hint">' + esc((q.by && q.by.name) || 'Someone') + ' proposed ' + (q.kind === 'delete' ? 'removing' : q.kind === 'new' ? 'adding' : 'changing') + ' it: <a href="' + esc(BOLD.branchPage(q.id)) + '">' + esc(q.note || 'see it') + '</a>.' +
          // Claude's review of it, on a list that has them (functions/reviewer.js).
          (!def.reviews ? '' : q.review && q.review.of === (q.editedAt || q.at) ? ' <strong>Reviewer: ' + esc(q.review.verdict) + '.</strong> ' + esc(q.review.summary) : ' Claude is reviewing it…') + '</p>';
      }).join('');
  }
  // The page's parts, each redrawn only when it changes: the header, its fields, and a place for each section of the list's
  // own, which stays as it is between redraws (one may hold a page of its own: an experiment's).
  var top = document.createElement('div'), mid = document.createElement(o.header ? 'div' : 'main'), slots = {}, drawn = {};
  function put(el, html){ if (drawn[el === top ? 't' : 'm'] !== html) { drawn[el === top ? 't' : 'm'] = html; el.innerHTML = html; } if (el.parentNode !== body) { if (el === top) body.textContent = ''; body.appendChild(el); } }
  // A list's own addition to its form, once for each time it's drawn.
  function extra(){ var f = body.querySelector('.li-form'); if (f && !f.hasAttribute('data-extra')) { f.setAttribute('data-extra', ''); if (window.BoldFilesField) BoldFilesField.bind(f); if (X.form) X.form(f); } }
  // Part of another item, shown above it on the page (an occurrence, under its series): a smaller heading of its own.
  var part = '';
  function hero(h, rest, over){ if (o.side && editing === TITLE) h = editorHtml(TITLE);
    var html = part ? (over || '') + '<h2 class="li-part">' + part + '</h2>' + rest : BACK + (over || '') + (o.side && editing === TITLE ? h : '<h1>' + h + '</h1>') + rest; return o.header ? html : '<div class="hero">' + html + '</div>'; }
  function sections(list, item){
    Object.keys(slots).forEach(function(k){ slots[k].hidden = true; });
    list.forEach(function(s){
      var el = slots[s.id];
      if (!el) { el = slots[s.id] = document.createElement('div'); el.className = 'li-section'; body.insertBefore(el, s.first ? mid : null); }
      el.hidden = false; s.draw(el, item, db);
    });
  }
  // ---------- one detail at a time (o.side) ----------
  // A row: { key, label, html, off: why it can't be changed, edit(host) → a function that reads it: { the fields it changes } or { error } };
  // or a field's key, for the field as it is. X.rows(item) → them; its title and its description are two more.
  var editing = '', reads = null, failed = '';
  function fieldRow(key, v){
    var f = def.asked.filter(function(a){ return a.key === key; })[0];
    return { key: key, label: f.label, html: valueHtml(f, v[key]), edit: function(host){
      host.innerHTML = inputHtml(f, v[key]);
      return function(){ var i = host.querySelector('[data-key]'), out = {}; out[key] = i.type === 'checkbox' ? i.checked : i.value; return out; };
    } };
  }
  // The pencil, for whoever is signed in: greyed out, with why, for whoever can't.
  function pencil(row, why, cls){ return L.mail() ? BOLD.pencilButton(' data-detail="' + esc(row.key) + '"', row.off || why, cls ? row.say : esc(row.label).toLowerCase(), cls || '') : ''; }
  function editorHtml(key){
    return '<form class="event-form li-detail" data-draft-scope="' + esc(store + ':' + id + ':' + key) + '"><div class="li-detail-in"></div><p class="ev-error"' + (failed ? '' : ' hidden') + '>' + esc(failed) + '</p>' +
      '<div class="event-form-actions"><button type="submit" class="ev-save">Save</button><button type="button" class="li-detail-off">Cancel</button></div></form>';
  }
  function sideHtml(rows, why, buttons){
    return (X.sideTitle ? '<h2 class="side-title">' + esc(X.sideTitle(x)) + '</h2>' : '') + rows.map(function(w){
      return '<section class="side-box"><h3 class="side-box-title">' + esc(w.label) + (editing === w.key || w.fixed ? '' : pencil(w, why)) + '</h3><div class="li-detail-value">' + (editing === w.key ? editorHtml(w.key) : w.html || '<span class="detail-muted">None</span>') + '</div></section>';
    }).join('') + (L.mail() ? '<section class="side-box li-side-acts">' + buttons + '</section>' : '');
  }
  function openDetail(key){
    var rows = X.rows(x).map(function(w){ return typeof w === 'string' ? fieldRow(w, def.flat(x)) : w; }).concat([fieldRow(TITLE, def.flat(x)), fieldRow(TEXT, def.flat(x))]);
    var row = rows.filter(function(w){ return w.key === key; })[0];
    editing = key; failed = ''; notice = ''; render();
    var host = (o.side.querySelector('.li-detail-in') || body.querySelector('.li-detail-in'));
    reads = row.edit(host);
    var first = host.querySelector('input, select, textarea'); if (first) first.focus();
  }
  function closeDetail(){ editing = ''; reads = null; failed = ''; render(); }
  function saveDetail(formEl){
    if (busy) return;
    var err = formEl.querySelector('.ev-error'), bad = function(t){ err.textContent = t; err.hidden = !t; }, got = reads(), label = editing;
    if (got.error) { bad(got.error); return; }
    var was = X.whole ? X.whole(x) : side(x), after = Object.assign({}, was, got);
    if (X.settle) after = X.settle(after);
    else { var c = BoldCollections.check(def, after); if (c.error) { bad(c.error); return; } after = c.value; was = (BoldCollections.check(def, was) || {}).value; }
    if (JSON.stringify(after) === JSON.stringify(was)) { closeDetail(); return; }
    var effects = X.saveEffects ? X.saveEffects(x, after) : [];
    (effects.length ? BOLD.confirmAlways({ title: 'Save it?', go: 'Save', effects: effects }) : Promise.resolve(true)).then(function(ok){
      if (!ok) return;
      busy = true; bad(''); Array.prototype.forEach.call(formEl.querySelectorAll('button'), function(b){ b.disabled = true; });
      return commit('item', after, '').then(function(){ busy = false; x = Object.assign({}, x, after); closeDetail(); });
    }).catch(function(e){
      busy = false; Array.prototype.forEach.call(formEl.querySelectorAll('button'), function(b){ b.disabled = false; });
      console.error('[BOLD List] saving ' + label + ' failed', e); bad(L.whyNot(e, 'Couldn’t save it. Try again.'));
    });
  }
  function aboutHtml(v){ return v[TEXT] ? '<div class="' + (o.header ? 'hero-note' : 'li-about') + (def.text.type === 'markdown' ? ' md-desc' : '') + '">' + valueHtml(def.text, v[TEXT]) + '</div>' : ''; }
  function render(){
    if (!loaded) return;
    if (o.onItem && o.onItem(x) === false) return;
    // The open proposed changes, and the draft you're on.
    waiting = known.filter(function(q){ return q.status === 'open' || q.id === BOLD.branchId(); });
    var why = off(), d = shown();
    if (!isNew && o.comments !== false) L.comments(store, id, form ? null : x);
    if (isNew) {
      document.title = 'New ' + def.one + ' | BOLD Lab';
      put(top, hero('New ' + esc(def.one), why ? '<p class="hero-note">' + esc(why) + '</p>' : REVIEW ? '<p class="hero-note">Someone else BOLD-internal accepts it' + (def.reviews ? '; Claude reviews it meanwhile' : '') + '.</p>' : ''));
      put(mid, why ? '' : L.objectionHtml(was) + formHtml(was ? was.data : start()));
      names(); whens(); extra();
      return;
    }
    if (!d) {
      document.title = One + ' | BOLD Lab';
      put(top, hero('Not found', '<p class="hero-note">' + esc(BOLD.can(def.area, 'view') || o.public ? 'It may have been removed' + (def.release ? ', or not be released yet.' : '.') : BOLD.cannotReason(def.area, 'view')) + '</p>')); put(mid, '');
      if (o.side) { o.side.hidden = true; o.side.boldDrawn = ''; }
      sections([]); history();
      return;
    }
    var v = def.flat(d), name = v[TITLE] || id;
    part = (X.part && X.part(Object.assign({ id: id }, d))) || '';
    if (!part) document.title = name + ' | BOLD Lab';
    if (!x && !mine()) why = why || 'It’s proposed: see it on its page, where it’s accepted or declined';
    var dis = why ? ' disabled title="' + esc(why) + '"' : '', now = atOnce() || ['owner', 'review'].indexOf(def.changes) < 0;
    // What its buttons call it, where it isn't alone on the page; and why it can't be removed, if it can't.
    var noun = X.noun ? X.noun(d) : '', fixed = (X.fixed && X.fixed(d)) || '';
    var row = { id: id, store: store, title: name, data: d }, item = Object.assign({ id: id }, d);
    var secs = (X.sections || []).filter(function(s){ return !s.show || s.show(item); }), tabbed = secs.filter(function(s){ return s.tab; });
    if (location.hash === '#edit' && !o.side && !form && !why) { form = 'edit'; setHash(''); }
    tab = (tabbed.filter(function(s){ return '#' + s.id === location.hash; })[0] || { id: '' }).id;
    var set = def.fields.filter(function(f){ return f.shown !== false && !(f.when && !v[f.when]); });
    var facts = set.filter(function(f){ return ['markdown', 'lines', 'file'].indexOf(f.type) < 0; }).map(function(f){ var h = valueHtml(f, v[f.key]); return h ? '<dt>' + esc(f.label) + '</dt><dd>' + h + '</dd>' : ''; }).join('');
    // Hidden until it's released (`release`): its own page says so, and has the button.
    var hid = def.release && x && x.hidden ? '<p class="event-hidden-note">Hidden: only ' + (X.whose ? X.whose + ', ' : atOnce() ? 'you, ' : 'whoever added it, ') + 'PIs and admins can see it until ' + (atOnce() ? 'you release it' : 'it’s released') + '.</p>' : '';
    var buttons = (def.release ? '<button type="button" class="btn-text li-release"' + dis + '>' + (d.hidden ? 'Release' : 'Hide') + noun + '</button>' : '') +
        (X.controls ? X.controls(item, dis) : '') +
        '<button type="button" class="btn-text danger li-remove"' + (fixed && !why ? ' disabled title="' + esc(fixed) + '"' : dis) + '>' + (now ? 'Remove' + noun : 'Propose removing it') + '</button>';
    // Its details in the side column, each with its pencil, and what can be done with it; otherwise one form (Edit).
    var detailed = !!o.side, rest = X.after ? X.after(item) : '';
    var about = detailed ? (editing === TEXT ? editorHtml(TEXT) : form ? '' : X.noAbout && X.noAbout(item) ? (why || !L.mail() ? '' : '<p class="detail-muted li-about-row">Described as its series is. ' + pencil({ key: TEXT, say: 'its own description' }, why, 'about-edit') + '</p>') : '<div class="li-about-row">' + (aboutHtml(v) || (L.mail() && !why ? '<p class="hero-note detail-muted">No description yet.</p>' : '')) + pencil({ key: TEXT, say: 'the description' }, why, 'about-edit') + '</div>')
      : o.header && !form && !(X.noAbout && X.noAbout(item)) ? aboutHtml(v) : '';
    put(top, hero(esc(name) + (detailed ? pencil({ key: TITLE, say: 'the title' }, why, 'title-edit') : '') + (x ? [] : ['Proposed']).concat(X.badges ? X.badges(row) : []).map(function(b){ return ' <span class="badge">' + esc(b) + '</span>'; }).join(''),
      (notice ? '<p class="event-form-hint">' + esc(notice) + '</p>' : '') + (X.lines ? X.lines(item) : '') + (x ? L.probationHtml(store, id, x) : '') + hid + waitingHtml() + about +
      (form ? '' : (detailed ? '' : '<div class="event-controls"><button type="button" class="btn-text li-edit"' + dis + '>' + (now ? 'Edit' + noun : 'Suggest a change') + '</button>' + buttons + '</div>') + rest), X.over ? X.over(item) : ''));
    if (detailed) {
      o.side.hidden = false;
      var sh = sideHtml(X.rows(d).map(function(w){ return typeof w === 'string' ? fieldRow(w, v) : w; }), why, buttons);
      if (o.side.boldDrawn !== sh) { o.side.boldDrawn = sh; o.side.innerHTML = sh; }
    }
    put(mid, form === 'edit' ? formHtml(d) : (form === 'remove' ? '<div class="event-form li-form" data-draft-scope="' + esc(store + ':remove:' + id) + '">' + noteHtml(atOnce() ? 'Why (optional)' : 'Why remove it') + endHtml(atOnce() ? 'Remove it for good' : 'Propose removing it') : '') +
      tabsHtml(tabbed) + (tab ? '' :
        FILES.map(function(f){ return fileHtml(f, d[f.key]); }).join('') +
        (facts || def.ids ? '<dl class="li-fields">' + (def.ids ? '<dt>' + esc(def.ids.label) + '</dt><dd><code>' + esc(id) + '</code></dd>' : '') + facts + '</dl>' : '') +
        (o.header ? '' : aboutHtml(v)) +
        set.filter(function(f){ return (f.type === 'markdown' || f.type === 'lines') && v[f.key]; }).map(function(f){ return '<div class="proj-group"><h3>' + esc(f.label) + '</h3>' + valueHtml(f, v[f.key]) + '</div>'; }).join('')));
    names(); whens(); if (form === 'edit') extra();
    sections(form ? [] : secs.filter(function(s){ return tab ? s.id === tab : !s.tab; }), item);
    history();
  }
  // Its versions; restoring one is a change as any other.
  var panel = null;
  function history(){
    var wrap = document.getElementById(o.history || 'listItemHistory');
    if (!wrap) return;
    // One that was hidden has things in it others never saw: for whoever changes it.
    wrap.hidden = !x || !!form || !!tab || (!!def.release && !atOnce());
    if (wrap.hidden) return;
    if (panel) { panel.refresh && panel.refresh(); return; }
    if (!x) return;
    var fields = {};
    def.asked.forEach(function(f){ fields[f.key] = f.label; });
    Object.assign(fields, X.labels);
    panel = BoldHistory.mount(wrap.querySelector('div'), { ref: ref, fields: fields, canRestore: function(){ return !off(); },
      restore: function(v){ return commit('item', X.whole ? X.whole(v.data) : side(v.data), 'Restore the version of ' + BoldHistory.when(v.at), { restore: true }).catch(function(err){ if (!(err && err.cancelled)) throw err; }); } });
  }
  function commit(kind, after, note, o){
    if (atOnce()) return L.call({ action: kind === 'delete' ? 'remove' : 'save', store: store, id: id, after: after, note: note });
    return BOLD.commit({ collection: store, slug: id }, { kind: kind, before: side(shown()), after: after, note: note }, o);
  }

  // A new one's fields to start with: what they start as, and what the address says (?new&cluster=flair).
  function start(){ var o = {}; def.asked.forEach(function(f){ if (f.initial !== undefined) o[f.key] = f.initial; if (params.get(f.key)) o[f.key] = params.get(f.key); }); return o; }
  function fail(text){ var e = body.querySelector('.ev-error'); if (e) { e.textContent = text; e.hidden = false; } }
  function save(draft){
    if (busy) return;
    var el = body.querySelector('.li-form'), note = el.querySelector('.li-note'), job, after = null, files = filesOf(el);
    if (files.error) { fail(files.error); return; }
    if (form !== 'remove') {
      var r = BoldCollections.check(def, read());
      if (r.error) { fail(r.error); return; }
      after = r.value;
      var bad = X.check && X.check(r.value);
      if (bad) { fail(bad); return; }
    }
    if (note && !note.value.trim() && !atOnce()) { fail(isNew ? 'Say what it’s for, for whoever reviews it.' : form === 'remove' ? 'Say why, for whoever reviews it.' : 'Say what you changed and why, for whoever reviews it.'); return; }
    var same = form === 'edit' && JSON.stringify(after) === JSON.stringify((BoldCollections.check(def, side(shown())) || {}).value);
    if (same && !files.any) { fail('Nothing has changed.'); return; }
    var slug = ((el.querySelector('.li-id') || {}).value || '').trim();
    if (isNew && def.ids && (slug || def.ids.required) && def.ids.pattern && !def.ids.pattern.test(slug)) { fail(def.ids.say); return; }
    if (isNew && REVIEW) {
      job = db.collection(store).doc(slug).get().then(function(s){
        if (s.exists) throw { code: 'functions/already-exists', message: 'There’s already ' + BoldCollections.an(def.one) + ' called ' + slug + ': propose a change to it instead.' };
        return BOLD.commit({ collection: store, slug: slug }, { kind: 'new', before: null, after: after, note: note.value.trim() }, { draft: draft });
      }).then(function(b){ return { href: def.stores[0].open + encodeURIComponent(slug) }; });
    } else if (isNew) {
      if (!BoldCollections.slugify(after[TITLE])) { fail('Give it a ' + def.titled.label.toLowerCase() + ' with letters or numbers in it.'); return; }
      job = L.add({ store: store, id: slug || undefined, after: after, one: def.one, form: el });
    } else {
      // What else it sets off (Google Calendar's emails), asked first.
      var effects = !atOnce() ? [] : form === 'remove' ? (X.removeEffects ? X.removeEffects(x) : []) : X.saveEffects && !same ? X.saveEffects(x, after) : [], kind = form === 'remove' ? 'delete' : 'item';
      var go = function(){ return same ? {} : commit(kind, after, note.value.trim(), { draft: draft }); };
      job = !effects.length ? Promise.resolve(go()) : BOLD.confirmAlways({ title: (form === 'remove' ? 'Remove' : 'Save') + ' “' + x[TITLE] + '”?', go: form === 'remove' ? 'Remove it' : 'Save it', effects: effects })
        .then(function(ok){ if (!ok) throw { cancelled: true }; return go(); });
    }
    if (files.any) job = job.then(function(b){ return files.go(isNew ? b.id : id).then(function(){ return b; }); });
    var now = atOnce(), removing = form === 'remove';
    busy = true; el.querySelector('.ev-save').disabled = true;
    job.then(function(b){
      busy = false;
      if (isNew) { location.replace(b.href); return; }
      if (now) { if (removing) { location.href = def.page; return; } form = ''; notice = 'Saved.'; render(); return; }
      if (b.opened && !draft) { location.href = BOLD.branchPage(b.id); return; }
      form = ''; notice = draft ? 'Saved as a draft. You’re on it now: mark it ready for review on its page.' : 'Added to the proposed change you’re on.'; render();
    }, function(err){
      busy = false; var s = body.querySelector('.ev-save'); if (s) s.disabled = false;
      if (err && err.cancelled) return;
      console.error('[BOLD List] saving failed', err); fail(L.whyNot(err, 'Couldn’t save it. Try again.'));
    });
  }
  if (o.side) [body, o.side].forEach(function(el){
    el.addEventListener('submit', function(e){ if (e.target.classList.contains('li-detail')) { e.preventDefault(); saveDetail(e.target); } });
    el.addEventListener('keydown', function(e){ if (e.key === 'Escape' && editing && !busy && e.target.closest('.li-detail')) closeDetail(); });
  });
  function onClick(e){
    var t = e.target.closest('button');
    if (t && !t.disabled && t.hasAttribute('data-detail')) { openDetail(t.getAttribute('data-detail')); return; }
    if (t && t.classList.contains('li-detail-off')) { closeDetail(); return; }
    if (!t || t.disabled || t.closest('.li-probation, .li-section')) return;   // Keep it, Object: lists.js; a section's own
    if (t.classList.contains('li-get')) { get(t); return; }
    // Its own form's alone: a section's, or a collection's own form's, are theirs.
    if (/(^| )ev-(save|cancel)( |$)/.test(t.className) && !t.closest('.li-form')) return;
    if (t.classList.contains('ev-save')) save(t.classList.contains('li-draft'));
    else if (t.classList.contains('ev-cancel')) { if (isNew) { location.href = def.page; return; } form = ''; render(); }
    else if (t.classList.contains('li-release')) {
      var hide = !x.hidden;
      // It reaches everyone it's for: asked every time, even with "Don't ask me again".
      BOLD.confirmAction({ title: (hide ? 'Hide' : 'Release') + ' “' + x[TITLE] + '”?', go: hide ? 'Hide it' : 'Release it', always: true, effects: X.releaseEffects ? X.releaseEffects(x, hide) : [hide ? 'Hide it from everyone but you, PIs and admins' : 'Show it to everyone who sees the page'] }).then(function(ok){
        if (ok) return L.call({ action: 'act', act: hide ? 'hide' : 'release', store: store, id: id });
      }).catch(function(err){ console.error('[BOLD List] changing who sees it failed', err); notice = L.whyNot(err, 'Couldn’t change that. Try again.'); render(); });
    }
    else if (t.classList.contains('li-tab')) { setHash(t.getAttribute('data-tab')); render(); }
    else if (t.classList.contains('li-edit') || t.classList.contains('li-remove')) {
      form = t.classList.contains('li-edit') ? 'edit' : 'remove'; notice = ''; render();
      var f = body.querySelector('.li-form input'); if (f) f.focus();
    }
  }
  body.addEventListener('click', onClick);
  if (o.side) o.side.addEventListener('click', onClick);

  // Its file: a link that works for a few minutes.
  function get(t){
    var err = t.parentNode.querySelector('.ev-error'); err.hidden = true; t.disabled = true; t.textContent = 'Getting it…';
    L.call({ action: 'link', store: store, id: id, field: t.getAttribute('data-field') }).then(function(r){ location.href = r.url; }, function(e){
      console.error('[BOLD List] getting the file failed', e); err.textContent = L.whyNot(e, 'Couldn’t download it. Try again.'); err.hidden = false;
    }).then(function(){ t.disabled = false; t.textContent = 'Download'; });
  }
  function setHash(h){ window.history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : '')); }
  var stops = [];
  // Not over a form being filled in.
  function redraw(){ if (!editing && !body.querySelector('.li-form')) render(); }
  BOLD.onAccess(function(){ if (!isNew) redraw(); else if (!loaded) L.removed(db).then(function(r){ was = r; loaded = true; redraw(); }); });
  BOLD.onUser(function(user){
    stops.forEach(function(f){ f(); }); stops = []; x = null; waiting = known = [];
    if ((!user && !o.public) || isNew) { if (!user && o.onItem) o.onItem(null); return; }
    if (!ref) { loaded = true; render(); return; }
    var fail = function(err){ if (!BOLD.getAuth().currentUser && !o.public) return; if (BOLD.can(def.area, 'view')) console.error('[BOLD List] loading it failed', err); loaded = true; redraw(); };
    stops.push(ref.onSnapshot(function(s){ loaded = true; x = s.exists ? s.data() : null; redraw(); }, fail));
    if (user && ['owner', 'review'].indexOf(def.changes) >= 0) stops.push(ref.collection('proposals').where('status', 'in', ['open', 'draft']).onSnapshot(function(s){
      known = s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      redraw();
    }, fail));
  });
  return { redraw: redraw, item: function(){ return x; } };
} };
