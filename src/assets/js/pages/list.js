// A list's page (pages/collections.njk), the same for every list of BOLD.OS (functions/collections.js): its search and
// filters, its rows as a list or a grid (kept in this browser), what's on probation (and what was taken off, to whoever
// added it), and "+ Add", greyed out with the reason for whoever can't. #probation opens that tab; #mine shows yours, where the list has it. What's a list's own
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
  var rows = null, docs = {}, removed = [], failed = '', me = '', tab = 'all';

  function badge(t){ return '<span class="badge">' + esc(t) + '</span>'; }
  function day(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  // The row's thing (BoldThings', from its address): its star pins it without opening it.
  function thingOf(href){
    var h = String(href || '').split('#')[0], m = /^([a-z0-9-]+\.html)(\?.*)?$/.exec(h);
    return m && window.BoldThings ? BoldThings.pageThing(m[1], m[2] || '', '') : '';
  }
  function starHtml(thing, name){
    var on = BOLD.stars.isStarred(thing);
    return '<button type="button" class="row-star' + (on ? ' is-on' : '') + '" data-thing="' + esc(thing) + '" data-name="' + esc(name) +
      '" aria-pressed="' + String(on) + '" title="' + (on ? 'Unstar this' : 'Star this') + '">' + BOLD.stars.starSvg + '</button>';
  }
  function paintStar(b){
    var on = BOLD.stars.isStarred(b.getAttribute('data-thing'));
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Unstar this' : 'Star this';
  }
  function liHtml(x){
    return '<li><div class="proj-main"><a class="proj-title" href="' + esc(x.href) + '">' + esc(x.title) + '</a>' + (x.thing && BOLD.stars ? starHtml(x.thing, x.title) : '') + x.badges.map(badge).join('') +
      (x.meta ? '<span class="proj-meta">' + esc(x.meta) + '</span>' : '') +
      (x.text ? '<p class="proj-abstract">' + esc(x.text) + '</p>' : '') + '</div></li>';
  }
  // A description is Markdown: its words, for a row's two lines.
  function plain(t){ return String(t || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_>#]+/g, '').replace(/\s+/g, ' ').trim(); }
  // The grey line of a list that doesn't say its own: its short fields.
  function fieldsMeta(row){
    return (def.fields || []).filter(function(f){ return f.type !== 'markdown' && f.type !== 'url' && row.data[f.key] !== '' && row.data[f.key] != null && row.data[f.key] !== false; }).map(function(f){
      var v = row.data[f.key];
      if (f.type === 'check') return f.label;
      if (f.type === 'select') (f.options || []).forEach(function(o){ if (Array.isArray(o) && o[0] === v) v = o[1]; });
      return f.type === 'number' ? f.label + ': ' + v : f.type === 'date' ? f.label + ': ' + day(Date.parse(v)) : v;
    }).join(' · ');
  }
  function rowHtml(row){
    return liHtml({ href: row.href, title: row.title, thing: thingOf(row.href), text: plain(row.text), meta: X.meta ? X.meta(row, { all: docs }) : fieldsMeta(row),
      badges: (row.hidden ? ['Hidden'] : BoldCollections.onProbation(row.data, Date.now()) ? ['On probation'] : []).concat(X.badges ? X.badges(row) : []) });
  }
  function listHtml(items){ return '<ul class="proj-list">' + items.join('') + '</ul>'; }
  function none(t){ return listHtml(['<li class="proj-none"><p class="proj-empty">' + esc(t) + '</p></li>']); }

  function render(){
    var can = BOLD.can(def.area, 'edit');
    add.classList.toggle('is-off', !can);
    add.title = can ? '' : BOLD.cannotReason(def.area, 'edit');
    add.setAttribute('aria-disabled', String(!can));
    msg.hidden = !failed && rows !== null; msg.textContent = failed || 'Loading…';
    if (rows === null) { all.innerHTML = prop.innerHTML = ''; return; }
    var q = search.value, yours = mineSel && mineSel.value === 'mine';
    var picked = filters.filter(function(f){ return f.value; });
    var shown = rows.filter(function(r){
      return BoldLists.matches(def, r, q) && (!yours || BoldLists.isMine(def, r, me)) && picked.every(function(f){ return r.data[f.getAttribute('data-field')] === f.value; });
    });
    var narrowed = !!(q.trim() || yours || picked.length), groups = [];
    shown.forEach(function(r){ if (groups.indexOf(r.group) < 0) groups.push(r.group); });
    all.innerHTML = !shown.length ? none(narrowed ? 'Nothing matches.' : 'No ' + def.plural + ' yet.') : groups.map(function(g){
      var items = shown.filter(function(r){ return r.group === g; }).map(rowHtml);
      return g ? '<div class="proj-group"><h3>' + esc(g) + '<span class="proj-count">' + items.length + '</span></h3>' + listHtml(items) + '</div>' : listHtml(items);
    }).join('');
    // Those on probation, soonest over first; then what was taken off, with why, for whoever added it to add again.
    var on = shown.filter(function(r){ return BoldCollections.onProbation(r.data, Date.now()); }).sort(function(a, b){ return a.data.probation.until - b.data.probation.until; });
    prop.innerHTML = (on.length ? listHtml(on.map(function(r){
      return liHtml({ href: r.href, title: r.title, text: plain(r.text), badges: [], meta: 'Added by ' + (r.data.probation.by || 'someone') + ' · until ' + day(r.data.probation.until) });
    })) : none(narrowed ? 'Nothing matches.' : 'Nothing on probation.')) + BoldLists.removedHtml(def, removed);
    el('cntAll').textContent = rows.length ? shown.length : '';
    el('cntProbation').textContent = on.length || '';
  }

  function showTab(t){
    tab = t;
    tabs.forEach(function(b){
      var on = b.getAttribute('data-tab') === t;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    all.hidden = t !== 'all'; prop.hidden = t !== 'probation';
  }
  function setHash(h){ try { history.replaceState(null, '', location.pathname + location.search + h); } catch (e){} }
  function fromHash(){ if (mineSel) mineSel.value = location.hash === '#mine' ? 'mine' : ''; showTab(location.hash === '#probation' ? 'probation' : 'all'); render(); }
  tabs.forEach(function(b, i){
    b.addEventListener('click', function(){ var t = b.getAttribute('data-tab'); setHash(t === 'probation' ? '#probation' : mineSel && mineSel.value ? '#mine' : ''); showTab(t); });
    b.addEventListener('keydown', function(e){
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; n.click(); n.focus();
    });
  });
  // A row's star: pin its thing to Starred without opening it; its buttons keep their state.
  main.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('.row-star');
    if (!b || !BOLD.stars) return;
    BOLD.stars.toggle(b.getAttribute('data-thing'), b.getAttribute('data-name'));
  });
  document.addEventListener('bold:stars', function(){
    Array.prototype.forEach.call(main.querySelectorAll('.row-star'), paintStar);
  });
  window.addEventListener('hashchange', fromHash);
  search.addEventListener('input', render);
  filters.forEach(function(f){ f.addEventListener('change', render); });
  if (mineSel) mineSel.addEventListener('change', function(){ setHash(mineSel.value ? '#mine' : ''); showTab('all'); render(); });
  add.addEventListener('click', function(e){ if (!BOLD.can(def.area, 'edit')) e.preventDefault(); });
  BOLD.mountViewToggle(main.querySelector('.view-toggle'), el('listViews'), 'bold' + def.key.charAt(0).toUpperCase() + def.key.slice(1) + ':view');
  if (BOLD.onTimeZone) BOLD.onTimeZone(render);

  // Loaded for what this person may see, and again if that changes.
  var stops = [], as = null;
  function stop(){ stops.forEach(function(f){ f(); }); stops = []; rows = null; removed = []; docs = {}; failed = ''; }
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
      stops.push(BoldLists.watch(db, def, function(r, d){ rows = r; docs = d; failed = ''; if (X.loaded) X.loaded(db, r, render); render(); }, fail));
      stops.push(BoldLists.watchRemoved(db, def, function(r){ removed = r; render(); }));
    }
    render();
  }
  fromHash();
  BOLD.onAccess(load);
  BOLD.onUser(function(u){ if (!u) { as = null; stop(); me = ''; render(); } else if (as !== null || BOLD.can(def.area, 'view')) load(); });
})();
