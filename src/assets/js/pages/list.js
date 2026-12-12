// A list's page (pages/collections.njk), the same for every list of BOLD.OS (functions/collections.js): its search and
// filters, its rows as a list or a grid (kept in this browser), what's on probation (and what was taken off, to whoever
// added it), and "+ Add", greyed out with the reason for whoever can't. A list can have a tab for each option of one of its
// fields, and an order set by hand (Reorder). #probation opens that tab, #<option> its own; #mine shows yours, where the list has it;
// #new opens the form to add one, #<an item's id> that item's page (links from before it had one). What's a list's own
// about its rows is in assets/js/lists/<key>.js.
(function(){
  var main = document.getElementById('list');
  if (!main || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, def = BoldCollections.get(main.getAttribute('data-list')), X = BoldLists.extra(def.key), db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var el = function(id){ return document.getElementById(id); };
  var all = el('listAll'), prop = el('listProbation'), msg = el('listMsg'), add = el('listAdd'), search = el('listSearch');
  var mineSel = main.querySelector('.list-mine'), filters = Array.prototype.slice.call(main.querySelectorAll('.list-filter'));
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));
  var rows = null, also = [], docs = {}, removed = [], failed = '', me = '', tab = 'all', ordering = false, asked = [];
  // The last tab: what's on probation, or, on a list that's all proposals, the new ones proposed.
  var REVIEW = def.changes === 'review', LAST = REVIEW ? 'proposed' : 'probation';
  var clear = el('listClear'), order = el('listOrder');

  function badge(t){ return '<span class="badge">' + esc(t) + '</span>'; }
  function day(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function liHtml(x){
    var out = /^https?:/.test(x.href);
    return '<li' + (x.id ? ' id="' + esc(x.id) + '"' : '') + '><div class="proj-main"><a class="proj-title" href="' + esc(x.href) + '"' + (out ? ' target="_blank" rel="noopener"' : '') + '>' + esc(x.title) + '</a>' + x.badges.map(badge).join('') +
      (x.meta || x.dot ? '<span class="proj-meta">' + (x.dot || '') + esc(x.meta) + '</span>' : '') +
      (x.text ? '<p class="proj-abstract">' + esc(x.text) + '</p>' : '') + (x.more || '') + '</div>' + (x.aside || '') + '</li>';
  }
  // A description is Markdown: its words, for a row's two lines.
  function plain(t){ return String(t || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_>#]+/g, '').replace(/\s+/g, ' ').trim(); }
  // The grey line of a list that doesn't say its own: its short fields.
  function fieldsMeta(row){
    var d = def.flat(row.data);
    return (def.fields || []).filter(function(f){ return ['markdown', 'lines', 'file', 'url', 'person', 'project'].indexOf(f.type) < 0 && d[f.key] !== '' && d[f.key] != null && d[f.key] !== false; }).map(function(f){
      var v = d[f.key];
      if (f.type === 'check') return f.label;
      if (f.type === 'select') (f.options || []).forEach(function(o){ if (Array.isArray(o) && o[0] === v) v = o[1]; });
      return f.type === 'number' ? f.label + ': ' + v : f.type === 'date' ? f.label + ': ' + day(Date.parse(v)) : v;
    }).join(' · ');
  }
  var view = function(){ return el('listViews').getAttribute('data-view') || 'list'; };
  function inTab(r){ return tab === 'all' || (X.inTab ? X.inTab(r, tab) : r.data[def.tabs] === tab); }
  function rowHtml(row){
    if (X.row && !row.also) return X.row(row, view());
    var t = typeof def.tabs === 'string' && BoldLists.optionsOf(def, def.tabs).filter(function(o){ return o[0] === row.data[def.tabs]; })[0];
    return liHtml({ id: row.id, dot: t ? BoldLists.dot(t) : '', aside: X.aside ? X.aside(row) : '',
      // Its own page, when its title opens something else; its place, while they're being put in order.
      more: (X.line ? X.line(row) : '') + (row.href !== row.page && !row.also ? '<a class="li-page" href="' + esc(row.page) + '">Details and comments</a>' : '') + (ordering && !row.also ? movesHtml(row) : ''),
      href: row.href, title: row.title, text: plain(row.text), meta: X.meta ? X.meta(row, { all: docs }) : fieldsMeta(row),
      badges: (row.hidden ? ['Hidden'] : BoldCollections.onProbation(row.data, Date.now()) ? ['On probation'] : []).concat(X.badges ? X.badges(row) : []) });
  }
  function movesHtml(row){
    var i = rows.indexOf(row);
    return '<div class="li-moves"><button type="button" class="btn-text" data-move="up" data-id="' + esc(row.id) + '"' + (i === 0 ? ' disabled' : '') + '>Move up</button>' +
      '<button type="button" class="btn-text" data-move="down" data-id="' + esc(row.id) + '"' + (i === rows.length - 1 ? ' disabled' : '') + '>Move down</button></div>';
  }
  function listHtml(items, own){ return '<ul class="proj-list' + (own && X.listClass ? ' ' + X.listClass : '') + '">' + (own && X.head ? X.head(view()) : '') + items.join('') + '</ul>'; }
  // A text field's filter: what its items have.
  function choices(){
    filters.forEach(function(f){
      var k = f.getAttribute('data-field'), seen = {};
      if (!f.hasAttribute('data-values')) return;
      rows.forEach(function(r){ if (r.data[k]) seen[r.data[k]] = true; });
      var now = f.value, html = f.options[0].outerHTML + Object.keys(seen).sort().map(function(v){ return '<option value="' + esc(v) + '"' + (v === now ? ' selected' : '') + '>' + esc(X.choice ? X.choice(k, v, rows) : v) + '</option>'; }).join('');
      if (f.getAttribute('data-drawn') !== html) { f.setAttribute('data-drawn', html); f.innerHTML = html; }
    });
  }
  function none(t){ return listHtml(['<li class="proj-none"><p class="proj-empty">' + esc(t) + '</p></li>']); }

  function render(){
    var why = BoldLists.cannotAdd(def), can = !why;
    add.classList.toggle('is-off', !can);
    add.title = why;
    if (order) { order.disabled = !can || !rows; order.title = why; order.textContent = ordering ? 'Done' : 'Reorder'; if (!can) ordering = false; }
    add.setAttribute('aria-disabled', String(!can));
    msg.hidden = !failed && rows !== null; msg.textContent = failed || 'Loading…';
    if (rows === null) { all.innerHTML = prop.innerHTML = ''; return; }
    if (X.above) X.above(el('listAbove'), rows, docs, db);
    choices();
    var q = search.value, yours = mineSel && mineSel.value === 'mine';
    var picked = filters.filter(function(f){ return f.value; });
    var shown = (X.order ? X.order(rows) : rows).concat(also).filter(function(r){
      return BoldLists.matches(def, r, q) && (!yours || BoldLists.isMine(def, r, me)) && picked.every(function(f){ return r.data[f.getAttribute('data-field')] === f.value; });
    });
    var narrowed = !!(q.trim() || yours || picked.length), groups = [], every = shown;
    if (clear) clear.hidden = !narrowed;
    // A tab's own: those of its option.
    if (def.tabs && tab !== 'all' && tab !== LAST) shown = shown.filter(inTab);
    shown.forEach(function(r){ if (groups.indexOf(r.group) < 0) groups.push(r.group); });
    all.innerHTML = !shown.length ? none(narrowed || every.length ? 'Nothing matches.' : 'No ' + def.plural + ' yet.') : groups.map(function(g){
      var items = shown.filter(function(r){ return r.group === g; }).map(rowHtml);
      return g ? '<div class="proj-group"><h3>' + esc(g) + '<span class="proj-count">' + items.length + '</span></h3>' + listHtml(items, true) + '</div>' : listHtml(items, true);
    }).join('');
    // Those on probation, soonest over first; then what was taken off, with why, for whoever added it to add again.
    if (REVIEW) {
      var news = asked.filter(function(r){ return BoldLists.matches(def, r, q); });
      prop.innerHTML = news.length ? listHtml(news.map(function(r){ return liHtml({ href: r.page, title: r.title, text: plain(r.text), badges: [], meta: 'Proposed by ' + r.by + (r.at ? ' · ' + day(r.at) : '') }); })) : none(narrowed ? 'Nothing matches.' : 'Nothing new proposed.');
    }
    var on = REVIEW ? [] : every.filter(function(r){ return BoldCollections.onProbation(r.data, Date.now()); }).sort(function(a, b){ return a.data.probation.until - b.data.probation.until; });
    if (!REVIEW) prop.innerHTML = (on.length ? listHtml(on.map(function(r){
      return liHtml({ href: r.page, title: r.title, text: plain(r.text), badges: [], meta: 'Added by ' + (r.data.probation.by || 'someone') + ' · until ' + day(r.data.probation.until) });
    })) : none(narrowed ? 'Nothing matches.' : 'Nothing on probation.')) + BoldLists.removedHtml(def, removed);
    tabs.forEach(function(b){
      var t = b.getAttribute('data-tab'), c = b.querySelector('.proj-count');
      if (t === 'all') c.textContent = rows.length ? every.length : '';
      else if (t !== LAST) c.textContent = every.filter(function(r){ return X.inTab ? X.inTab(r, t) : r.data[def.tabs] === t; }).length || '';
    });
    el('cntProbation').textContent = (REVIEW ? asked.length : on.length) || '';
  }

  function showTab(t){
    tab = t;
    tabs.forEach(function(b){
      var on = b.getAttribute('data-tab') === t;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    all.hidden = t === LAST; prop.hidden = t !== LAST;
  }
  function setHash(h){ try { history.replaceState(null, '', location.pathname + location.search + h); } catch (e){} }
  function known(h){ return tabs.some(function(b){ return b.getAttribute('data-tab') === h; }); }
  function fromHash(){
    var h = decodeURIComponent(location.hash.slice(1));
    // With what the address says of it (?cluster=flair#new): its form takes it.
    if (h === 'new') { location.replace(def.add + (location.search ? '&' + location.search.slice(1) : '')); return; }
    if (mineSel) mineSel.value = h === 'mine' ? 'mine' : '';
    showTab(known(h) ? h : 'all'); render();
  }
  // A link to an item, from before items had pages (#<id>; ?edit=<id>, its form).
  function toItem(){
    var h = decodeURIComponent(location.hash.slice(1)), e = new URLSearchParams(location.search).get('edit');
    var r = (rows || []).filter(function(x){ return x.id === (e || h); })[0];
    if (r && !e && X.open) { X.open(r.id); setTimeout(function(){ var n = document.getElementById(r.id); if (n) n.scrollIntoView({ block: 'center' }); }, 100); setHash(''); return; }
    if (r && (e || !known(h))) location.replace(r.page + (e ? '#edit' : ''));
  }
  tabs.forEach(function(b, i){
    b.addEventListener('click', function(){ var t = b.getAttribute('data-tab'); setHash(t !== 'all' ? '#' + t : mineSel && mineSel.value ? '#mine' : ''); showTab(t); render(); });
    b.addEventListener('keydown', function(e){
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; n.click(); n.focus();
    });
  });
  window.addEventListener('hashchange', function(){ toItem(); fromHash(); });
  search.addEventListener('input', render);
  filters.forEach(function(f){ f.addEventListener('change', render); });
  if (mineSel) mineSel.addEventListener('change', function(){ setHash(mineSel.value ? '#mine' : ''); showTab('all'); render(); });
  if (clear) clear.addEventListener('click', function(){ search.value = ''; filters.forEach(function(f){ f.value = ''; }); if (mineSel && mineSel.value) { mineSel.value = ''; setHash(''); } render(); });
  add.addEventListener('click', function(e){ if (BoldLists.cannotAdd(def)) e.preventDefault(); });
  if (order) order.addEventListener('click', function(){ ordering = !ordering; render(); });
  main.addEventListener('click', function(e){
    var b = e.target.closest('button'), id = b && !b.disabled && (b.getAttribute('data-id') || (b.closest('li') || {}).id), row = id && rows.filter(function(r){ return r.id === id; })[0];
    if (!row) return;
    if (b.hasAttribute('data-act') && X.act) X.act(b, row, render);
    else if (b.hasAttribute('data-move')) {
      Array.prototype.forEach.call(main.querySelectorAll('[data-move]'), function(m){ m.disabled = true; });
      BoldLists.call({ action: 'move', store: row.store, id: row.id, up: b.getAttribute('data-move') === 'up' }).catch(function(err){
        console.error('[BOLD List] moving it failed', err); failed = BoldLists.whyNot(err, 'Couldn’t move it. Try again.'); render();
      });
    }
  });
  BOLD.mountViewToggle(main.querySelector('.view-toggle'), el('listViews'), 'bold' + def.key.charAt(0).toUpperCase() + def.key.slice(1) + ':view');
  main.querySelector('.view-toggle').addEventListener('click', function(){ if (X.row) render(); });
  if (BOLD.onTimeZone) BOLD.onTimeZone(render);

  // Loaded for what this person may see, and again if that changes.
  var stops = [], as = null;
  function stop(){ stops.forEach(function(f){ f(); }); stops = []; rows = null; also = []; asked = []; removed = []; docs = {}; failed = ''; }
  function load(){
    var u = BOLD.getAuth().currentUser, key = !u ? '' : [u.email, BOLD.isFullWrite(), BOLD.visibleLevels().length, BOLD.can(def.area, 'view')].join();
    if (key === as) { render(); return; }
    as = key; stop(); me = (u && u.email) || '';
    if (u && !BOLD.can(def.area, 'view')) failed = BOLD.cannotReason(def.area, 'view');
    if (u && BOLD.can(def.area, 'view')) {
      var fail = function(err){
        if (!BOLD.getAuth().currentUser) return;   // signing out: the listeners go with the sign-in
        console.error('[BOLD List] loading ' + def.key + ' failed', err); failed = 'Couldn’t load the ' + def.plural + '. Reload the page to try again.'; render();
      };
      stops.push(BoldLists.watch(db, def, function(r, d){ rows = r; docs = d; failed = ''; if (X.loaded) X.loaded(db, r, render); toItem(); render(); }, fail));
      if (X.also) X.also().then(function(r){ also = r.map(function(x){ return Object.assign({ also: true, page: x.href, text: '', data: {}, group: '' }, x); }); render(); }, function(err){ console.error('[BOLD List] loading the rest of ' + def.key + ' failed', err); });
      if (REVIEW) BoldLists.proposed(db, def).then(function(r){ asked = r; render(); }, function(err){ console.error('[BOLD List] loading what’s proposed failed', err); });
      else stops.push(BoldLists.watchRemoved(db, def, function(r){ removed = r; render(); }));
    }
    render();
  }
  fromHash();
  BOLD.onAccess(load);
  BOLD.onUser(function(u){ if (!u) { as = null; stop(); me = ''; render(); } else if (as !== null || BOLD.can(def.area, 'view')) load(); });
})();
