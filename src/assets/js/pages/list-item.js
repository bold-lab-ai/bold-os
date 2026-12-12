// One item of a list without pages of its own (pages/collection-items.njk; functions/collections.js `fields`):
// <page>?id=<id> shows it, with its history and, while it's on probation, Keep it and Object (lists.js); ?new is the form to
// add another. Whoever added it, PIs and admins change and remove it at once; anyone else proposes to
// (functions/branches.js), and on the branch that changes it, it's shown as it would be.
(function(){
  var body = document.getElementById('listItem');
  if (!body || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, L = window.BoldLists, def = BoldCollections.get(body.getAttribute('data-list')), X = L.extra(def.key), store = def.stores[0].store, db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var params = new URLSearchParams(location.search), isNew = params.has('new'), id = params.get('id') || '';
  var ref = !isNew && /^[a-z0-9_-]{1,64}$/.test(id) ? db.collection(store).doc(id) : null;
  var x = null, was = null, loaded = false, waiting = [], form = isNew ? 'new' : '', busy = false, notice = '';
  var One = def.one.charAt(0).toUpperCase() + def.one.slice(1);
  var BACK = '<a class="back-link" href="' + def.page + '">&larr; All ' + esc(def.plural) + '</a>';
  var KEYS = ['title', 'description'].concat(def.fields.map(function(f){ return f.key; }));

  function side(d){ var o = {}; KEYS.forEach(function(k){ if (d && d[k] !== undefined) o[k] = d[k]; }); return o; }
  function mine(){ return waiting.filter(function(q){ return q.id === BOLD.branchId(); })[0] || null; }
  // The item as shown: as the branch you're on makes it.
  function shown(){ var q = mine(); return q && q.after && q.kind !== 'delete' ? Object.assign({}, x, q.after) : x; }
  // Changed at once, rather than proposed: by whoever added it, a PI or an admin, and not while on a branch.
  function atOnce(){ var u = BOLD.getAuth().currentUser; return !!x && !BOLD.branch() && !!u && (BOLD.isFullWrite() || String(x.createdBy || '').toLowerCase() === String(u.email || '').toLowerCase()); }
  function off(){ return BOLD.can(def.area, 'edit') ? '' : BOLD.cannotReason(def.area, 'edit'); }

  function optionOf(o){ return Array.isArray(o) ? o : [o, o]; }
  function valueHtml(f, v){
    if (f.type === 'check') return v ? 'Yes' : 'No';
    if (v === undefined || v === null || v === '') return '';
    if (f.type === 'url') return '<a href="' + esc(v) + '" target="_blank" rel="noopener noreferrer">' + esc(String(v).replace(/^https?:\/\//, '').replace(/\/$/, '')) + '</a>';
    if (f.type === 'markdown') return '<div class="md-desc">' + BoldMarkdown.render(v) + '</div>';
    if (f.type === 'date') return esc(new Date(v + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));
    // A person's or a project's name comes after (names).
    if (f.type === 'person' || f.type === 'project') return '<span class="li-named" data-type="' + f.type + '" data-id="' + esc(v) + '">…</span>';
    if (f.type === 'select') return esc((def.fields.length && f.options.map(optionOf).filter(function(o){ return o[0] === v; })[0] || [v, v])[1]);
    return esc(v);
  }
  function inputHtml(f, v){
    var a = ' data-key="' + esc(f.key) + '"', max = f.max ? ' maxlength="' + f.max + '"' : '';
    v = v === undefined || v === null ? '' : v;
    var hint = f.hint ? '<span class="event-form-hint">' + esc(f.hint) + '</span>' : '';
    if (f.type === 'check') return '<label class="jn-check"><input type="checkbox"' + a + (v ? ' checked' : '') + '> ' + esc(f.label) + '</label>';
    var name = esc(f.label) + (f.required ? '' : ' (optional)') + hint;
    if (f.type === 'markdown') return '<label>' + name + '<textarea class="md-field" rows="5"' + a + max + ' data-preview-class="md-desc">' + esc(v) + '</textarea></label>';
    if (f.type === 'person' || f.type === 'project') return '<label>' + name + '<select' + a + ' data-choices="' + f.type + '"><option value="' + esc(v) + '">' + (v ? '…' : '') + '</option></select></label>';
    if (f.type === 'select') return '<label>' + name + '<select' + a + '>' + (f.required && v ? '' : '<option value="">' + (f.required ? 'Choose…' : '') + '</option>') + f.options.map(optionOf).map(function(o){
      return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
    return '<label>' + name + '<input type="' + (f.type === 'url' ? 'url" spellcheck="false' : f.type === 'number' ? 'number" step="any' : f.type) + '"' + a + max + ' value="' + esc(v) + '"></label>';
  }
  function formHtml(d){
    return '<div class="event-form li-form" data-draft-scope="' + esc(store + ':' + (id || 'new')) + '">' +
      inputHtml({ key: 'title', label: 'Title', type: 'text', required: true, max: 120 }, d.title) +
      inputHtml({ key: 'description', label: 'Description', type: 'markdown' }, d.description) +
      def.fields.map(function(f){ return inputHtml(f, d[f.key]); }).join('') +
      (isNew ? L.whyHtml() : noteHtml(atOnce() ? 'What you changed (optional)' : 'What you changed, and why')) + endHtml(isNew ? 'Add the ' + def.one : atOnce() ? 'Save' : 'Propose the change');
  }
  function noteHtml(label){ return '<label>' + label + '<input type="text" class="li-note" maxlength="300"></label>'; }
  function endHtml(go){
    return '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save">' + esc(go) + '</button><button type="button" class="ev-cancel">Cancel</button></div></div>';
  }
  function read(){
    var out = {};
    Array.prototype.forEach.call(body.querySelectorAll('.li-form [data-key]'), function(i){ out[i.getAttribute('data-key')] = i.type === 'checkbox' ? i.checked : i.value; });
    return out;
  }

  // The people and projects named on the page, and those to choose from in its form, once they're loaded.
  function names(){
    Array.prototype.forEach.call(body.querySelectorAll('.li-named'), function(s){
      var type = s.getAttribute('data-type'), v = s.getAttribute('data-id');
      L.choices(type).then(function(l){
        var o = l.filter(function(c){ return c[0] === v; })[0];
        s.innerHTML = o ? '<a href="' + esc(L.choiceHref(type, o)) + '">' + esc(o[1]) + '</a>' : 'Someone or something that’s gone';
      }, function(){ s.textContent = 'Couldn’t load the name'; });
    });
    Array.prototype.forEach.call(body.querySelectorAll('select[data-choices]'), function(s){
      var now = s.value, type = s.getAttribute('data-choices');
      L.choices(type).then(function(l){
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
        return '<p class="event-form-hint">' + esc((q.by && q.by.name) || 'Someone') + ' proposed ' + (q.kind === 'delete' ? 'removing' : 'changing') + ' it: <a href="' + esc(BOLD.branchPage(q.id)) + '">' + esc(q.note || 'see it') + '</a>.</p>';
      }).join('');
  }
  function render(){
    if (!loaded) return;
    var why = off(), d = shown();
    if (!isNew) L.comments(store, id, form ? null : x);
    if (isNew) {
      document.title = 'New ' + def.one + ' | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + '<h1>New ' + esc(def.one) + '</h1>' + (why ? '<p class="hero-note">' + esc(why) + '</p>' : '') + '</div>' + (why ? '' : '<main>' + L.objectionHtml(was) + formHtml(was ? was.data : {}) + '</main>');
      names();
      return;
    }
    if (!d) {
      document.title = One + ' | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + '<h1>' + 'Not found</h1><p class="hero-note">' + esc(BOLD.can(def.area, 'view') ? 'It may have been removed.' : BOLD.cannotReason(def.area, 'view')) + '</p>' + '</div>';
      history();
      return;
    }
    document.title = d.title + ' | BOLD Lab';
    var dis = why ? ' disabled title="' + esc(why) + '"' : '';
    var facts = def.fields.filter(function(f){ return f.type !== 'markdown'; }).map(function(f){ var v = valueHtml(f, d[f.key]); return v ? '<dt>' + esc(f.label) + '</dt><dd>' + v + '</dd>' : ''; }).join('');
    var item = Object.assign({ id: id }, d), secs = (X.sections || []).filter(function(s){ return !s.show || s.show(item); }), tabbed = secs.filter(function(s){ return s.tab; });
    tab = (tabbed.filter(function(s){ return '#' + s.id === location.hash; })[0] || { id: '' }).id;
    body.innerHTML = '<div class="hero">' + BACK + '<h1>' + esc(d.title) + '</h1>' + (notice ? '<p class="event-form-hint">' + esc(notice) + '</p>' : '') + (x ? L.probationHtml(store, id, x) : '') + waitingHtml() +
      (form ? '' : '<div class="event-controls"><button type="button" class="btn-text li-edit"' + dis + '>' + (atOnce() ? 'Edit' : 'Suggest a change') + '</button>' +
        '<button type="button" class="btn-text danger li-remove"' + dis + '>' + (atOnce() ? 'Remove' : 'Propose removing it') + '</button>' + '</div>') + '</div><main>' +
      (form ? '' : tabsHtml(tabbed)) + (tab && !form ? '<div id="liMore"></div>' : form === 'edit' ? formHtml(d) : (form === 'remove' ? '<div class="event-form li-form" data-draft-scope="' + esc(store + ':remove:' + id) + '">' + noteHtml(atOnce() ? 'Why (optional)' : 'Why remove it') + endHtml(atOnce() ? 'Remove it for good' : 'Propose removing it') : '') +
        (facts ? '<dl class="li-fields">' + facts + '</dl>' : '') +
        (d.description ? '<div class="li-about md-desc">' + BoldMarkdown.render(d.description) + '</div>' : '') +
        def.fields.filter(function(f){ return f.type === 'markdown' && d[f.key]; }).map(function(f){ return '<div class="proj-group"><h3>' + esc(f.label) + '</h3>' + valueHtml(f, d[f.key]) + '</div>'; }).join('') + '<div id="liMore"></div>') + '</main>';
    names();
    var more = document.getElementById('liMore');
    if (more) secs.filter(function(s){ return tab ? s.id === tab : !s.tab; }).forEach(function(s){ s.draw(more.appendChild(document.createElement('div')), item, db); });
    history();
  }
  // Its versions; restoring one is a change as any other.
  var panel = null;
  function history(){
    var wrap = document.getElementById('listItemHistory');
    wrap.hidden = !x || !!form || !!tab;
    if (panel) { panel.refresh && panel.refresh(); return; }
    if (!x) return;
    var fields = { title: 'Title', description: 'Description' };
    def.fields.forEach(function(f){ fields[f.key] = f.label; });
    panel = BoldHistory.mount(wrap.querySelector('div'), { ref: ref, fields: fields, canRestore: function(){ return !off(); },
      restore: function(v){ return commit('item', side(v.data), 'Restore the version of ' + BoldHistory.when(v.at), { restore: true }).catch(function(err){ if (!(err && err.cancelled)) throw err; }); } });
  }
  function commit(kind, after, note, o){
    if (atOnce()) return L.call({ action: kind === 'delete' ? 'remove' : 'save', store: store, id: id, after: after, note: note });
    return BOLD.commit({ collection: store, slug: id }, { kind: kind, before: side(shown()), after: after, note: note }, o);
  }

  function fail(text){ var e = body.querySelector('.ev-error'); if (e) { e.textContent = text; e.hidden = false; } }
  function save(){
    if (busy) return;
    var el = body.querySelector('.li-form'), note = el.querySelector('.li-note'), job, after = null;
    if (form !== 'remove') {
      var r = BoldCollections.check(def, read());
      if (r.error) { fail(r.error); return; }
      after = r.value;
    }
    if (note && !note.value.trim() && !atOnce()) { fail(form === 'remove' ? 'Say why, for whoever reviews it.' : 'Say what you changed and why, for whoever reviews it.'); return; }
    if (form === 'edit' && JSON.stringify(after) === JSON.stringify((BoldCollections.check(def, side(shown())) || {}).value)) { fail('Nothing has changed.'); return; }
    if (isNew) {
      var slug = BoldCollections.slugify(after.title);
      if (!slug) { fail('Give it a title with letters or numbers in it.'); return; }
      job = L.add({ store: store, after: after, one: def.one, form: el });
    } else job = commit(form === 'remove' ? 'delete' : 'item', after, note.value.trim());
    var now = atOnce(), removing = form === 'remove';
    busy = true; el.querySelector('.ev-save').disabled = true;
    job.then(function(b){
      busy = false;
      if (isNew) { location.replace(b.href); return; }
      if (now) { if (removing) { location.href = def.page; return; } form = ''; notice = 'Saved.'; render(); return; }
      if (b.opened) { location.href = BOLD.branchPage(b.id); return; }
      form = ''; notice = 'Added to the proposed change you’re on.'; render();
    }, function(err){
      busy = false; var s = body.querySelector('.ev-save'); if (s) s.disabled = false;
      if (err && err.cancelled) return;
      console.error('[BOLD List] saving failed', err); fail(L.whyNot(err, 'Couldn’t save it. Try again.'));
    });
  }
  body.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled || t.closest('.li-probation')) return;   // Keep it, Object: lists.js
    if (t.classList.contains('ev-save')) save();
    else if (t.classList.contains('ev-cancel')) { if (isNew) { location.href = def.page; return; } form = ''; render(); }
    else if (t.classList.contains('li-tab')) { setHash(t.getAttribute('data-tab')); render(); }
    else if (t.classList.contains('li-edit') || t.classList.contains('li-remove')) {
      form = t.classList.contains('li-edit') ? 'edit' : 'remove'; notice = ''; render();
      var f = body.querySelector('.li-form input'); if (f) f.focus();
    }
  });

  function setHash(h){ window.history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : '')); }
  var stops = [];
  // Not over a form being filled in.
  function redraw(){ if (!body.querySelector('.li-form')) render(); }
  BOLD.onAccess(function(){ if (!isNew) redraw(); else if (!loaded) L.removed(db).then(function(r){ was = r; loaded = true; redraw(); }); });
  BOLD.onUser(function(user){
    stops.forEach(function(f){ f(); }); stops = []; x = null; waiting = [];
    if (!user || isNew) return;
    if (!ref) { loaded = true; render(); return; }
    var fail = function(err){ if (!BOLD.getAuth().currentUser) return; if (BOLD.can(def.area, 'view')) console.error('[BOLD List] loading it failed', err); loaded = true; redraw(); };
    stops.push(ref.onSnapshot(function(s){ loaded = true; x = s.exists ? s.data() : null; redraw(); }, fail));
    stops.push(ref.collection('proposals').where('status', 'in', ['open', 'draft']).onSnapshot(function(s){
      waiting = s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).filter(function(q){ return q.status === 'open' || q.id === BOLD.branchId(); });
      redraw();
    }, fail));
  });
})();
