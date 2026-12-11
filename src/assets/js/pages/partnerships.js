// Partnerships (partnerships.html): who the lab works with and what each contributes (partnerships/{id} in
// Firestore; Who can do what, area 'partnerships', decides who sees and edits them). Each member signs up to
// what funds them (members/{email}.fundingSources), so projects' pages write their papers' acknowledgments.
(function(){
  'use strict';
  var main = document.getElementById('partnerships');
  if (!main || !window.BoldPartnerships) return;
  var esc = BOLD.escapeHtml;
  var M = window.BoldPartnerships;
  var el = function(id){ return document.getElementById(id); };
  if (!BOLD.getAuth()) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }

  var VIEW_KEY = 'boldPartnerships:view';
  var rows = null, failed = false, canEdit = false, editingId = null, saving = false, unsubRows = null;   // editingId: null | 'new' | an id
  function byId(id){ return (rows || []).filter(function(p){ return p.id === id; })[0] || null; }
  function isPersonal(id){ var p = byId(id); return !!(p && p.ack && p.ack.scope === 'person'); }

  var activeTab = 'all', q = '', typeFilter = '', onlyMine = false;
  var me = null, myRecord = null, myLoaded = false, myFailed = false, mySources = [], membersBySource = {}, busyId = '', signupError = {};
  var unsubMe = null, unsubMembers = null;

  var msg = el('ptMsg'), views = el('ptViews'), listEl = el('ptList');
  var searchInput = el('ptSearch'), typeSelect = el('ptType'), mineBtn = el('ptMine'), clearBtn = el('ptClear');
  var addBtn = el('ptNewBtn'), formSlot = el('ptForm');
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
      var signed = myLoaded && mySources.indexOf(p.id) !== -1;
      var people = membersBySource[p.id] || [];
      var whoText = people.length
        ? '<strong>Signed up (' + people.length + '):</strong> ' + people.map(esc).join(', ')
        : 'Nobody has signed up yet';
      var canToggle = !!(me && myLoaded && BOLD.can('profile', 'edit'));
      var reason = canToggle ? '' : !myLoaded ? (myFailed ? 'Couldn’t load your profile: reload the page' : 'Loading…') : BOLD.cannotReason('profile', 'edit');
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
      return '<div class="pt-funding-bar"><div class="pt-funding-info">Papers that used it: tick it on the project’s Papers tab.</div></div>';
    }
    if (p.ack.scope === 'lab') {
      return '<div class="pt-funding-bar"><div class="pt-funding-info">Acknowledged on every paper.</div></div>';
    }
    return '';
  }

  function ackDetailsHtml(p){
    if (!p.ack || !p.ack.template) return '';
    var sample = p.ack.scope === 'person'
      ? M.fillAckTemplate(p.ack.template, ['AB'])
      : p.ack.template;
    return '<details class="pt-notes"><summary>Acknowledgment wording</summary><div class="pt-notes-body">' +
      '<p class="pt-ack-quote">' + esc(sample) + '</p>' +
      '<span class="pt-ack-scope">On: ' + esc(M.ackScopeLabel(p.ack.scope)) +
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
      fundingBarHtml(p) + controlsHtml(p) +
    '</div>';
  }

  function controlsHtml(p){
    var dis = canEdit ? (saving ? ' disabled' : '') : ' disabled title="' + esc(BOLD.cannotReason('partnerships', 'edit')) + '"';
    return '<div class="pt-controls"><button type="button" class="btn-text" data-edit="' + esc(p.id) + '"' + dis + '>Edit</button>' +
      '<button type="button" class="btn-text is-danger" data-remove="' + esc(p.id) + '"' + dis + '>Remove</button></div>';
  }

  /* ---------- adding and editing ---------- */
  function formHtml(p){
    p = p || {};
    var a = p.ack || {};
    var val = function(v){ return esc(v || ''); };
    var opts = function(list, v){ return list.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === (v || '') ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); };
    return '<div class="event-form pt-form" data-id="' + esc(p.id || 'new') + '" data-draft-scope="partnership:' + esc(p.id || 'new') + '">' +
      '<p class="event-form-head">' + (p.id ? 'Edit partnership' : 'Add a partnership') + '</p>' +
      '<div class="pt-form-grid">' +
        '<label>Name<input type="text" class="pf-name no-tags" maxlength="120" value="' + val(p.name) + '"></label>' +
        '<label>Status<select class="pf-status">' + opts(M.STATUSES.map(function(k){ return [k, M.STATUS_META[k].label]; }), p.status || 'active') + '</select></label>' +
        '<label>Contribution type<select class="pf-type">' + opts([['', 'None']].concat(M.CONTRIBUTION_TYPES.map(function(t){ return [t.key, t.label]; })), p.contributionType) + '</select></label>' +
        '<label>Since<input type="text" class="pf-since no-tags no-emoji" maxlength="20" placeholder="2026, 2026-08 or 2026-08-01" value="' + val(p.since) + '"></label>' +
        '<label>BOLD lead<input type="text" class="pf-owner no-tags" maxlength="120" value="' + val(p.owner) + '"></label>' +
        '<label>Partner contact<input type="text" class="pf-contact no-tags" maxlength="160" value="' + val(p.contact) + '"></label>' +
      '</div>' +
      '<label>What they contribute<textarea class="pf-contribution no-tags" rows="2" maxlength="500">' + val(p.contribution) + '</textarea></label>' +
      '<label>Link<input type="url" class="pf-url no-tags no-emoji" maxlength="500" placeholder="https://" value="' + val(p.url) + '"></label>' +
      '<label>Notes<textarea class="pf-notes md-field no-tags" rows="3" maxlength="10000" data-preview-class="md-desc">' + val(p.notes) + '</textarea></label>' +
      '<label>Papers that acknowledge it<select class="pf-scope">' + opts([['', 'None']].concat(['lab', 'project', 'person'].map(function(k){ return [k, M.ACK_SCOPE_LABELS[k]]; })), a.scope) + '</select></label>' +
      '<div class="pt-ack-fields"' + (a.scope ? '' : ' hidden') + '>' +
        '<label>Acknowledgment<span class="event-form-hint pf-person-hint"' + (a.scope === 'person' ? '' : ' hidden') + '>{names} is the authors’ names; {acknowledges} and {is_are} agree with them.</span>' +
          '<textarea class="pf-template no-tags no-emoji" rows="3" maxlength="1000">' + val(a.template) + '</textarea></label>' +
        '<label>Grant number<input type="text" class="pf-grant no-tags no-emoji" maxlength="80" value="' + val(a.grantId) + '"></label>' +
        '<label>LaTeX<span class="event-form-hint">Only if it differs, such as for a \\cite.</span><textarea class="pf-latex no-tags no-emoji" rows="3" maxlength="1200" spellcheck="false">' + val(a.latex) + '</textarea></label>' +
        '<label>BibTeX to cite<textarea class="pf-bibtex no-tags no-emoji" rows="3" maxlength="2000" spellcheck="false">' + val(a.bibtex) + '</textarea></label>' +
      '</div>' +
      '<p class="ev-error" hidden></p>' +
      '<div class="event-form-actions"><button type="button" class="ev-save pf-save">' + (p.id ? 'Save' : 'Add partnership') + '</button><button type="button" class="pf-cancel">Cancel</button></div>' +
    '</div>';
  }
  function formError(text){
    var p = main.querySelector('.pt-form .ev-error');
    if (p) { p.textContent = text; p.hidden = false; p.scrollIntoView({ block: 'nearest' }); }
  }
  function openForm(id){
    editingId = id;
    render();
    var f = main.querySelector('.pt-form');
    if (f) { f.scrollIntoView({ block: 'nearest' }); f.querySelector('.pf-name').focus(); }
  }
  function saveForm(btn){
    var f = main.querySelector('.pt-form'), cur = editingId === 'new' ? null : byId(editingId);
    if (!f || saving || !canEdit || !me) return;
    if (editingId !== 'new' && !cur) return formError('Someone removed this partnership.');
    var v = function(c){ return f.querySelector('.pf-' + c).value; };
    var scope = v('scope');
    var check = M.validatePartnership({ name: v('name'), status: v('status'), contributionType: v('type'), contribution: v('contribution'),
      owner: v('owner'), contact: v('contact'), url: v('url'), since: v('since'), notes: v('notes'),
      ack: scope ? { scope: scope, grantId: v('grant'), template: v('template'), latex: v('latex'), bibtex: v('bibtex') } : null });
    if (!check.ok) return formError(check.error);
    var id = cur ? cur.id : M.slugifyId(check.data.name);
    if (!id) return formError('Give the partner a name with letters or numbers in it.');
    if (!cur && byId(id)) return formError('There’s already a partnership with that name.');
    var now = Date.now();
    var data = Object.assign({ ack: null }, check.data, { createdAt: cur ? cur.createdAt : now, updatedBy: me.email, updatedAt: now });
    saving = true; btn.disabled = true;
    db.collection('partnerships').doc(id).set(data).then(function(){ saving = false; editingId = null; render(); })
      .catch(function(err){
        console.error('[BOLD Partnerships] saving failed', err);
        saving = false; btn.disabled = false;
        formError('Couldn’t save — try again.');
      });
  }
  function removeRow(id){
    var p = byId(id);
    if (!p || saving || !canEdit) return;
    if (!window.confirm('Remove ' + p.name + '? ' + (p.ack ? 'Papers’ acknowledgments won’t include it any more.' : ''))) return;
    saving = true;
    db.collection('partnerships').doc(id).delete().catch(function(err){
      console.error('[BOLD Partnerships] removing failed', err);
      window.alert('Couldn’t remove it — try again.');
    }).then(function(){ saving = false; render(); });
  }

  function updateSummary(sum){
    el('sumActive').textContent = String(sum.active);
    el('sumDiscussion').textContent = String(sum.discussion);
    el('sumInactive').textContent = String(sum.inactive);
    summaryBtns.forEach(function(b){
      b.classList.toggle('is-selected', b.getAttribute('data-pick') === activeTab);
    });
  }

  // A form already open stays as it is, with what's typed in it.
  function render(){
    addBtn.disabled = !canEdit || !rows;
    addBtn.title = canEdit ? '' : BOLD.cannotReason('partnerships', 'edit');
    mineBtn.hidden = !me;
    if (!rows) {
      msg.hidden = false; views.hidden = true; formSlot.innerHTML = '';
      msg.textContent = failed ? 'Couldn’t load the partnerships. Reload the page to try again.' : 'Loading…';
      return;
    }
    var form = main.querySelector('.pt-form'), open = form && form.getAttribute('data-id') === editingId;
    if (open && editingId !== 'new') return;
    if (!open) formSlot.innerHTML = editingId === 'new' ? formHtml(null) : '';
    var allSum = M.summarizePartnerships(rows);
    updateSummary(allSum);

    mineBtn.setAttribute('aria-pressed', String(onlyMine));
    el('cntMine').textContent = mySources.filter(byId).length || '';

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
      if (editingId === p.id) return '<li id="' + esc(p.id) + '" class="pt-editing">' + formHtml(p) + '</li>';
      return '<li id="' + esc(p.id || '') + '" class="is-' + st + '">' + rowHtml(p) + '</li>';
    }).join('');
  }

  // One source added or taken off, whatever else is on their profile.
  function toggleFunding(id){
    if (!me || !myLoaded || !isPersonal(id) || busyId || !BOLD.can('profile', 'edit')) return;
    var F = firebase.firestore.FieldValue, on = mySources.indexOf(id) === -1;
    busyId = id;
    delete signupError[id];
    render();
    var ref = db.collection('members').doc(me.email), patch = { fundingSources: on ? F.arrayUnion(id) : F.arrayRemove(id), updatedAt: Date.now() };
    (myRecord ? ref.update(patch) : ref.set(Object.assign({ name: me.name || me.email, email: me.email }, patch), { merge: true })).catch(function(err){
      console.error('[BOLD Partnerships] saving funding source failed', err);
      signupError[id] = 'Couldn’t save — try again.';
    }).then(function(){ busyId = ''; render(); });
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
    if (btn && !btn.disabled) { toggleFunding(btn.getAttribute('data-signup')); return; }
    var b = e.target.closest && e.target.closest('button');
    if (!b || b.disabled) return;
    if (b === addBtn) openForm('new');
    else if (b.hasAttribute('data-edit')) openForm(b.getAttribute('data-edit'));
    else if (b.hasAttribute('data-remove')) removeRow(b.getAttribute('data-remove'));
    else if (b.classList.contains('pf-save')) saveForm(b);
    else if (b.classList.contains('pf-cancel')) { editingId = null; render(); }
  });
  main.addEventListener('change', function(e){
    if (!e.target.classList.contains('pf-scope')) return;
    main.querySelector('.pt-ack-fields').hidden = !e.target.value;
    main.querySelector('.pf-person-hint').hidden = e.target.value !== 'person';
  });
  main.addEventListener('input', function(e){
    var f = e.target.closest('.pt-form'), err = f && f.querySelector('.ev-error');
    if (err) err.hidden = true;
  });

  /* ---------- watch member funding sign-ups ---------- */
  var watching = '';
  function stopWatch(){
    [unsubRows, unsubMe, unsubMembers].forEach(function(f){ if (f) f(); });
    unsubRows = unsubMe = unsubMembers = null; watching = '';
  }
  function startWatch(){
    if (!me || !BOLD.can('partnerships', 'view')) return;
    var people = BOLD.can('people', 'view'), key = me.email + (people ? '+' : '');
    if (key === watching) return;   // the access read again, the same
    stopWatch(); watching = key; failed = myFailed = false;
    unsubRows = db.collection('partnerships').onSnapshot(function(snap){
      rows = snap.docs.map(function(d){ return Object.assign({}, d.data(), { id: d.id }); });
      render();
      if (target && byId(target)) { var t = el(target); target = ''; if (t) t.scrollIntoView({ block: 'center' }); }
    }, function(err){ console.error('[BOLD Partnerships] loading failed', err); failed = true; rows = null; render(); });
    unsubMe = db.collection('members').doc(me.email).onSnapshot(function(snap){
      myRecord = snap.exists ? snap.data() : null;
      myLoaded = true;
      mySources = myRecord && Array.isArray(myRecord.fundingSources) ? myRecord.fundingSources : [];
      render();
    }, function(err){ console.warn('[BOLD Partnerships] reading your funding sources failed', err); myFailed = true; render(); });
    if (people) unsubMembers = db.collection('members').onSnapshot(function(snap){
      var map = {};
      snap.docs.forEach(function(d){
        var x = d.data(), name = String(x.name || '').trim();
        if (x.test || !name) return;
        (Array.isArray(x.fundingSources) ? x.fundingSources : []).forEach(function(sid){ (map[sid] = map[sid] || []).push(name); });
      });
      Object.keys(map).forEach(function(k){ map[k].sort(function(a, b){ return a.localeCompare(b); }); });
      membersBySource = map;
      render();
    }, function(err){ console.warn('[BOLD Partnerships] reading who signed up failed', err); });
  }

  /* ---------- initial hash & auth ---------- */
  var initialHash = decodeURIComponent((location.hash || '').slice(1)), target = '';
  if (initialHash === 'mine') onlyMine = true;
  else if (M.STATUS_META[initialHash]) setTab(initialHash);
  else if (initialHash !== 'all' && initialHash !== 'new') target = initialHash;
  render();

  function onNew(){ if (canEdit && rows && BOLD.takeLinkAction('new')) openForm('new'); else if (canEdit && BOLD.takeLinkAction('new')) editingId = 'new'; }
  window.addEventListener('hashchange', onNew);
  BOLD.onAccess(function(){
    canEdit = BOLD.can('partnerships', 'edit');
    if (!canEdit) editingId = null;
    onNew();
    startWatch();
    render();
  });
  BOLD.onUser(function(user){
    stopWatch();
    me = user && user.email ? { email: user.email.toLowerCase(), name: user.displayName || '' } : null;
    rows = null; myRecord = null; myLoaded = myFailed = false; mySources = []; membersBySource = {}; busyId = ''; signupError = {}; editingId = editingId === 'new' ? 'new' : null;
    startWatch();
    render();
  });
})();
