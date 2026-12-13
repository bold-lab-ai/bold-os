// A list's page (pages/collections.njk), the same for every list of BOLD.OS (functions/collections.js): its search and
// filters, its rows as a list or a grid (kept in this browser), what's on probation (and what was taken off, to whoever
// added it), and "+ Add", greyed out with the reason for whoever can't. A list can have a tab for each option of one of its
// fields, and an order set by hand (Reorder). #probation opens that tab, #<option> its own; #mine shows yours, where the list has it;
// #new opens the form to add one, #<an item's id> that item's page (links from before it had one). What's a list's own
// about its rows is in assets/js/lists/<key>.js. The address keeps the tab, the search, the filters and the switch (#planned&keyword=rl),
// so a list can be linked as it's filtered.
(function(){
  var main = document.getElementById('list');
  if (!main || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, def = BoldCollections.get(main.getAttribute('data-list')), X = BoldLists.extra(def.key), db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var el = function(id){ return document.getElementById(id); };
  var all = el('listAll'), prop = el('listProbation'), msg = el('listMsg'), add = el('listAdd'), search = el('listSearch');
  var mineSel = main.querySelector('.list-mine'), filters = Array.prototype.slice.call(main.querySelectorAll('.list-filter'));
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));
  var rows = null, also = [], docs = {}, removed = [], failed = '', me = '', tab = def.tab || 'all', ordering = false, asked = [];
  // The last tab: what's on probation, or, on a list that's all proposals, the new ones proposed.
  var REVIEW = def.changes === 'review', LAST = def.tab ? '' : REVIEW ? 'proposed' : 'probation';
  var clear = el('listClear'), order = el('listOrder');

  // One kind of its items at a time (`switch`), the filters an address asked for before their options were known, and whether to
  // open a tab that has something, if this one hasn't.
  var sw = def.switch || null, kind = sw ? sw[2][0][0] : '', want = {}, auto = false, kinds = Array.prototype.slice.call(main.querySelectorAll('[data-switch]'));
  function values(r, k){ return [].concat(r.data[k] === undefined || r.data[k] === null ? [] : r.data[k]); }
  function badge(t){ return '<span class="badge' + (Array.isArray(t) ? ' ' + esc(t[1]) : '') + '">' + esc(Array.isArray(t) ? t[0] : t) + '</span>'; }
  function day(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function liHtml(x){
    var out = /^https?:/.test(x.href);
    return '<li' + (x.id ? ' id="' + esc(x.id) + '"' : '') + '><div class="proj-main">' + (x.href ? '<a class="proj-title" href="' + esc(x.href) + '"' + (out ? ' target="_blank" rel="noopener"' : '') + '>' + esc(x.title) + '</a>' : '<span class="proj-title">' + esc(x.title) + '</span>') + x.badges.map(badge).join('') +
      (x.meta || x.metaHtml || x.dot ? '<span class="proj-meta">' + (x.dot || '') + (x.metaHtml || esc(x.meta)) + '</span>' : '') +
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
      href: row.href, title: row.title, text: plain(row.text), metaHtml: X.metaHtml ? X.metaHtml(row, rows) : '', meta: X.metaHtml ? '' : X.meta ? X.meta(row, { all: docs }) : fieldsMeta(row),
      badges: (row.hidden ? ['Hidden'] : BoldCollections.onProbation(row.data, Date.now()) ? ['On probation'] : []).concat(X.badges ? X.badges(row) : []) });
  }
  function movesHtml(row){
    var i = rows.indexOf(row);
    return '<div class="li-moves"><button type="button" class="btn-text" data-move="up" data-id="' + esc(row.id) + '"' + (i === 0 ? ' disabled' : '') + '>Move up</button>' +
      '<button type="button" class="btn-text" data-move="down" data-id="' + esc(row.id) + '"' + (i === rows.length - 1 ? ' disabled' : '') + '>Move down</button></div>';
  }
  function listHtml(items, own){ return '<ul class="proj-list' + (own && X.listClass ? ' ' + X.listClass : '') + '">' + (own && X.head ? X.head(view()) : '') + items.join('') + '</ul>'; }
  // A filter whose options are what its items have.
  function choices(){
    filters.forEach(function(f){
      var k = f.getAttribute('data-field'), p = f.getAttribute('data-param'), seen = {}, now = want[p] || f.value;
      if (f.hasAttribute('data-values')) {
        rows.forEach(function(r){ values(r, k).forEach(function(v){ if (v) seen[v] = (seen[v] || 0) + 1; }); });
        if (now && !seen[now]) seen[now] = 0;   // asked for by a link, though nothing has it any more
        var opts = Object.keys(seen).map(function(v){ return [v, X.choice ? X.choice(k, v, rows) : f.hasAttribute('data-by-count') ? v + ' (' + seen[v] + ')' : v]; }), count = f.hasAttribute('data-by-count');
        opts.sort(function(a, b){ return (count ? seen[b[0]] - seen[a[0]] : 0) || String(a[1]).localeCompare(String(b[1])); });
        var html = f.options[0].outerHTML + opts.map(function(o){ return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
        if (f.getAttribute('data-drawn') !== html) { f.setAttribute('data-drawn', html); f.innerHTML = html; }
      }
      f.value = now; delete want[p];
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
    if (X.addHref) add.href = X.addHref(kind);
    // One of the list's own views, in place of its tabs and rows.
    var other = (def.views || []).some(function(o){ return o[0] === view(); });
    main.querySelector('.tabs').hidden = el('listViews').hidden = other; el('listOther').hidden = !other;
    if (def.views) X.view(el('listOther'), other ? view() : '', search.value.trim(), db);
    if (other) { msg.hidden = true; if (clear) clear.hidden = !search.value.trim(); }
    if (rows === null) { all.innerHTML = prop.innerHTML = ''; return; }
    if (X.above) X.above(el('listAbove'), rows, docs, db);
    choices();
    var q = search.value, yours = mineSel && mineSel.value === 'mine';
    var picked = filters.filter(function(f){ return f.value; });
    var shown = (X.order ? X.order(rows) : rows).concat(also).filter(function(r){
      return BoldLists.matches(def, r, q) && (!yours || BoldLists.isMine(def, r, me)) && picked.every(function(f){ return values(r, f.getAttribute('data-field')).indexOf(f.value) >= 0; }) && (!sw || r.data[sw[0]] === kind);
    });
    var narrowed = !!(q.trim() || yours || picked.length), groups = [], every = shown;
    if (clear) clear.hidden = !narrowed;
    kinds.forEach(function(b){
      var v = b.getAttribute('data-switch');
      b.setAttribute('aria-pressed', String(v === kind)); b.querySelector('.proj-count').textContent = rows.filter(function(r){ return r.data[sw[0]] === v; }).length || '';
    });
    if (auto && def.tab) emptyTab(every);
    auto = false;
    // A tab's own: those of its option.
    if (def.tabs && tab !== 'all' && tab !== LAST) shown = shown.filter(inTab);
    shown.forEach(function(r){ if (groups.indexOf(r.group) < 0) groups.push(r.group); });
    all.innerHTML = !shown.length ? none(narrowed ? 'Nothing matches.' : every.length ? 'None here.' : 'No ' + def.plural + ' yet.') : groups.map(function(g){
      var items = shown.filter(function(r){ return r.group === g; }).map(rowHtml);
      return g ? '<div class="proj-group"><h3>' + esc(g) + '<span class="proj-count">' + items.length + '</span></h3>' + listHtml(items, true) + '</div>' : listHtml(items, true);
    }).join('');
    // Those on probation, soonest over first; then what was taken off, with why, for whoever added it to add again.
    if (REVIEW && LAST) {
      var news = asked.filter(function(r){ return BoldLists.matches(def, r, q); });
      prop.innerHTML = news.length ? listHtml(news.map(function(r){ return liHtml({ href: r.page, title: r.title, text: plain(r.text), badges: [], meta: 'Proposed by ' + r.by + (r.at ? ' · ' + day(r.at) : '') }); })) : none(narrowed ? 'Nothing matches.' : 'Nothing new proposed.');
    }
    var on = REVIEW ? [] : every.filter(function(r){ return BoldCollections.onProbation(r.data, Date.now()); }).sort(function(a, b){ return a.data.probation.until - b.data.probation.until; });
    if (!REVIEW && LAST) prop.innerHTML = (on.length ? listHtml(on.map(function(r){
      return liHtml({ href: r.page, title: r.title, text: plain(r.text), badges: [], meta: 'Added by ' + (r.data.probation.by || 'someone') + ' · until ' + day(r.data.probation.until) });
    })) : none(narrowed ? 'Nothing matches.' : 'Nothing on probation.')) + BoldLists.removedHtml(def, removed);
    tabs.forEach(function(b){
      var t = b.getAttribute('data-tab'), c = b.querySelector('.proj-count');
      if (t === 'all') c.textContent = rows.length ? every.length : '';
      else if (t !== LAST) c.textContent = every.filter(function(r){ return X.inTab ? X.inTab(r, t) : r.data[def.tabs] === t; }).length || (narrowed ? '0' : '');
    });
    if (LAST) el('cntProbation').textContent = (REVIEW ? asked.length : on.length) || '';
  }

  // The tab it opens on first, then the ones after it, then those before: the first with something in it.
  function emptyTab(every){
    var keys = def.tabs.map(function(o){ return o[0]; }), i = keys.indexOf(def.tab), has = function(t){ return every.some(function(r){ return X.inTab(r, t); }); };
    var t = has(tab) ? '' : keys.slice(i).concat(keys.slice(0, i).reverse()).filter(has)[0];
    if (t) { showTab(t); syncHash(); }
  }
  function showTab(t){
    tab = t;
    tabs.forEach(function(b){
      var on = b.getAttribute('data-tab') === t;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    all.hidden = !!LAST && t === LAST; prop.hidden = !LAST || t !== LAST;
  }
  function setHash(h){ try { history.replaceState(null, '', location.pathname + location.search + h); } catch (e){} }
  function syncHash(){
    var p = tab !== (def.tab || 'all') ? [tab] : [], add = function(k, v){ if (v) p.push(k + '=' + encodeURIComponent(v)); };
    if (mineSel && mineSel.value) p.push('mine');
    add('q', search.value.trim()); filters.forEach(function(f){ add(f.getAttribute('data-param'), want[f.getAttribute('data-param')] || f.value); });
    if (sw && kind !== sw[2][0][0]) add(sw[0], kind);
    setHash(p.length ? '#' + p.join('&') : '');
  }
  function known(h){ return tabs.some(function(b){ return b.getAttribute('data-tab') === h; }); }
  function fromHash(){
    var h = decodeURIComponent(location.hash.slice(1));
    // With what the address says of it (?cluster=flair#new): its form takes it.
    if (h === 'new') { location.replace(def.add + (location.search ? '&' + location.search.slice(1) : '')); return; }
    var open = def.tab || 'all';
    if (mineSel) mineSel.value = '';
    if (sw) kind = sw[2][0][0];
    location.hash.slice(1).split('&').forEach(function(tok){
      var i = tok.indexOf('='), k = i < 0 ? '' : tok.slice(0, i), v = '';
      try { v = decodeURIComponent(i < 0 ? tok : tok.slice(i + 1)); } catch (e){ return; }
      if (!k && known(v)) open = v;
      else if (!k && v === 'mine' && mineSel) { mineSel.value = 'mine'; auto = true; }
      else if (k === 'q') { search.value = v; auto = true; }
      else if (sw && k === sw[0] && sw[2].some(function(o){ return o[0] === v; })) { kind = v; auto = true; }
      else if (filters.some(function(f){ return f.getAttribute('data-param') === k; })) { want[k] = v; auto = true; }
    });
    showTab(open); render();
  }
  // A link to an item, from before items had pages (#<id>; ?edit=<id>, its form).
  function toItem(){
    var h = decodeURIComponent(location.hash.slice(1)), e = new URLSearchParams(location.search).get('edit');
    var r = (rows || []).filter(function(x){ return x.id === (e || h); })[0];
    if (r && !e && X.open) { X.open(r.id); setTimeout(function(){ var n = document.getElementById(r.id); if (n) n.scrollIntoView({ block: 'center' }); }, 100); setHash(''); return; }
    if (r && (e || !known(h))) location.replace(r.page + (e ? '#edit' : ''));
  }
  tabs.forEach(function(b, i){
    b.addEventListener('click', function(){ var t = b.getAttribute('data-tab'); if (def.tab) BOLD.switchTab('.tabs', main, function(){ showTab(t); }); else { showTab(t); if (t === LAST && mineSel) mineSel.value = ''; }
      syncHash(); render(); });
    b.addEventListener('keydown', function(e){
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; n.click(); n.focus();
    });
  });
  window.addEventListener('hashchange', function(){ toItem(); fromHash(); });
  search.addEventListener('input', function(){ render(); syncHash(); });
  filters.forEach(function(f){ f.addEventListener('change', function(){ render(); syncHash(); }); });
  kinds.forEach(function(b){ b.addEventListener('click', function(){ kind = b.getAttribute('data-switch'); auto = true; render(); syncHash(); }); });
  if (mineSel) mineSel.addEventListener('change', function(){ if (!def.tab) showTab('all'); auto = true; render(); syncHash(); });
  if (clear) clear.addEventListener('click', function(){ search.value = ''; filters.forEach(function(f){ f.value = ''; }); if (mineSel) mineSel.value = ''; render(); syncHash(); });
  add.addEventListener('click', function(e){ if (BoldLists.cannotAdd(def)) e.preventDefault(); });
  if (order) order.addEventListener('click', function(){ ordering = !ordering; render(); });
  main.addEventListener('click', function(e){
    // A value on a row that filters by it, or, again, stops to.
    var v = e.target.closest('[data-filter]');
    if (v) { filters.forEach(function(f){ if (f.getAttribute('data-param') === v.getAttribute('data-filter')) f.value = f.value === v.getAttribute('data-value') ? '' : v.getAttribute('data-value'); }); render(); syncHash(); return; }
    var b = e.target.closest('button'), id = b && !b.disabled && (b.getAttribute('data-id') || (b.closest('li') || {}).id), row = id && rows && rows.filter(function(r){ return r.id === id; })[0];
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
  main.querySelector('.view-toggle').addEventListener('click', function(){ if (X.viewed) X.viewed(view()); if (X.row || def.views) render(); });
  var startAt = X.startView && X.startView();
  if (startAt) BOLD.mountViewToggle.show(main.querySelector('.view-toggle'), startAt);
  if (X.below) X.below(el('listBelow'));
  if (BOLD.onTimeZone) BOLD.onTimeZone(render);

  // Loaded for what this person may see, and again if that changes.
  var stops = [], as = null;
  function stop(){ stops.forEach(function(f){ f(); }); stops = []; rows = null; also = []; asked = []; removed = []; docs = {}; failed = ''; if (X.reset) X.reset(); }
  function sees(){ return BOLD.can(def.area, def.areaWhat || 'view'); }
  function load(){
    var u = BOLD.getAuth().currentUser, key = !u ? '' : [u.email, BOLD.isFullWrite(), BOLD.visibleLevels().length, sees()].join();
    if (key === as) { render(); return; }
    as = key; stop(); me = (u && u.email) || '';
    if (u && !sees()) failed = BOLD.cannotReason(def.area, 'view');
    if (u && sees()) {
      var fail = function(err){
        if (!BOLD.getAuth().currentUser) return;   // signing out: the listeners go with the sign-in
        console.error('[BOLD List] loading ' + def.key + ' failed', err); failed = 'Couldn’t load the ' + def.plural + '. Reload the page to try again.'; render();
      };
      var follow = X.watch ? function(d, f, cb, no){ return X.watch(d, function(list){ var of = {}; of[f.stores[0].store] = list; cb(BoldLists.rows(f, of), of); }, no); } : BoldLists.watch;
      stops.push(follow(db, def, function(r, d){ rows = r; docs = d; failed = ''; if (X.loaded) X.loaded(db, r, render); toItem(); render(); }, fail));
      if (X.also) X.also().then(function(r){ also = r.map(function(x){ return Object.assign({ also: true, page: x.href, text: '', data: {}, group: '' }, x); }); render(); }, function(err){ console.error('[BOLD List] loading the rest of ' + def.key + ' failed', err); });
      if (REVIEW) BoldLists.proposed(db, def).then(function(r){ asked = r; render(); }, function(err){ console.error('[BOLD List] loading what’s proposed failed', err); });
      else if (LAST) stops.push(BoldLists.watchRemoved(db, def, function(r){ removed = r; render(); }));
    }
    render();
  }
  fromHash();
  BOLD.onAccess(load);
  BOLD.onUser(function(u){ if (!u) { as = null; stop(); me = ''; render(); } else if (as !== null || sees()) load(); });
})();
