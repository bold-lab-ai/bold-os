// Partnerships page (partnerships.html): read-only directory of BOLD's partnerships
// from src/_data/partnerships.json (edited only via GitHub PRs), plus one-click
// member sign-up to person-scoped funding sources (stored on members/{email}.fundingSources)
// so project pages can auto-compile paper acknowledgments.
(function(){
  'use strict';
  var main = document.getElementById('partnerships');
  if (!main || !window.BoldPartnerships) return;
  var esc = BOLD.escapeHtml;
  var M = window.BoldPartnerships;
  var el = function(id){ return document.getElementById(id); };
  var db = null;
  try { if (window.firebase && firebase.firestore) db = firebase.firestore(BOLD.getApp()); } catch (e){ db = null; }

  var VIEW_KEY = 'boldPartnerships:view';
  var rows = [];
  try {
    var dataEl = el('ptData');
    rows = dataEl ? JSON.parse(dataEl.textContent || '[]') : [];
    if (!Array.isArray(rows)) rows = [];
  } catch (e){ rows = []; }

  var validPersonIds = {};
  rows.forEach(function(p){ if (p && p.id && p.ack && p.ack.scope === 'person') validPersonIds[p.id] = true; });

  var activeTab = 'all', q = '', typeFilter = '', onlyMine = false;
  var me = null, myRecord = null, mySources = [], membersBySource = {}, busyId = '', signupError = {};
  var unsubMe = null, unsubMembers = null;

  var msg = el('ptMsg'), views = el('ptViews'), listEl = el('ptList');
  var searchInput = el('ptSearch'), typeSelect = el('ptType'), mineBtn = el('ptMine'), clearBtn = el('ptClear');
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

  function fundingBarHtml(p){
    if (!p.ack) return '';
    if (p.ack.scope === 'person') {
      var signed = mySources.indexOf(p.id) !== -1;
      var people = membersBySource[p.id] || [];
      var whoText = people.length
        ? '<strong>Signed up (' + people.length + '):</strong> ' + people.map(esc).join(', ')
        : 'No members signed up yet';
      var canToggle = !!(me && db && BOLD.can('profile', 'edit'));
      var reason = !me ? 'Sign in to sign up to funding sources.' : !canToggle ? BOLD.cannotReason('profile', 'edit') : '';
      var isBusy = busyId === p.id;
      var btnLabel = isBusy ? 'Saving…' : signed ? 'Signed up ✓' : 'I’m funded by this';
      var err = signupError[p.id] ? '<p class="pt-signup-err">' + esc(signupError[p.id]) + '</p>' : '';
      return '<div class="pt-funding-bar">' +
        '<div class="pt-funding-info">' + whoText + err + '</div>' +
        '<button type="button" class="pt-signup-btn' + (signed ? ' is-signed' : '') + '" data-signup="' + esc(p.id) + '"' +
          (canToggle && !isBusy ? '' : ' disabled' + (reason ? ' title="' + esc(reason) + '"' : '')) +
          ' aria-pressed="' + String(signed) + '">' + esc(btnLabel) + '</button>' +
      '</div>';
    }
    if (p.ack.scope === 'project') {
      return '<div class="pt-funding-bar"><div class="pt-funding-info">Project-level attribution — tick on any project’s page to include in its paper acknowledgments.</div></div>';
    }
    if (p.ack.scope === 'lab') {
      return '<div class="pt-funding-bar"><div class="pt-funding-info">Lab-wide default — included automatically in every project’s paper acknowledgments.</div></div>';
    }
    return '';
  }

  function ackDetailsHtml(p){
    if (!p.ack || !p.ack.template) return '';
    var sample = p.ack.scope === 'person'
      ? M.fillAckTemplate(p.ack.template, ['Author Name'])
      : p.ack.template;
    return '<details class="pt-notes"><summary>Acknowledgment wording</summary><div class="pt-notes-body">' +
      '<p class="pt-ack-quote">' + esc(sample) + '</p>' +
      '<span class="pt-ack-scope">Scope: ' + esc(M.ackScopeLabel(p.ack.scope)) +
        (p.ack.grantId ? ' · Grant ' + esc(p.ack.grantId) : '') + '</span>' +
    '</div></details>';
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
          (p.ack && p.ack.grantId ? '<span class="pt-grant-badge">' + esc(p.ack.grantId) + '</span>' : '') +
          (typeLabel ? '<span class="pt-type-badge">' + esc(typeLabel) + '</span>' : '') +
          '<span class="tl-badge is-' + st + '"><span class="tl-dot is-' + st + '" aria-hidden="true"></span>' + esc(info.label) + '</span>' +
        '</div>' +
      '</div>' +
      '<p class="pt-contribution"><span class="pt-contribution-label">Contributing</span>' + esc(p.contribution || '') + '</p>' +
      (meta.length ? '<div class="pt-meta">' + meta.map(function(m){ return '<span>' + m + '</span>'; }).join('') + '</div>' : '') +
      (p.notes ? '<details class="pt-notes"><summary>Notes</summary><div class="pt-notes-body md-desc">' + renderNotes(p.notes) + '</div></details>' : '') +
      ackDetailsHtml(p) +
      fundingBarHtml(p) +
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

    mineBtn.hidden = !me;
    mineBtn.setAttribute('aria-pressed', String(onlyMine));
    el('cntMine').textContent = mySources.length ? String(mySources.length) : '';

    var filteredAll = M.filterPartnerships(rows, { tab: 'all', type: typeFilter, query: q, onlyMine: onlyMine, mySources: mySources });
    var filteredSum = M.summarizePartnerships(filteredAll);
    var hasFilter = !!(q || typeFilter || onlyMine);
    el('cntAll').textContent = filteredSum.total || (hasFilter ? '0' : '');
    el('cntActive').textContent = filteredSum.active || (hasFilter ? '0' : '');
    el('cntDiscussion').textContent = filteredSum.discussion || (hasFilter ? '0' : '');
    el('cntInactive').textContent = filteredSum.inactive || (hasFilter ? '0' : '');
    clearBtn.hidden = !hasFilter;

    var shown = M.filterPartnerships(rows, { tab: activeTab, type: typeFilter, query: q, onlyMine: onlyMine, mySources: mySources });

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
      var emptyMsg = onlyMine && !mySources.length
        ? 'You haven’t signed up to any funding sources yet.'
        : hasFilter ? 'No partnerships match these filters.'
        : activeTab === 'all' ? 'No partnerships yet.' : 'No ' + M.statusInfo(activeTab).label.toLowerCase() + ' partnerships.';
      listEl.innerHTML = '<li class="proj-none"><p class="proj-empty">' + esc(emptyMsg) + '</p></li>';
      return;
    }

    listEl.innerHTML = shown.map(function(p){
      var st = M.normalizeStatus(p.status);
      return '<li id="' + esc(p.id || '') + '" class="is-' + st + '">' + rowHtml(p) + '</li>';
    }).join('');
  }

  function toggleFunding(id){
    if (!me || !db || !validPersonIds[id] || busyId) return;
    if (!BOLD.can('profile', 'edit')) return;
    var next = mySources.filter(function(x){ return validPersonIds[x]; });
    var idx = next.indexOf(id);
    if (idx === -1) next.push(id); else next.splice(idx, 1);
    if (next.length > 20) {
      signupError[id] = 'You can select at most 20 funding sources.';
      render();
      return;
    }
    busyId = id;
    delete signupError[id];
    render();
    var ref = db.collection('members').doc(me.email);
    var write = myRecord
      ? ref.update({ fundingSources: next, updatedAt: Date.now() })
      : ref.set({ name: me.name || me.email, email: me.email, fundingSources: next, updatedAt: Date.now() }, { merge: true });
    write.then(function(){
      busyId = '';
      mySources = next;
      render();
    }).catch(function(err){
      console.error('[BOLD Partnerships] saving funding source failed', err);
      busyId = '';
      signupError[id] = 'Couldn’t save — try again.';
      render();
    });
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

  /* ---------- tabs, filters & sign-up clicks ---------- */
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

  searchInput.addEventListener('input', function(){ q = searchInput.value.trim(); render(); });
  typeSelect.addEventListener('change', function(){ typeFilter = typeSelect.value; render(); });
  mineBtn.addEventListener('click', function(){ onlyMine = !onlyMine; render(); });
  clearBtn.addEventListener('click', function(){
    q = ''; typeFilter = ''; onlyMine = false;
    searchInput.value = ''; typeSelect.value = '';
    render();
  });

  main.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('[data-signup]');
    if (btn && !btn.disabled) toggleFunding(btn.getAttribute('data-signup'));
  });

  /* ---------- watch member funding sign-ups ---------- */
  function startWatch(){
    if (unsubMe) { unsubMe(); unsubMe = null; }
    if (unsubMembers) { unsubMembers(); unsubMembers = null; }
    if (!me || !db) return;
    unsubMe = db.collection('members').doc(me.email).onSnapshot(function(snap){
      myRecord = snap.exists ? snap.data() : null;
      var list = myRecord && Array.isArray(myRecord.fundingSources) ? myRecord.fundingSources : [];
      mySources = list.filter(function(id){ return validPersonIds[id]; });
      render();
    }, function(err){ console.warn('[BOLD Partnerships] reading your funding sources failed', err); });

    if (BOLD.can('people', 'view')) {
      unsubMembers = db.collection('members').onSnapshot(function(snap){
        var map = {};
        snap.docs.forEach(function(d){
          var x = d.data();
          if (!x || x.test) return;
          var name = String(x.name || '').trim();
          var list = Array.isArray(x.fundingSources) ? x.fundingSources : [];
          list.forEach(function(sid){
            if (!validPersonIds[sid]) return;
            if (!map[sid]) map[sid] = [];
            if (name && map[sid].indexOf(name) === -1) map[sid].push(name);
          });
        });
        Object.keys(map).forEach(function(k){ map[k].sort(function(a, b){ return a.localeCompare(b); }); });
        membersBySource = map;
        render();
      }, function(){ /* People view not open to this user; still works with their own sign-ups */ });
    }
  }

  /* ---------- initial hash & auth ---------- */
  var initialHash = (location.hash || '').slice(1);
  if (initialHash === 'mine') onlyMine = true;
  else if (M.STATUS_META[initialHash]) setTab(initialHash);
  render();

  if (initialHash && !M.STATUS_META[initialHash] && initialHash !== 'all' && initialHash !== 'mine') {
    var target = document.getElementById(initialHash);
    if (target) target.scrollIntoView({ block: 'center' });
  }

  BOLD.onAccess(function(){ if (me) startWatch(); else render(); });
  BOLD.onUser(function(user){
    if (unsubMe) { unsubMe(); unsubMe = null; }
    if (unsubMembers) { unsubMembers(); unsubMembers = null; }
    me = user && user.email ? { email: user.email.toLowerCase(), name: user.displayName || '' } : null;
    myRecord = null; mySources = []; membersBySource = {}; busyId = ''; signupError = {};
    if (me) startWatch();
    render();
  });
})();
