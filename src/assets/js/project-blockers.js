// A project's Decision Blockers tab & banner (project.html#...&tab=blockers):
// Bottlenecks and decisions blocking the project; approving one spins out a change on BOLD.OS
// (draft GitHub PR built by Jude, linked board card, or site-branch proposal).
// Reads projectBlockers (filtered by projectId) and settings/blockers live via onSnapshot.
// Calls Cloud Function callable `projectBlocker` (europe-west2) for all state changes.
// Plain ES5 classic script, no bundler, no raw hex colours.
window.ProjectBlockers = (function(){
  var esc = BOLD.escapeHtml;
  var M = function(){ return window.BoldBlockersModel; };

  var root = document.createElement('div');
  root.className = 'pb';

  var ctx = null, pid = '', db = null;
  var blockers = [], loaded = false, loadError = '', unsub = null;
  var settings = null, settingsUnsub = null;
  var filter = 'open';        // 'open' | 'approved' | 'all'
  var formOpen = false;
  var busyId = '', formBusy = false, formError = '', notice = '', listError = '';
  var scrolledFor = '';
  var draft = emptyDraft();
  var decisions = {};         // { [blockerId]: { note, outputMode } }

  function emptyDraft(){
    return { title: '', kind: 'code', summary: '', proposedFix: '', targetPage: '', approverEmail: '', sourceCardId: '' };
  }
  function lower(s){ return String(s || '').trim().toLowerCase(); }
  function meEmail(){ var m = ctx && ctx.me ? ctx.me() : null; return lower(m && m.email); }
  function canRaise(){ return !!(window.BOLD && BOLD.can('projects', 'edit')); }
  function safeSettings(){ return M() ? M().normalizeSettings(settings) : { triggers: {}, approverMode: 'scope', outputMode: 'auto' }; }
  function call(){ return firebase.app().functions('europe-west2').httpsCallable('projectBlocker'); }

  // Stay on the current origin/preview/localhost (mirrors project-work.js href()).
  function href(u){
    var path = String(u || '').replace(/^https:\/\/(?:bold-lab-ai\.github\.io\/bold-os|os\.bold-lab\.ai)\//, './');
    if (/^\.\/pr-\d+\//.test(path) && /\/pr-\d+\//.test(location.pathname)) return '../' + path.slice(2);
    return path;
  }

  function safeUrl(u){
    var s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^(?:\.\/|\.\.\/|[a-z0-9_.-]+\.html)/i.test(s)) return s;
    return '';
  }

  function fmtDate(ms){
    return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }

  function mdHtml(text){
    if (!text) return '';
    return window.BoldMarkdown ? BoldMarkdown.render(String(text), { breaks: true }) : '<p>' + esc(text) + '</p>';
  }

  var SOURCE_LABELS = {
    card: 'From board card',
    board_card: 'From board card',
    board_label: 'From board card',
    board: 'From board card',
    stalled: 'Stalled board card',
    stalled_card: 'Stalled board card',
    jude: 'Spotted by Jude',
    conversation: 'Spotted by Jude',
    conversations: 'Spotted by Jude',
    slack: 'From Slack /blocker',
    slash: 'From Slack /blocker',
    agent: 'By agent',
    manual: 'Raised here',
    page: 'Raised here'
  };
  function sourceLabel(b){
    var src = b && b.source;
    var how = typeof src === 'string' ? src : (src && src.how ? String(src.how) : '');
    if (!how) return '';
    var k = lower(how);
    return SOURCE_LABELS[k] || how;
  }

  var STATUS_LABELS = {
    open: 'Open',
    approved: 'Approved',
    resolved: 'Resolved',
    declined: 'Declined',
    withdrawn: 'Withdrawn'
  };

  function sortBlockers(list){
    return list.slice().sort(function(a, b){
      var ao = a.status === 'open' ? 0 : 1;
      var bo = b.status === 'open' ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return (Number(b.at) || 0) - (Number(a.at) || 0);
    });
  }

  function targetId(){
    var m = /[#&]blocker=([^&]+)/.exec(location.hash);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function openList(){
    return blockers.filter(function(b){ return b.status === 'open'; });
  }
  function openCount(){
    return openList().length;
  }

  function rosterPeople(){
    var seen = {}, out = [];
    function add(email, name){
      var e = lower(email);
      if (!e || seen[e]) return;
      seen[e] = true;
      var p = (typeof personByEmail === 'function') ? personByEmail(e) : null;
      out.push({ email: e, name: name || (p && p.name) || e });
    }
    var members = ctx && ctx.members ? ctx.members() : [];
    members.forEach(function(e){ add(e, ''); });
    if (window.state && Array.isArray(window.state.people)) {
      window.state.people.forEach(function(p){ if (p && p.email) add(p.email, p.name || ''); });
    }
    return out.sort(function(a, b){ return a.name.localeCompare(b.name); });
  }

  function isTypingInside(){
    var ae = document.activeElement;
    if (!ae || !root.contains(ae)) return false;
    var tag = String(ae.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select';
  }

  function captureInputs(){
    var form = root.querySelector('.pb-form');
    if (form) {
      var val = function(sel){ var x = form.querySelector(sel); return x ? x.value : ''; };
      draft.title = val('.pb-f-title');
      draft.kind = val('.pb-f-kind') || draft.kind;
      draft.summary = val('.pb-f-summary');
      draft.proposedFix = val('.pb-f-fix');
      var tp = form.querySelector('.pb-f-target');
      if (tp) draft.targetPage = tp.value;
      var ap = form.querySelector('.pb-f-approver');
      if (ap) draft.approverEmail = ap.value;
    }
    Array.prototype.forEach.call(root.querySelectorAll('.pb-decide[data-id]'), function(box){
      var id = box.getAttribute('data-id');
      var d = decisions[id] = decisions[id] || {};
      var note = box.querySelector('.pb-d-note');
      var mode = box.querySelector('.pb-d-mode');
      if (note) d.note = note.value;
      if (mode) d.outputMode = mode.value;
    });
  }

  function start(c){
    if (!c || !c.db || !c.pid) return;
    ctx = c;
    db = c.db;
    if (pid === c.pid) return;
    stop();
    ctx = c;
    db = c.db;
    pid = c.pid;
    blockers = []; loaded = false; loadError = ''; formOpen = false;
    draft = emptyDraft(); decisions = {}; formError = ''; notice = ''; listError = ''; scrolledFor = '';

    unsub = db.collection('projectBlockers').where('projectId', '==', pid).onSnapshot(function(snap){
      blockers = sortBlockers(snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }));
      loaded = true;
      loadError = '';
      // Ensure live updates refresh the banner/tab count and list without clobbering active typing.
      if (!isTypingInside()) draw();
      if (ctx && ctx.redraw) ctx.redraw();
    }, function(err){
      console.error('[BOLD Lab] loading project blockers failed', err);
      loaded = true;
      loadError = err && err.code === 'permission-denied' ? 'You don’t have access to this project’s blockers.' : 'Couldn’t load blockers — reload to try again.';
      draw();
      if (ctx && ctx.redraw) ctx.redraw();
    });

    settingsUnsub = db.collection('settings').doc('blockers').onSnapshot(function(snap){
      settings = snap.exists ? snap.data() : null;
      if (!isTypingInside()) draw();
    }, function(){
      // Non-staff members may not read settings/*; fall back cleanly to model defaults.
      settings = null;
      if (!isTypingInside()) draw();
    });
  }

  function stop(){
    if (unsub) { unsub(); unsub = null; }
    if (settingsUnsub) { settingsUnsub(); settingsUnsub = null; }
    pid = '';
    blockers = [];
    loaded = false;
    loadError = '';
    settings = null;
  }

  function bannerHtml(c){
    if (c) start(c);
    var open = openList();
    if (!open.length) return '';
    var first = open[0];
    var msg = open.length === 1
      ? '1 decision blocker waiting for approval: ' + (first.title || 'Untitled blocker')
      : open.length + ' decision blockers waiting for approval';
    var raiseOff = canRaise() ? '' : ' disabled title="' + esc(BOLD.cannotReason('projects', 'edit')) + '"';
    return '<div class="pb-banner" role="status">' +
      '<p class="pb-banner-text"><strong>' + esc(msg) + '</strong></p>' +
      '<div class="pb-banner-actions">' +
        '<button type="button" class="btn-box is-primary pb-banner-review" data-id="' + esc(first.id) + '">Review &amp; approve</button>' +
        '<button type="button" class="btn-text pb-banner-raise"' + raiseOff + '>+ Raise blocker</button>' +
      '</div></div>';
  }

  function openFromCard(card){
    if (!card || !ctx) return;
    if (!canRaise()) return;
    draft = emptyDraft();
    draft.title = String(card.title || '').slice(0, 200);
    draft.summary = String(card.notes || '');
    draft.sourceCardId = String(card.id || '');
    draft.kind = 'code';
    formOpen = true;
    formError = '';
    notice = '';
    if (ctx.setTab) ctx.setTab('blockers');
    else draw();
    setTimeout(function(){
      var t = root.querySelector('.pb-f-title');
      if (t) t.focus();
    }, 60);
  }

  function focusBlocker(id){
    if (!id) return;
    if (ctx && ctx.setTab) {
      var hash = location.hash.replace(/&(tab|card|item|post|msg|blocker)=[^&]*/g, '') + '&tab=blockers&blocker=' + encodeURIComponent(id);
      try { history.replaceState(null, '', location.pathname + location.search + hash); } catch (e){}
      filter = 'all';
      scrolledFor = '';
      ctx.setTab('blockers');
      // If already on the blockers tab, setTab won't redraw.
      draw();
      scrollToTarget();
    }
  }

  function scrollToTarget(){
    var id = targetId();
    if (!id || scrolledFor === id) return;
    var cardEl = root.querySelector('#pb-' + (window.CSS && CSS.escape ? CSS.escape(id) : id.replace(/[^a-zA-Z0-9_-]/g, '')));
    if (cardEl) {
      scrolledFor = id;
      cardEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function outputBoxHtml(b){
    var out = b.output;
    if (!out || (b.status !== 'approved' && b.status !== 'resolved')) return '';
    var links = [];
    if (out.prUrl && safeUrl(out.prUrl)) {
      links.push('<li><strong>Draft GitHub PR:</strong> <a href="' + esc(href(out.prUrl)) + '" target="_blank" rel="noopener">' +
        (out.prNumber ? '#' + esc(String(out.prNumber)) : 'Open PR') + ' on bold-os</a></li>');
    }
    if (out.osCardUrl && safeUrl(out.osCardUrl)) {
      links.push('<li><strong>BOLD.OS Board Card:</strong> <a href="' + esc(href(out.osCardUrl)) + '">' +
        (out.osCardNum ? '#' + esc(String(out.osCardNum)) : 'Open card') + '</a></li>');
    }
    if (out.proposalUrl && safeUrl(out.proposalUrl)) {
      links.push('<li><strong>BOLD.OS Site Proposal:</strong> <a href="' + esc(href(out.proposalUrl)) + '">Open proposal</a></li>');
    }
    var statusNote = '';
    if (out.mode === 'github_pr' && out.buildStarted && !out.prUrl) {
      statusNote = '<p class="pb-output-note">Jude is building a draft pull request in the card’s conversation.</p>';
    }
    if (out.buildError) {
      statusNote += '<p class="pb-output-error">' + esc(out.buildError) + '</p>';
    }
    if (!links.length && !statusNote) return '';
    return '<div class="pb-output"><h4 class="pb-subh">Spun out on BOLD.OS</h4>' +
      (links.length ? '<ul class="pb-output-links">' + links.join('') + '</ul>' : '') +
      statusNote + '</div>';
  }

  function formHtml(){
    var s = safeSettings();
    var m = M();
    var kinds = m ? m.KINDS : [['code', 'Platform or code'], ['policy', 'Policy or guide'], ['resource', 'Compute or access'], ['other', 'Decision']];
    var people = rosterPeople();
    var showTarget = draft.kind === 'policy';
    var approverLabel = s.approverMode === 'named' ? 'Approver' : 'Named approver (optional)';
    return '<form class="pb-form event-form" novalidate data-draft-scope="blocker-new:' + esc(pid) + '">' +
      '<h3 class="pb-form-title">Raise a decision blocker</h3>' +
      (draft.sourceCardId ? '<p class="detail-muted pb-form-hint">Linked from a board card.</p>' : '') +
      '<label>Title<input type="text" class="pb-f-title" maxlength="200" required value="' + esc(draft.title) + '" placeholder="Short summary of what is blocked"></label>' +
      '<label>Kind<select class="pb-f-kind">' + kinds.map(function(k){
        return '<option value="' + esc(k[0]) + '"' + (draft.kind === k[0] ? ' selected' : '') + '>' + esc(k[1]) + '</option>';
      }).join('') + '</select></label>' +
      (showTarget ? '<label>Target page<input type="text" class="pb-f-target" maxlength="200" value="' + esc(draft.targetPage) + '" placeholder="guides/… or handbook/boldiquette"></label>' : '') +
      '<label>What is blocked &amp; decision needed<textarea class="md-field pb-f-summary" rows="3" maxlength="6000" placeholder="Context, impact, and the decision needed">' + esc(draft.summary) + '</textarea></label>' +
      '<label>Proposed fix on BOLD.OS<textarea class="md-field pb-f-fix" rows="3" maxlength="6000" placeholder="What change on BOLD.OS would unblock this project?">' + esc(draft.proposedFix) + '</textarea></label>' +
      '<label>' + esc(approverLabel) + '<select class="pb-f-approver"><option value="">Route automatically</option>' + people.map(function(p){
        return '<option value="' + esc(p.email) + '"' + (lower(draft.approverEmail) === p.email ? ' selected' : '') + '>' + esc(p.name) + '</option>';
      }).join('') + '</select></label>' +
      (formError ? '<p class="field-error" role="alert">' + esc(formError) + '</p>' : '') +
      '<div class="stage-fields-actions">' +
        '<button type="submit" class="btn-box is-primary pb-f-submit"' + (formBusy ? ' disabled' : '') + '>' + (formBusy ? 'Raising…' : 'Raise blocker') + '</button>' +
        '<button type="button" class="btn pb-f-cancel"' + (formBusy ? ' disabled' : '') + '>Cancel</button>' +
      '</div></form>';
  }

  function decideHtml(b){
    var s = safeSettings();
    var m = M();
    var me = meEmail();
    var actor = {
      email: me,
      fullWrite: !!(ctx && ctx.fullWrite && ctx.fullWrite()),
      isLead: !!(ctx && ctx.isLead && ctx.isLead()),
      isPageOwner: false
    };
    var isRaiser = !!me && me === lower(b.by && b.by.email);
    var busy = busyId === b.id;

    if (b.status === 'approved') {
      var canResolve = actor.fullWrite || actor.isLead || isRaiser;
      var resWhy = canResolve ? '' : 'Only the raiser, project leads, supervisors, PIs or admins can mark this resolved.';
      return '<div class="pb-decide" data-id="' + esc(b.id) + '">' +
        '<div class="pb-decide-actions">' +
          '<button type="button" class="btn-box pb-resolve" data-id="' + esc(b.id) + '"' + (busy || !canResolve ? ' disabled' : '') + (resWhy ? ' title="' + esc(resWhy) + '"' : '') + '>' + (busy ? 'Saving…' : 'Mark resolved') + '</button>' +
        '</div></div>';
    }

    if (b.status !== 'open') return '';

    var perm = m ? m.canApprove(b, actor, s) : { ok: false, reason: 'Blocker model unavailable.' };
    var canW = m ? m.canWithdraw(b, me, actor.fullWrite, actor.isLead) : false;
    var wWhy = canW ? '' : 'Only whoever raised it, project leads, supervisors, PIs or admins can withdraw this blocker.';

    var saved = decisions[b.id] || {};
    var chosen = m ? m.resolvedOutput(b, s, saved.outputMode) : 'github_pr';
    var concreteModes = m ? m.OUTPUT_MODES.filter(function(o){ return o[0] !== 'auto'; }) : [
      ['github_pr', 'Draft GitHub PR on bold-os (built by Jude)'],
      ['board_card', 'Card on BOLD.OS’s board first'],
      ['site_proposal', 'BOLD.OS site-branch proposal']
    ];
    var modeLocked = s.outputMode !== 'auto';
    var modeDisabled = busy || !perm.ok || modeLocked;
    var modeTitle = !perm.ok ? perm.reason : (modeLocked ? 'Fixed by Settings › Blockers policy' : '');

    return '<div class="pb-decide" data-id="' + esc(b.id) + '">' +
      '<label class="pb-d-field">Spin out on BOLD.OS<select class="pb-d-mode"' + (modeDisabled ? ' disabled' : '') + (modeTitle ? ' title="' + esc(modeTitle) + '"' : '') + '>' +
        concreteModes.map(function(o){
          return '<option value="' + esc(o[0]) + '"' + (chosen === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
        }).join('') +
      '</select></label>' +
      '<label class="pb-d-field">Decision note<textarea class="md-field pb-d-note" rows="2" maxlength="4000" placeholder="Direction for Jude or whoever builds the fix (optional)"' + (busy || !perm.ok ? ' disabled' : '') + '>' + esc(saved.note || '') + '</textarea></label>' +
      '<div class="pb-decide-actions">' +
        '<button type="button" class="btn-box is-primary pb-approve" data-id="' + esc(b.id) + '"' + (busy || !perm.ok ? ' disabled' : '') + (!perm.ok ? ' title="' + esc(perm.reason) + '"' : '') + '>' + (busy ? 'Working…' : 'Approve &amp; spin out on BOLD.OS') + '</button>' +
        '<button type="button" class="btn-box pb-decline" data-id="' + esc(b.id) + '"' + (busy || !perm.ok ? ' disabled' : '') + (!perm.ok ? ' title="' + esc(perm.reason) + '"' : '') + '>Decline</button>' +
        '<button type="button" class="btn-text pb-withdraw" data-id="' + esc(b.id) + '"' + (busy || !canW ? ' disabled' : '') + (wWhy ? ' title="' + esc(wWhy) + '"' : '') + '>Withdraw</button>' +
      '</div></div>';
  }

  function cardHtml(b){
    var m = M();
    var target = targetId();
    var isTarget = !!target && b.id === target;
    var st = b.status || 'open';
    var stLabel = STATUS_LABELS[st] || st;
    var kindLabel = m ? m.kindLabel(b.kind) : (b.kind || 'Decision');
    var src = sourceLabel(b);
    var authorName = (b.by && (b.by.name || b.by.email)) || 'Someone';
    var agentTag = (window.BOLD && BOLD.agents && BOLD.agents.tagHtml) ? BOLD.agents.tagHtml(b) : '';
    var num = b.num ? '#' + b.num : '';

    var meta = [];
    if (b.approverName || b.approverEmail) meta.push('Approver: ' + esc(b.approverName || b.approverEmail));
    if (b.targetPage) meta.push('Page: <code>' + esc(b.targetPage) + '</code>');
    var decidedName = b.decidedByName || (b.decidedBy && typeof b.decidedBy === 'object' ? (b.decidedBy.name || b.decidedBy.email) : b.decidedBy);
    if (decidedName) meta.push('Decided by ' + esc(decidedName) + (b.decidedAt ? ' · ' + esc(fmtDate(b.decidedAt)) : ''));

    return '<article class="pb-card is-' + esc(st) + (isTarget ? ' is-target' : '') + '" id="pb-' + esc(b.id) + '" data-id="' + esc(b.id) + '">' +
      '<div class="pb-badges">' +
        '<span class="badge pb-status pb-status-' + esc(st) + '">' + esc(stLabel) + '</span>' +
        '<span class="badge pb-kind">' + esc(kindLabel) + '</span>' +
        (num ? '<span class="badge pb-num">' + esc(num) + '</span>' : '') +
        (src ? '<span class="pb-source">' + esc(src) + '</span>' : '') +
        '<span class="pb-author">' + esc(authorName) + agentTag + (b.at ? ' · ' + esc(fmtDate(b.at)) : '') + '</span>' +
      '</div>' +
      '<h3 class="pb-title">' + esc(b.title || 'Untitled blocker') + '</h3>' +
      (meta.length ? '<p class="pb-meta">' + meta.join(' · ') + '</p>' : '') +
      (b.summary ? '<div class="pb-section"><h4 class="pb-subh">What is blocked</h4><div class="md-desc pb-md">' + mdHtml(b.summary) + '</div></div>' : '') +
      (b.proposedFix ? '<div class="pb-section"><h4 class="pb-subh">Proposed fix on BOLD.OS</h4><div class="md-desc pb-md">' + mdHtml(b.proposedFix) + '</div></div>' : '') +
      (b.decisionNote && b.status !== 'open' ? '<div class="pb-section"><h4 class="pb-subh">Decision note</h4><div class="md-desc pb-md">' + mdHtml(b.decisionNote) + '</div></div>' : '') +
      outputBoxHtml(b) +
      decideHtml(b) +
      '</article>';
  }

  function filteredList(){
    if (filter === 'open') return blockers.filter(function(b){ return b.status === 'open'; });
    if (filter === 'approved') return blockers.filter(function(b){ return b.status === 'approved' || b.status === 'resolved'; });
    return blockers;
  }

  function draw(){
    if (!ctx) return;
    captureInputs();

    var openN = openCount();
    var approvedN = blockers.filter(function(b){ return b.status === 'approved' || b.status === 'resolved'; }).length;
    var allN = blockers.length;
    var list = filteredList();
    var raiseOff = canRaise() ? '' : ' disabled title="' + esc(BOLD.cannotReason('projects', 'edit')) + '"';
    var full = !!(ctx.fullWrite && ctx.fullWrite());

    var head = '<div class="pb-head">' +
      '<div class="pb-head-text"><p class="pb-desc">Bottlenecks and decisions blocking this project. Approving one spins out a change on BOLD.OS to fix it.</p>' +
        (full ? '<a class="pb-policy-link" href="settings.html#blockers">Policy settings</a>' : '') +
      '</div>' +
      '<div class="pb-head-actions">' +
        '<div class="pb-filters" role="group" aria-label="Filter blockers">' +
          '<button type="button" class="pb-filter' + (filter === 'open' ? ' is-on' : '') + '" data-filter="open" aria-pressed="' + (filter === 'open') + '">Open' + (openN ? ' (' + openN + ')' : '') + '</button>' +
          '<button type="button" class="pb-filter' + (filter === 'approved' ? ' is-on' : '') + '" data-filter="approved" aria-pressed="' + (filter === 'approved') + '">Approved' + (approvedN ? ' (' + approvedN + ')' : '') + '</button>' +
          '<button type="button" class="pb-filter' + (filter === 'all' ? ' is-on' : '') + '" data-filter="all" aria-pressed="' + (filter === 'all') + '">All' + (allN ? ' (' + allN + ')' : '') + '</button>' +
        '</div>' +
        '<button type="button" class="btn-box is-primary pb-new-btn"' + raiseOff + '>' + (formOpen ? 'Close form' : '+ Raise blocker') + '</button>' +
      '</div></div>';

    var body = '';
    if (notice) body += '<p class="pb-notice" role="status">' + esc(notice) + '</p>';
    if (listError) body += '<p class="field-error" role="alert">' + esc(listError) + '</p>';
    if (formOpen) body += formHtml();

    if (loadError) {
      body += '<p class="detail-muted pb-empty">' + esc(loadError) + '</p>';
    } else if (!loaded) {
      body += '<p class="detail-muted pb-empty">Loading blockers&hellip;</p>';
    } else if (!list.length) {
      var emptyMsg = filter === 'open' ? 'No open blockers right now.'
        : filter === 'approved' ? 'No approved blockers yet.'
        : 'No blockers raised on this project yet.';
      body += '<p class="detail-muted pb-empty">' + emptyMsg + '</p>';
    } else {
      body += '<div class="pb-list">' + list.map(cardHtml).join('') + '</div>';
    }

    root.innerHTML = head + body;
    scrollToTarget();
  }

  function mount(mountEl, c){
    if (!mountEl || !c) return;
    start(c);
    if (targetId() && filter === 'open') {
      var found = blockers.filter(function(b){ return b.id === targetId(); })[0];
      if (!found || found.status !== 'open') filter = 'all';
    }
    if (root.parentNode !== mountEl) mountEl.appendChild(root);
    if (!isTypingInside()) draw();
  }

  function findBlocker(id){
    return blockers.filter(function(b){ return b.id === id; })[0] || null;
  }

  function submitRaise(form){
    if (formBusy || !canRaise()) return;
    captureInputs();
    var title = String(draft.title || '').trim();
    if (!title) { formError = 'Give the blocker a title.'; draw(); var t = root.querySelector('.pb-f-title'); if (t) t.focus(); return; }
    formError = '';

    var w = (ctx && ctx.ws && ctx.ws()) || {};
    var ch = String(w.slackChannel || '').replace(/^#/, '');
    var hasChannel = !!ch && (!Array.isArray(w.skipped) || w.skipped.indexOf('channel') < 0);
    var effects = ['Notify the approver in their BOLD.OS Inbox and To do list'];
    if (hasChannel) effects.push({ key: 'channel', text: 'Post it in #' + ch + ' on Slack' });

    BOLD.confirmAction({
      title: 'Raise “' + title + '”?',
      go: 'Raise blocker',
      effects: effects
    }).then(function(ok){
      if (!ok) return;
      formBusy = true; notice = ''; draw();
      var payload = {
        action: 'raise',
        projectId: pid,
        title: title.slice(0, 200),
        summary: String(draft.summary || '').trim(),
        proposedFix: String(draft.proposedFix || '').trim(),
        kind: draft.kind || 'code',
        targetPage: draft.kind === 'policy' ? String(draft.targetPage || '').trim() : '',
        approverEmail: String(draft.approverEmail || '').trim(),
        sourceCardId: String(draft.sourceCardId || ''),
        skipChannel: !!(ok.skip && ok.skip.channel)
      };
      call()(payload).then(function(r){
        formBusy = false;
        formOpen = false;
        draft = emptyDraft();
        var num = r && r.data && r.data.num ? ' #' + r.data.num : '';
        notice = 'Blocker' + num + ' raised.';
        filter = 'open';
        draw();
      }).catch(function(err){
        console.error('[BOLD Lab] raising blocker failed', err);
        formBusy = false;
        formError = (err && err.message) || 'Couldn’t raise the blocker — try again.';
        draw();
      });
    });
  }

  function approveEffects(mode){
    if (mode === 'board_card') {
      return [
        'Add a linked card to BOLD.OS’s board',
        { key: 'channel', text: 'Post it in #proj-bold-os on Slack, for everyone in the channel' },
        'Tell whoever raised the blocker that it was approved'
      ];
    }
    if (mode === 'site_proposal') {
      return [
        'Open a draft site-branch proposal on BOLD.OS (proposal.html)',
        'Tell whoever raised the blocker that it was approved'
      ];
    }
    return [
      'Add a linked card to BOLD.OS’s board',
      { key: 'channel', text: 'Post it in #proj-bold-os on Slack, for everyone in the channel' },
      'Have Jude build it in the card’s conversation and open a draft pull request on GitHub (bold-lab-ai/bold-os), which anyone in the world can read',
      'Tell whoever raised the blocker that it was approved'
    ];
  }

  function doApprove(id){
    var b = findBlocker(id);
    if (!b || busyId) return;
    captureInputs();
    var m = M(), s = safeSettings();
    var d = decisions[id] || {};
    var mode = m ? m.resolvedOutput(b, s, d.outputMode) : (d.outputMode || 'github_pr');
    var note = String(d.note || '').trim();

    BOLD.confirmAlways({
      title: 'Approve “' + (b.title || 'blocker') + '”?',
      go: 'Approve & spin out',
      effects: approveEffects(mode)
    }).then(function(ok){
      if (!ok) return;
      busyId = id; listError = ''; notice = ''; draw();
      call()({
        action: 'approve',
        id: id,
        decisionNote: note,
        outputMode: mode,
        targetPage: b.targetPage || '',
        skipChannel: !!(ok.skip && ok.skip.channel)
      }).then(function(){
        busyId = '';
        delete decisions[id];
        notice = 'Blocker approved and spun out on BOLD.OS.';
        draw();
      }).catch(function(err){
        console.error('[BOLD Lab] approving blocker failed', err);
        busyId = '';
        listError = (err && err.message) || 'Couldn’t approve the blocker — try again.';
        draw();
      });
    });
  }

  function doDecline(id){
    var b = findBlocker(id);
    if (!b || busyId) return;
    captureInputs();
    var note = String((decisions[id] || {}).note || '').trim();
    BOLD.confirmAction({
      title: 'Decline “' + (b.title || 'blocker') + '”?',
      go: 'Decline',
      effects: ['Mark it declined and notify whoever raised it in their BOLD.OS Inbox']
    }).then(function(ok){
      if (!ok) return;
      busyId = id; listError = ''; notice = ''; draw();
      call()({ action: 'decline', id: id, decisionNote: note }).then(function(){
        busyId = '';
        delete decisions[id];
        notice = 'Blocker declined.';
        draw();
      }).catch(function(err){
        console.error('[BOLD Lab] declining blocker failed', err);
        busyId = '';
        listError = (err && err.message) || 'Couldn’t decline the blocker — try again.';
        draw();
      });
    });
  }

  function doWithdraw(id){
    var b = findBlocker(id);
    if (!b || busyId) return;
    BOLD.confirmAction({
      title: 'Withdraw “' + (b.title || 'blocker') + '”?',
      go: 'Withdraw',
      effects: ['Mark it withdrawn and remove it from approvers’ To do lists']
    }).then(function(ok){
      if (!ok) return;
      busyId = id; listError = ''; notice = ''; draw();
      call()({ action: 'withdraw', id: id }).then(function(){
        busyId = '';
        delete decisions[id];
        notice = 'Blocker withdrawn.';
        draw();
      }).catch(function(err){
        console.error('[BOLD Lab] withdrawing blocker failed', err);
        busyId = '';
        listError = (err && err.message) || 'Couldn’t withdraw the blocker — try again.';
        draw();
      });
    });
  }

  function doResolve(id){
    var b = findBlocker(id);
    if (!b || busyId) return;
    BOLD.confirmAction({
      title: 'Mark “' + (b.title || 'blocker') + '” resolved?',
      go: 'Mark resolved',
      effects: ['Mark it resolved and notify whoever raised it in their BOLD.OS Inbox']
    }).then(function(ok){
      if (!ok) return;
      busyId = id; listError = ''; notice = ''; draw();
      call()({ action: 'resolve', id: id, decisionNote: '' }).then(function(){
        busyId = '';
        notice = 'Blocker marked resolved.';
        draw();
      }).catch(function(err){
        console.error('[BOLD Lab] resolving blocker failed', err);
        busyId = '';
        listError = (err && err.message) || 'Couldn’t mark the blocker resolved — try again.';
        draw();
      });
    });
  }

  // Events inside the Blockers tab root.
  root.addEventListener('change', function(e){
    if (e.target.classList.contains('pb-f-kind')) {
      captureInputs();
      draft.kind = e.target.value;
      draw();
    } else if (e.target.classList.contains('pb-d-mode')) {
      var box = e.target.closest('.pb-decide[data-id]');
      if (box) {
        var id = box.getAttribute('data-id');
        decisions[id] = decisions[id] || {};
        decisions[id].outputMode = e.target.value;
      }
    }
  });

  root.addEventListener('submit', function(e){
    var form = e.target.closest('.pb-form');
    if (form) {
      e.preventDefault();
      submitRaise(form);
    }
  });

  root.addEventListener('click', function(e){
    var btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    if (btn.classList.contains('pb-filter')) {
      filter = btn.getAttribute('data-filter') || 'open';
      draw();
      return;
    }
    if (btn.classList.contains('pb-new-btn')) {
      if (!canRaise()) return;
      formOpen = !formOpen;
      formError = '';
      notice = '';
      draw();
      if (formOpen) {
        var t = root.querySelector('.pb-f-title');
        if (t) t.focus();
      }
      return;
    }
    if (btn.classList.contains('pb-f-cancel')) {
      formOpen = false;
      formError = '';
      draft = emptyDraft();
      draw();
      return;
    }
    var id = btn.getAttribute('data-id');
    if (btn.classList.contains('pb-approve')) doApprove(id);
    else if (btn.classList.contains('pb-decline')) doDecline(id);
    else if (btn.classList.contains('pb-withdraw')) doWithdraw(id);
    else if (btn.classList.contains('pb-resolve')) doResolve(id);
  });

  // Delegated banner clicks (banner sits outside `root`, above `.tabs`).
  document.addEventListener('click', function(e){
    var rev = e.target.closest && e.target.closest('.pb-banner-review');
    if (rev && ctx) {
      focusBlocker(rev.getAttribute('data-id'));
      return;
    }
    var raise = e.target.closest && e.target.closest('.pb-banner-raise');
    if (raise && !raise.disabled && ctx) {
      formOpen = true;
      formError = '';
      notice = '';
      if (ctx.setTab) ctx.setTab('blockers');
      draw();
      setTimeout(function(){
        var t = root.querySelector('.pb-f-title');
        if (t) t.focus();
      }, 60);
    }
  });

  return {
    start: start,
    stop: stop,
    mount: mount,
    openCount: openCount,
    bannerHtml: bannerHtml,
    openFromCard: openFromCard,
    focusBlocker: focusBlocker
  };
})();
