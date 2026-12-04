// Partnerships page (partnerships.html): lists the lab's partnerships, what each
// contributes, and a traffic-light status (active / in discussion / inactive).
// Everyone signed in views it; BOLD-exec (PIs and admins) add, edit, change status,
// and remove entries (Who can do what: area 'partnerships').
(function(){
  'use strict';
  var main = document.getElementById('partnerships');
  if (!main || !BOLD.getAuth() || !window.BoldPartnerships) return;
  var esc = BOLD.escapeHtml;
  var M = window.BoldPartnerships;
  var el = function(id){ return document.getElementById(id); };
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }

  var VIEW_KEY = 'boldPartnerships:view';
  var rows = null, me = null, canEdit = false, unsub = null, busy = false;
  var activeTab = 'all', q = '', typeFilter = '', editingId = null;

  var msg = el('ptMsg'), views = el('ptViews'), listEl = el('ptList'), formSlot = el('ptForm');
  var addBtn = el('ptNew'), searchInput = el('ptSearch'), typeSelect = el('ptType'), clearBtn = el('ptClear');
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));
  var summaryBtns = Array.prototype.slice.call(main.querySelectorAll('.tl-card'));

  function editDeniedReason(){
    return BOLD.cannotReason ? BOLD.cannotReason('partnerships', 'edit') : 'Only BOLD-exec (PIs and admins) can edit Partnerships.';
  }

  function errText(e, fallback){
    return e && e.message && e.code !== 'permission-denied' ? e.message : fallback;
  }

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

  function statusSelectHtml(p){
    var st = M.normalizeStatus(p.status);
    var reason = canEdit ? '' : editDeniedReason();
    return '<select class="pt-quick-status" data-id="' + esc(p.id) + '" aria-label="Status for ' + esc(p.name) + '"' +
      (canEdit ? '' : ' disabled title="' + esc(reason) + '"') + '>' +
      M.STATUSES.map(function(k){
        return '<option value="' + k + '"' + (k === st ? ' selected' : '') + '>' + esc(M.STATUS_META[k].label) + '</option>';
      }).join('') + '</select>';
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
    var reason = canEdit ? '' : editDeniedReason();
    var dis = canEdit ? '' : ' disabled title="' + esc(reason) + '"';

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
      '</div>' +
      '<div class="pt-controls">' +
        statusSelectHtml(p) +
        '<button type="button" class="btn-text pt-edit" data-id="' + esc(p.id) + '"' + dis + '>Edit</button>' +
        '<button type="button" class="btn-text is-danger pt-remove" data-id="' + esc(p.id) + '"' + dis + '>Remove</button>' +
      '</div>';
  }

  function formHtml(p){
    var st = p ? M.normalizeStatus(p.status) : 'active';
    var ct = p ? M.normalizeContributionType(p.contributionType) : '';
    return '<div class="event-form pt-form">' +
      '<p class="event-form-head">' + (p ? 'Edit partnership' : 'Add partnership') + '</p>' +
      '<div class="pt-form-grid">' +
        '<label>Partner name<input type="text" class="pt-f-name no-tags" maxlength="120" placeholder="e.g. Anthropic, Lambda Labs, UKRI" value="' + esc(p ? p.name : '') + '"></label>' +
        '<label>Status<select class="pt-f-status">' +
          M.STATUSES.map(function(k){
            return '<option value="' + k + '"' + (k === st ? ' selected' : '') + '>' + esc(M.STATUS_META[k].label) + '</option>';
          }).join('') +
        '</select></label>' +
      '</div>' +
      '<div class="pt-form-grid">' +
        '<label>Contribution type<select class="pt-f-type">' +
          '<option value="">None / general</option>' +
          M.CONTRIBUTION_TYPES.map(function(t){
            return '<option value="' + t.key + '"' + (t.key === ct ? ' selected' : '') + '>' + esc(t.label) + '</option>';
          }).join('') +
        '</select></label>' +
        '<label>Since<span class="event-form-hint">Optional: YYYY, YYYY-MM, or YYYY-MM-DD</span>' +
          '<input type="text" class="pt-f-since no-tags no-emoji" maxlength="20" spellcheck="false" placeholder="e.g. 2026-09" value="' + esc(p ? p.since || '' : '') + '"></label>' +
      '</div>' +
      '<label>What they are contributing<span class="event-form-hint">Compute hours, funding, data, co-research, hardware, or other support.</span>' +
        '<textarea class="pt-f-contribution no-tags" rows="2" maxlength="500" placeholder="e.g. 100,000 H100 GPU hours and engineering collaboration">' + esc(p ? p.contribution || '' : '') + '</textarea></label>' +
      '<div class="pt-form-grid">' +
        '<label>BOLD lead<input type="text" class="pt-f-owner no-tags" maxlength="120" placeholder="Who in BOLD owns this partnership" value="' + esc(p ? p.owner || '' : '') + '"></label>' +
        '<label>Partner contact<input type="text" class="pt-f-contact no-tags" maxlength="160" placeholder="Name or team at the partner" value="' + esc(p ? p.contact || '' : '') + '"></label>' +
      '</div>' +
      '<label>Link<span class="event-form-hint">Optional partner website or shared document (https://…).</span>' +
        '<input type="url" class="pt-f-url no-tags no-emoji" maxlength="500" spellcheck="false" placeholder="https://…" value="' + esc(p ? p.url || '' : '') + '"></label>' +
      BOLD.linkNote() +
      '<label>Notes<span class="event-form-hint">Optional details, deliverables, or timeline (Markdown supported).</span>' +
        '<textarea class="pt-f-notes md-field" rows="5" maxlength="10000" data-preview-class="md-desc">' + esc(p ? p.notes || '' : '') + '</textarea></label>' +
      '<p class="ev-error" hidden></p>' +
      '<div class="event-form-actions">' +
        '<button type="button" class="ev-save pt-save">' + (p ? 'Save' : 'Add partnership') + '</button>' +
        '<button type="button" class="pt-cancel">Cancel</button>' +
      '</div>' +
    '</div>';
  }

  function showError(text){
    var err = main.querySelector('.pt-form .ev-error');
    if (err) { err.textContent = text; err.hidden = false; }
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
    addBtn.disabled = !canEdit;
    addBtn.title = canEdit ? '' : editDeniedReason();

    if (!rows) {
      msg.hidden = false;
      msg.innerHTML = 'Loading&hellip;';
      views.hidden = true;
      formSlot.innerHTML = '';
      return;
    }

    var allSum = M.summarizePartnerships(rows);
    updateSummary(allSum);

    // Tab counts reflect current search + contribution type filter.
    var filteredAll = M.filterPartnerships(rows, { tab: 'all', type: typeFilter, query: q });
    var filteredSum = M.summarizePartnerships(filteredAll);
    el('cntAll').textContent = filteredSum.total || (q || typeFilter ? '0' : '');
    el('cntActive').textContent = filteredSum.active || (q || typeFilter ? '0' : '');
    el('cntDiscussion').textContent = filteredSum.discussion || (q || typeFilter ? '0' : '');
    el('cntInactive').textContent = filteredSum.inactive || (q || typeFilter ? '0' : '');
    clearBtn.hidden = !(q || typeFilter);

    var shown = M.filterPartnerships(rows, { tab: activeTab, type: typeFilter, query: q });
    formSlot.innerHTML = editingId === 'new' ? formHtml(null) : '';

    if (!rows.length && editingId !== 'new') {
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
      if (editingId === p.id) return '<li id="' + esc(p.id) + '" class="pt-editing">' + formHtml(p) + '</li>';
      return '<li id="' + esc(p.id) + '" class="is-' + st + '">' + rowHtml(p) + '</li>';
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

  function scrollToForm(){
    var f = main.querySelector('.pt-form');
    if (f) {
      f.scrollIntoView({ block: 'nearest' });
      var first = f.querySelector('.pt-f-name');
      if (first) first.focus();
    }
  }

  function openNew(){
    if (!canEdit) return;
    editingId = 'new';
    render();
    scrollToForm();
  }

  function savePartnership(existing){
    if (busy || !canEdit || !me) return;
    var box = main.querySelector('.pt-form');
    if (!box) return;
    var input = {
      name: box.querySelector('.pt-f-name').value,
      status: box.querySelector('.pt-f-status').value,
      contributionType: box.querySelector('.pt-f-type').value,
      contribution: box.querySelector('.pt-f-contribution').value,
      owner: box.querySelector('.pt-f-owner').value,
      contact: box.querySelector('.pt-f-contact').value,
      url: box.querySelector('.pt-f-url').value,
      since: box.querySelector('.pt-f-since').value,
      notes: box.querySelector('.pt-f-notes').value,
    };
    var check = M.validatePartnership(input);
    if (!check.ok) return showError(check.error);

    var newTags = M.newTagsInText(existing ? existing.notes : '', check.data.notes);
    var confirmStep = newTags.length
      ? BOLD.confirmAction({
          title: 'Notify tagged people?',
          effects: ['Send a Slack message to ' + newTags.map(function(t){ return '@' + t.name; }).join(', ') + ' linking to this partnership'],
          go: existing ? 'Save and notify' : 'Add and notify',
        })
      : Promise.resolve(true);

    confirmStep.then(function(ok){
      if (!ok) return;
      busy = true;
      var now = Date.now();
      var docData = Object.assign({}, check.data, {
        updatedBy: String(me.email || '').toLowerCase(),
        updatedAt: now,
      });
      var ref = existing ? db.collection('partnerships').doc(existing.id) : db.collection('partnerships').doc();
      if (!existing) docData.createdAt = now;
      return (existing ? ref.update(docData) : ref.set(docData))
        .then(function(){
          busy = false;
          editingId = null;
          render();
        })
        .catch(function(e){
          busy = false;
          console.error('[BOLD Partnerships] saving failed', e);
          showError(errText(e, 'Could not save the partnership. Check your permissions and try again.'));
        });
    });
  }

  function quickUpdateStatus(id, nextStatus){
    if (busy || !canEdit || !me) return;
    var p = (rows || []).filter(function(x){ return x.id === id; })[0];
    if (!p || M.normalizeStatus(p.status) === nextStatus) return;
    busy = true;
    db.collection('partnerships').doc(id).update({
      status: M.normalizeStatus(nextStatus),
      updatedBy: String(me.email || '').toLowerCase(),
      updatedAt: Date.now(),
    }).then(function(){ busy = false; }).catch(function(e){
      busy = false;
      console.error('[BOLD Partnerships] status update failed', e);
      render();
    });
  }

  function removePartnership(id){
    if (busy || !canEdit) return;
    var p = (rows || []).filter(function(x){ return x.id === id; })[0];
    if (!p) return;
    if (!confirm('Remove ' + p.name + ' from Partnerships?')) return;
    busy = true;
    db.collection('partnerships').doc(id).delete()
      .then(function(){ busy = false; if (editingId === id) editingId = null; })
      .catch(function(e){ busy = false; console.error('[BOLD Partnerships] delete failed', e); });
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

  /* ---------- delegated clicks & changes ---------- */
  addBtn.addEventListener('click', openNew);

  main.addEventListener('click', function(e){
    var editBtn = e.target.closest && e.target.closest('.pt-edit');
    if (editBtn && !editBtn.disabled) {
      editingId = editBtn.getAttribute('data-id');
      render();
      scrollToForm();
      return;
    }
    var remBtn = e.target.closest && e.target.closest('.pt-remove');
    if (remBtn && !remBtn.disabled) {
      removePartnership(remBtn.getAttribute('data-id'));
      return;
    }
    if (e.target.closest && e.target.closest('.pt-cancel')) {
      editingId = null;
      render();
      return;
    }
    if (e.target.closest && e.target.closest('.pt-save')) {
      var existing = editingId && editingId !== 'new'
        ? (rows || []).filter(function(x){ return x.id === editingId; })[0]
        : null;
      savePartnership(existing);
    }
  });

  main.addEventListener('change', function(e){
    var sel = e.target.closest && e.target.closest('.pt-quick-status');
    if (sel && !sel.disabled) quickUpdateStatus(sel.getAttribute('data-id'), sel.value);
  });

  /* ---------- initial hash & auth ---------- */
  var initialHash = (location.hash || '').slice(1);
  if (M.STATUS_META[initialHash]) setTab(initialHash);

  function startWatch(){
    if (unsub) { unsub(); unsub = null; }
    rows = null;
    render();
    unsub = db.collection('partnerships').onSnapshot(function(snap){
      rows = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      render();
      if (initialHash && !M.STATUS_META[initialHash] && initialHash !== 'new' && initialHash !== 'all') {
        var target = document.getElementById(initialHash);
        if (target) target.scrollIntoView({ block: 'center' });
        initialHash = '';
      }
    }, function(err){
      console.error('[BOLD Partnerships] loading failed', err);
      msg.hidden = false;
      msg.textContent = 'Could not load partnerships.';
      views.hidden = true;
    });
  }

  BOLD.onAccess(function(){
    canEdit = BOLD.can('partnerships', 'edit');
    if (!canEdit && editingId) editingId = null;
    if (canEdit && BOLD.takeLinkAction('new')) editingId = 'new';
    render();
  });

  BOLD.onUser(function(user){
    me = user;
    if (!user) {
      if (unsub) { unsub(); unsub = null; }
      rows = null; canEdit = false; editingId = null;
      msg.hidden = false; msg.textContent = 'Sign in to see partnerships.';
      views.hidden = true;
      return;
    }
    startWatch();
  });
})();
