// Partnerships page (partnerships.html): read-only view of BOLD's partnerships
// from src/_data/partnerships.json (edited only via GitHub PRs).
(function(){
  'use strict';
  var main = document.getElementById('partnerships');
  if (!main || !window.BoldPartnerships) return;
  var esc = BOLD.escapeHtml;
  var M = window.BoldPartnerships;
  var el = function(id){ return document.getElementById(id); };

  var VIEW_KEY = 'boldPartnerships:view';
  var rows = [];
  try {
    var dataEl = el('ptData');
    rows = dataEl ? JSON.parse(dataEl.textContent || '[]') : [];
    if (!Array.isArray(rows)) rows = [];
  } catch (e){ rows = []; }

  var activeTab = 'all', q = '', typeFilter = '';
  var msg = el('ptMsg'), views = el('ptViews'), listEl = el('ptList');
  var searchInput = el('ptSearch'), typeSelect = el('ptType'), clearBtn = el('ptClear');
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));
  var summaryBtns = Array.prototype.slice.call(main.querySelectorAll('.tl-card'));

  function formatSince(s){
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      var d = new Date(s + 'T00:00:00');
      if (!isNaN(d.getTime())) return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    if (/^\d{4}-\d{2}$/.test(s)) {
      var dm = new Date(s + '-01T00:00:00');
      if (!isNaN(dm.getTime())) return dm.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    }
    return s;
  }

  function renderNotes(text){
    if (!text) return '';
    if (window.BoldMarkdown && window.BoldMarkdown.render) return window.BoldMarkdown.render(text);
    return '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }

  function rowHtml(p){
    var st = M.normalizeStatus(p.status);
    var info = M.statusInfo(st);
    var typeLabel = M.contributionTypeLabel(p.contributionType);
    var nameHtml = p.url
      ? '<a class="pt-name" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.name) + ' ↗</a>'
      : '<span class="pt-name">' + esc(p.name) + '</span>';
    var meta = [];
    if (p.owner) meta.push('BOLD lead: ' + esc(p.owner));
    if (p.contact) meta.push('Partner contact: ' + esc(p.contact));
    if (p.since) meta.push('Since ' + esc(formatSince(p.since)));

    return '<div class="pt-body">' +
      '<div class="pt-row-head">' +
        '<div class="pt-title-group">' + nameHtml + '</div>' +
        '<div class="pt-badges">' +
          (typeLabel ? '<span class="pt-type-badge">' + esc(typeLabel) + '</span>' : '') +
          '<span class="tl-badge is-' + st + '"><span class="tl-dot is-' + st + '" aria-hidden="true"></span>' + esc(info.label) + '</span>' +
        '</div>' +
      '</div>' +
      '<p class="pt-contribution"><span class="pt-contribution-label">Contributing</span>' + esc(p.contribution || '') + '</p>' +
      (meta.length ? '<div class="pt-meta">' + meta.map(function(m){ return '<span>' + m + '</span>'; }).join('') + '</div>' : '') +
      (p.notes ? '<details class="pt-notes"><summary>Notes</summary><div class="pt-notes-body md-desc">' + renderNotes(p.notes) + '</div></details>' : '') +
    '</div>';
  }

  function updateSummary(sum){
    el('sumActive').textContent = String(sum.active);
    el('sumDiscussion').textContent = String(sum.discussion);
    el('sumInactive').textContent = String(sum.inactive);
    summaryBtns.forEach(function(b){
      b.classList.toggle('is-selected', b.getAttribute('data-pick') === activeTab);
    });
  }

  function render(){
    var allSum = M.summarizePartnerships(rows);
    updateSummary(allSum);

    var filteredAll = M.filterPartnerships(rows, { tab: 'all', type: typeFilter, query: q });
    var filteredSum = M.summarizePartnerships(filteredAll);
    el('cntAll').textContent = filteredSum.total || (q || typeFilter ? '0' : '');
    el('cntActive').textContent = filteredSum.active || (q || typeFilter ? '0' : '');
    el('cntDiscussion').textContent = filteredSum.discussion || (q || typeFilter ? '0' : '');
    el('cntInactive').textContent = filteredSum.inactive || (q || typeFilter ? '0' : '');
    clearBtn.hidden = !(q || typeFilter);

    var shown = M.filterPartnerships(rows, { tab: activeTab, type: typeFilter, query: q });

    if (!rows.length) {
      msg.hidden = false;
      msg.textContent = 'No partnerships recorded yet.';
      views.hidden = true;
      listEl.innerHTML = '';
      return;
    }

    msg.hidden = true;
    views.hidden = false;
    if (!shown.length) {
      var emptyMsg = q || typeFilter
        ? 'No partnerships match these filters.'
        : activeTab === 'all' ? 'No partnerships yet.' : 'No ' + M.statusInfo(activeTab).label.toLowerCase() + ' partnerships.';
      listEl.innerHTML = '<li class="proj-none"><p class="proj-empty">' + esc(emptyMsg) + '</p></li>';
      return;
    }

    listEl.innerHTML = shown.map(function(p){
      var st = M.normalizeStatus(p.status);
      return '<li id="' + esc(p.id || '') + '" class="is-' + st + '">' + rowHtml(p) + '</li>';
    }).join('');
  }

  function setTab(tab){
    if (tab !== 'all' && !M.STATUS_META[tab]) tab = 'all';
    activeTab = tab;
    tabs.forEach(function(t){
      var on = t.getAttribute('data-tab') === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    render();
  }

  /* ---------- view toggle ---------- */
  function setView(view){
    if (view !== 'grid') view = 'list';
    views.setAttribute('data-view', view);
    Array.prototype.forEach.call(main.querySelectorAll('.view-btn'), function(b){
      b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
    });
    try { localStorage.setItem(VIEW_KEY, view); } catch (e){}
  }
  Array.prototype.forEach.call(main.querySelectorAll('.view-btn'), function(b){
    b.addEventListener('click', function(){ setView(b.getAttribute('data-view')); });
  });
  try { setView(localStorage.getItem(VIEW_KEY)); } catch (e){}

  /* ---------- tabs & summary cards ---------- */
  tabs.forEach(function(t, i){
    t.addEventListener('click', function(){
      var tab = t.getAttribute('data-tab');
      BOLD.switchTab('.tabs', main, function(){ setTab(tab); });
      history.replaceState(null, '', tab === 'all' ? location.pathname : '#' + tab);
    });
    t.addEventListener('keydown', function(e){
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      var next = tabs[(i + d + tabs.length) % tabs.length];
      next.click(); next.focus(); e.preventDefault();
    });
  });
  summaryBtns.forEach(function(b){
    b.addEventListener('click', function(){
      var pick = b.getAttribute('data-pick');
      var next = activeTab === pick ? 'all' : pick;
      setTab(next);
      history.replaceState(null, '', next === 'all' ? location.pathname : '#' + next);
    });
  });

  /* ---------- search & filters ---------- */
  searchInput.addEventListener('input', function(){ q = searchInput.value.trim(); render(); });
  typeSelect.addEventListener('change', function(){ typeFilter = typeSelect.value; render(); });
  clearBtn.addEventListener('click', function(){
    q = ''; typeFilter = '';
    searchInput.value = ''; typeSelect.value = '';
    render();
  });

  /* ---------- initial hash & render ---------- */
  var initialHash = (location.hash || '').slice(1);
  if (M.STATUS_META[initialHash]) setTab(initialHash);
  else render();

  if (initialHash && !M.STATUS_META[initialHash] && initialHash !== 'all') {
    var target = document.getElementById(initialHash);
    if (target) target.scrollIntoView({ block: 'center' });
  }
})();
