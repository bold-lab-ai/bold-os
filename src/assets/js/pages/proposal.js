// A proposed change's own page (proposal.html?b=<id>; #324, 2026-11-11), as a pull request on GitHub: a branch of
// the site (branches/<id>, functions/branches.js) and its part of each page it changes (<page>/proposals/<id>).
// On the left of every tab the pages it edits, on the right its details (who it's by, its reviewer, its dates, what
// decides it). Its title and description (whoever has committed to it, or a PI or admin, edits them), who opened it and who has
// committed to it, and three tabs: Conversation (its description, its commits and what became of it, then its
// conversation: talk.js), Commits (each, by day, with what it changed) and Changes (the pages it edits on the left, and
// each as it would leave it, against main, which folds, and is marked as seen, and where it stands: behind main, in conflict). View site puts this tab on it (bold.js
// BOLD.setBranch), where every page shows it and what you change is committed to it. Accept and Decline: anyone
// BOLD-internal who hasn't committed to it (a PI or admin for the BOLDiquette) (decideBranch: all its pages together); Withdraw: whoever opened it, or a PI or admin.
(function(){
  var root = document.getElementById('proposal');
  if (!root || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, P = window.BoldProposals, md = BoldMarkdown.render;
  var id = new URLSearchParams(location.search).get('b') || '';
  var db = null;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var call = function(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name)(data); };
  if (!/^[A-Za-z0-9]{1,40}$/.test(id)) { root.innerHTML = '<div class="hero"><h1>Not found</h1><p class="hero-note">That isn’t a proposed change’s address.</p></div>'; return; }

  var me = null, b = null, loaded = false, error = '', num = 0, tab = 'conversation', editing = false, busy = false, notice = '';
  var pages = {}, props = {}, unsubs = [], open = {}, shut = {}, seen = {}, talk = null;
  var TABS = [['conversation', 'Conversation'], ['commits', 'Commits'], ['changes', 'Changes']];
  var SKILL = { title: 'Title', description: 'Description', body: 'Instructions (SKILL.md)', files: 'File' };
  var TOOL = { title: 'Title', description: 'Description', acting: 'Acts', input: 'Inputs', code: 'Code' };
  var STATE = { behind: 'Main has changed since: accepting it merges the two, as shown.', conflict: 'Main has changed in the same lines since: it can’t be accepted until it’s rebased on main.', gone: 'A part it changes has since been removed from main.' };

  // A page it changes, by name and address.
  function pageName(p){
    var d = pages[p], c = p.split('/')[0], s = p.slice(c.length + 1), q = props[p];
    var t = (d && d.title) || (q && q.after && q.after.title) || s;
    return c === 'handbook' ? 'BOLDiquette' : c === 'guides' ? t : c === 'skills' ? (BoldPrompts.of(s) ? 'Prompt: ' + BoldPrompts.of(s).title : 'Skill: ' + t) : BoldCollections.of(c) ? t : 'Tool: ' + t;
  }
  var isWhole = function(p){ return !/^(handbook|guides)\//.test(p); };
  // An item of a list (collections.js), by its fields.
  function listContent(def, d){
    var o = {}, put = function(k, v){ o[k] = v === undefined || v === null ? '' : String(v); };
    d = d || {};
    put('Title', d.title); put('Description', d.description);
    def.fields.forEach(function(f){ put(f.label, f.type === 'check' ? (d[f.key] ? 'Yes' : 'No') : d[f.key]); });
    return o;
  }
  function wholeContent(p, d){
    var l = BoldCollections.of(p.split('/')[0]);
    if (l) return listContent(l.def, d);
    var o = {}, f = /^skills\//.test(p) ? SKILL : TOOL;
    Object.keys(f).forEach(function(k){ var v = (d || {})[k]; o[f[k]] = v === undefined ? (k === 'files' ? [] : k === 'acting' ? 'No' : '') : k === 'acting' ? (v ? 'Yes' : 'No') : v; });
    return o;
  }
  // Page p as main has it, and as this branch would leave it.
  function mainOf(p){ return pages[p] || {}; }
  function afterOf(p){
    var q = props[p];
    if (!q) return mainOf(p);
    if (isWhole(p)) return q.kind === 'delete' ? null : Object.assign({}, mainOf(p), q.after || {});
    return P.after(mainOf(p), q);
  }
  function stateOf(p){
    var q = props[p];
    if (!q || isWhole(p)) return 'current';
    try { return P.stateOf(mainOf(p), q); } catch (e){ return 'current'; }
  }

  // Every commit, oldest first: { page, c (the change), by, at, n (its place on its page) }.
  function commits(){
    var out = [];
    (b.pages || []).forEach(function(p){
      var q = props[p];
      if (!q) return;
      var list = isWhole(p) ? (q.commits || [{ kind: q.kind, after: q.after, note: q.note, by: q.by, at: q.at }]) : q.kind === 'batch' ? q.changes || [] : [q];
      list.forEach(function(c, n){ out.push({ page: p, c: c, by: c.by || q.by || {}, at: c.at || q.at || 0, n: n }); });
    });
    return out.sort(function(a, z){ return a.at - z.at || a.n - z.n; });
  }
  // What one commit changed: on a page of parts, that change on the page as the commits before it left it;
  // on a skill or tool, it against the one before it.
  function commitDiff(x){
    var p = x.page, q = props[p];
    if (isWhole(p)) {
      var list = q.commits || [], prev = x.n ? list[x.n - 1].after : (q.before || mainOf(p));
      if (x.c.kind === 'delete') return '<p class="hist-note">Removes it.</p>';
      return BoldHistory.changesHtml(wholeContent(p, prev), wholeContent(p, Object.assign({}, prev, x.c.after)), {});
    }
    var cur = mainOf(p);
    (q.changes || []).slice(0, x.n).forEach(function(c){ try { cur = P.after(cur, c); } catch (e){} });
    return P.diffHtml(x.c, cur);
  }
  function label(x){ return isWhole(x.page) ? ({ new: 'New', delete: 'Remove it', skill: 'Change', tool: 'Change', item: 'Change' }[x.c.kind] || 'Change') : P.changeLabel(x.c, mainOf(x.page)); }

  var DAY = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
  function dayOf(t){ return new Date(t).toLocaleDateString('en-GB', DAY); }
  function timeOf(t){ return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function who(p){ return esc((p && (p.name || p.email)) || 'Someone') + BOLD.agents.tagHtml({ by: p }); }

  var live = function(){ return !!b && (b.status === 'open' || b.status === 'draft'); };
  function canEdit(){ return !!(me && live() && (BOLD.isFullWrite() || (b.contributors || []).indexOf(me) >= 0)); }
  // Who decides (functions/branches.js cannotDecide): anyone BOLD-internal and above who hasn't committed to it;
  // a change to the BOLDiquette, a PI or admin.
  function whoOff(){
    var full = BOLD.isFullWrite();
    if (!full && ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) < 0) return 'Only BOLD-internal members, PIs and admins accept or decline';
    if (!full && (b.pages || []).some(function(p){ return /^handbook\//.test(p); })) return 'It changes the BOLDiquette: a PI or admin decides it';
    if ((b.contributors || []).indexOf(me) >= 0) return 'You’ve committed to it: someone else reviews it';
    return '';
  }
  function decideOff(){
    if (b && b.status === 'draft') return 'It’s a draft: it’s marked ready for review first';
    if (!b || b.status !== 'open') return 'It has been decided';
    var why = whoOff();
    if (why) return why;
    var bad = (b.pages || []).filter(function(p){ return stateOf(p) === 'conflict' || stateOf(p) === 'gone'; });
    return bad.length ? pageName(bad[0]) + ' needs rebasing on main first' : '';
  }
  function canWithdraw(){ return !!(me && live() && (BOLD.isFullWrite() || (b.by && String(b.by.email || '').toLowerCase() === me))); }

  // Its preferred reviewer (branchMeta reviewer; onBranchWritten asks them): shown, and chosen or changed by whoever
  // has committed to it, or a PI or admin, while it's open or a draft. Anyone else who may decide it still can.
  var picking = false, people = null, reviewerError = '';
  function reviewerHtml(){
    var r = b.reviewer, mine = r && String(r.email || '').toLowerCase() === me, can = canEdit() && !editing;
    if (picking) return '<div class="pr-reviewer event-form"><select class="pr-reviewer-in" aria-label="Preferred reviewer">' +
        (people ? BoldPeopleSelect.options(people, r && r.slackId, 'Nobody in particular') : '<option>Loading…</option>') + '</select>' +
        '<p class="ev-error"' + (reviewerError ? '' : ' hidden') + '>' + esc(reviewerError) + '</p>' +
        '<div class="event-form-actions"><button type="button" class="ev-save pr-reviewer-save"' + (busy || !people ? ' disabled' : '') + '>Save</button><button type="button" class="ev-cancel pr-reviewer-cancel">Cancel</button></div></div>';
    // The owners of the pages it changes, asked by themselves (functions/page-owners.js), then whoever was chosen.
    var link = function(x){ var n = esc(x.name || 'Someone'); return x.slackId ? '<a href="person.html?id=' + encodeURIComponent(x.slackId) + '">' + n + '</a>' : n; };
    var owners = b.owners || [], own = owners.map(function(o){
      return '<div class="pr-owner">' + link(o) + '<span class="pr-owns">Owns ' + o.pages.map(function(p){ return esc(pageName(p)); }).join(', ') + '</span></div>';
    }).join('');
    var isOwner = r && owners.some(function(o){ return o.email === String(r.email || '').toLowerCase(); });
    mine = mine || owners.some(function(o){ return o.email === me; });
    return own + (r && !isOwner ? link(r) : own ? '' : 'Nobody in particular') +
      (can ? BOLD.pencilButton(' data-reviewer', '', r ? 'the reviewer' : own ? 'who else reviews it' : 'who reviews it', 'pr-reviewer-pick') : '') +
      (mine && b.status === 'open' ? '<br><strong>You’re asked to review it.</strong>' : '');
  }
  // When it's accepted by itself, if nobody declines it, or why it won't be.
  function autoHtml(prompts){
    if (prompts) return 'Never: it changes Jude’s prompts, so someone has to accept it';
    if (b.status === 'draft') return '7 days after it’s marked ready for review';
    if ((b.pages || []).some(function(p){ return stateOf(p) === 'conflict' || stateOf(p) === 'gone'; })) return 'Not until it’s rebased on main';
    var t = P.autoAt(Math.max(b.readyAt || b.at || 0, b.editedAt || 0), Date.now()), days = Math.round((t - Date.now()) / 86400000);
    return '<strong>' + esc(new Date(t).toLocaleDateString('en-GB', Object.assign({ timeZone: 'Europe/London' }, DAY))) + ', 09:00 London time</strong>' +
      '<br>' + (days > 1 ? 'In ' + days + ' days, if' : 'If') + ' nobody declines it. A new commit starts the 7 days again.';
  }
  // Beside every tab, on the right: who it's by and who reviews it, then the rest, each name over its value.
  function detailsHtml(){
    var st = b.status, list = commits(), names = [], last = list.length ? list[list.length - 1].at : 0;
    list.forEach(function(x){ var n = who(x.by); if (names.indexOf(n) < 0) names.push(n); });
    var on = function(t){ return esc(dayOf(t)); }, row = function(k, v){ return v ? '<dt>' + k + '</dt><dd>' + v + '</dd>' : ''; };
    var prompts = (b.pages || []).some(function(p){ return /^skills\//.test(p) && BoldPrompts.of(p.slice(7)); }), boldiquette = (b.pages || []).some(function(p){ return /^handbook\//.test(p); });
    return '<aside class="side-col pr-details" aria-label="Details"><section class="side-box"><h2 class="side-box-title">Details</h2><dl class="pr-facts">' +
      row('Author', who(b.by) + (b.byAgent ? BOLD.agents.byHtml(b) : '')) + row((b.owners || []).length + (b.reviewer ? 1 : 0) > 1 ? 'Reviewers' : 'Reviewer', reviewerHtml()) +
      row('Committed by', names.join('<br>')) +
      row('Opened', on(b.at || 0)) + row('Ready for review', b.readyAt ? on(b.readyAt) : '') + row('Last commit', last ? on(last) : '') +
      (live() ? row('Who can accept it', boldiquette ? 'A PI or admin who hasn’t committed to it' : 'Anyone BOLD-internal who hasn’t committed to it') : '') +
      row('Accepted automatically', live() ? autoHtml(prompts) : '') +
      (!live() ? row({ accepted: 'Accepted by', declined: 'Declined by', withdrawn: 'Withdrawn by' }[st] || 'Decided by', esc(b.decidedByName || b.decidedBy || 'Someone')) + row('On', b.decidedAt ? on(b.decidedAt) : '') : '') +
      '</dl></section></aside>';
  }
  function pickReviewer(){
    picking = true; reviewerError = ''; render();
    BoldPeopleSelect.load().then(function(list){ people = list; if (picking) render(); }, function(){ reviewerError = 'Couldn’t load people — try again.'; render(); });
  }
  function saveReviewer(){
    var v = (root.querySelector('.pr-reviewer-in') || {}).value || '';
    busy = true; render();
    call('branchMeta', { id: id, reviewer: v }).then(function(){ busy = false; picking = false; render(); }, function(err){
      busy = false; reviewerError = (err && err.message) || 'Couldn’t save — try again.'; render();
    });
  }
  function headHtml(){
    var st = b.status;
    var chip = '<span class="pr-state pr-' + esc(st) + '">' + esc({ open: 'Open', draft: 'Draft', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn' }[st] || st) + '</span>';
    var title = editing ? '<div class="event-form pr-edit" data-draft-scope="proposal"><label>Title<input type="text" class="pr-title-in" maxlength="120" value="' + esc(b.title || '') + '"></label>' +
        '<label>Description<textarea class="pr-desc-in md-field" rows="6" data-preview-class="md-desc">' + esc(b.description || '') + '</textarea></label>' +
        '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save pr-save"' + (busy ? ' disabled' : '') + '>Save</button><button type="button" class="ev-cancel pr-cancel">Cancel</button></div></div>'
      : '<h1 class="pr-title">' + esc(b.title || 'A proposed change') + (num ? ' <span class="pr-num">#' + num + '</span>' : '') + '</h1>';
    var off = decideOff(), wd = canWithdraw();
    return '<div class="hero pr-hero"><a class="back-link" href="proposals.html">&larr; All proposed changes</a><div><span class="eyebrow">Proposed change</span></div>' + title +
      '<p class="pr-meta">' + chip + '</p>' +
      (editing ? '' : '<div class="pr-actions">' +
        // On it, the site shows its changes and your edits are committed to it.
        (live() ? (BOLD.branchId() === id ? '<button type="button" class="btn-box pr-main">Back to main</button>'
          : '<button type="button" class="btn-box is-primary pr-browse" title="See the site with these changes; what you edit is added to it">View site</button>') : '') +
        // A draft: whoever has committed to it (or a PI or admin) asks for it to be reviewed.
        (st === 'draft' && canEdit() ? '<button type="button" class="btn-box is-primary pr-ready"' + (busy ? ' disabled' : '') + '>Ready for review</button>' : '') +
        (st === 'open' ? '<button type="button" class="btn-box pr-accept"' + (off || busy ? ' disabled title="' + esc(off || '') + '"' : '') + '>Accept</button>' +
          '<button type="button" class="btn-box pr-decline"' + (decideOffSimple() || busy ? ' disabled title="' + esc(decideOffSimple()) + '"' : '') + '>Decline</button>' : '') +
        (wd ? '<button type="button" class="btn-text danger pr-withdraw"' + (busy ? ' disabled' : '') + '>Withdraw</button>' : '') +
        (canEdit() ? '<button type="button" class="btn-text pr-edit-btn">Edit</button>' : '') + '</div>') +
      (st === 'draft' && !editing ? '<p class="pr-hint">A draft: nobody has been asked to review it yet. Anyone can add to it.</p>' : '') +
      (live() && !editing ? '<p class="pr-hint">' + (BOLD.branchId() === id ? 'You’re on it: the site shows its changes, and what you edit is added to it.'
        : 'View site to see it with these changes and add your own.') + '</p>' : '') +
      (notice ? '<p class="gd-notice pr-notice">' + esc(notice) + '</p>' : '') + '</div>';
  }
  // Declining doesn't need it to apply cleanly.
  function decideOffSimple(){
    if (!b || b.status !== 'open') return 'It has been decided';
    var why = whoOff();
    if (why) return why;
    return '';
  }
  function tabsHtml(){
    var counts = { commits: commits().length, changes: (b.pages || []).length };
    return '<nav class="pr-tabs" aria-label="Its parts">' + TABS.map(function(t){
      return '<a href="#' + t[0] + '" class="pr-tab' + (tab === t[0] ? ' is-current' : '') + '" data-tab="' + t[0] + '"' + (tab === t[0] ? ' aria-current="page"' : '') + '>' + t[1] +
        (counts[t[0]] ? ' <span class="pr-count">' + counts[t[0]] + '</span>' : '') + '</a>';
    }).join('') + '</nav>';
  }
  function commitRow(x, i){
    var key = x.page + ':' + x.n;
    return '<li class="pr-commit"><button type="button" class="pr-commit-head" data-key="' + esc(key) + '" aria-expanded="' + !!open[key] + '">' +
      '<span class="pr-commit-note">' + esc(x.c.note || label(x).replace(/<[^>]*>/g, '')) + '</span>' +
      '<span class="pr-commit-meta">' + who(x.by) + ' · ' + esc(pageName(x.page)) + ' · ' + label(x) + ' · ' + esc(timeOf(x.at)) + '</span></button>' +
      (open[key] ? '<div class="pr-commit-diff">' + commitDiff(x) + '</div>' : '') + '</li>';
  }
  function conversationHtml(){
    var list = commits(), items = [];
    items.push('<article class="pr-desc"><p class="pr-desc-head"><strong>' + who(b.by) + '</strong> opened it · ' + esc(dayOf(b.at || 0)) + BOLD.agents.byHtml(b) + '</p>' +
      '<div class="pr-desc-body md-desc">' + (b.description ? md(b.description) : '<p class="pr-muted">No description.</p>') + '</div></article>');
    items.push('<ol class="pr-timeline">' + list.map(function(x){
      return '<li><span class="pr-dot" aria-hidden="true"></span><strong>' + who(x.by) + '</strong> committed <a href="#commits" data-tab="commits">' + esc(x.c.note || 'a change') + '</a> to ' + esc(pageName(x.page)) + ' · ' + esc(dayOf(x.at)) + '</li>';
    }).join('') + (b.readyAt ? '<li><span class="pr-dot" aria-hidden="true"></span>Marked ready for review · ' + esc(dayOf(b.readyAt)) + '</li>' : '') +
      (!live() ? '<li class="pr-end"><span class="pr-dot" aria-hidden="true"></span><strong>' + esc(b.decidedByName || b.decidedBy || 'Someone') + '</strong> ' + esc({ accepted: 'accepted', declined: 'declined', withdrawn: 'withdrew' }[b.status] || b.status) + ' it · ' + esc(dayOf(b.decidedAt || 0)) + '</li>' : '') + '</ol>');
    items.push('<div class="pr-talk"></div>');
    return items.join('');
  }
  function commitsHtml(){
    var list = commits(), out = '', day = '';
    if (!list.length) return '<p class="pr-muted">No commits yet.</p>';
    list.forEach(function(x, i){
      var d = dayOf(x.at);
      if (d !== day) { out += (day ? '</ol>' : '') + '<h3 class="pr-day">Commits on ' + esc(d) + '</h3><ol class="pr-commits">'; day = d; }
      out += commitRow(x, i);
    });
    return out + '</ol>';
  }
  var STATES = { behind: 'Behind main', conflict: 'Conflict', gone: 'Part removed' };
  // What they've marked as seen, theirs alone, on every device (readPoints/{uid}/docs/{key}): the version of the page's
  // edits they saw, so it's to be seen again once those change. Seen, it's folded, unless they've opened it since (shut).
  function versionOf(p){ var q = props[p]; return q ? String(q.editedAt || q.at || 0) : ''; }
  function isSeen(p){ return !!versionOf(p) && seen[p] === versionOf(p); }
  function isShut(p){ return p in shut ? shut[p] : isSeen(p); }
  function seenRef(p){ var u = BOLD.getAuth().currentUser; return u && db.collection('readPoints').doc(u.uid).collection('docs').doc('branch~' + id + '~' + p.replace(/\//g, '~')); }
  function editedText(){ var l = b.pages || [], n = l.filter(isSeen).length; return l.length + (l.length === 1 ? ' page' : ' pages') + ' edited' + (n ? ' · ' + n + ' seen' : ''); }
  // The pages it edits, on the left of every tab: a click goes to its edits (Changes), open.
  function filesHtml(){
    var list = b.pages || [];
    return '<aside class="side-col pr-files" aria-label="Pages it edits"><section class="side-box"><h2 class="side-box-title">' + editedText() + '</h2><ul class="left-list">' +
      list.map(function(p, i){ var st = stateOf(p); return '<li' + (isSeen(p) ? ' class="is-seen"' : '') + '><a href="#pr-page-' + i + '" data-go="' + i + '">' + esc(pageName(p)) + '</a>' + (st !== 'current' ? ' <span class="pr-state pr-' + st + '">' + STATES[st] + '</span>' : '') + '</li>'; }).join('') + '</ul>' +
      (list.length > 1 && tab === 'changes' ? '<button type="button" class="btn-text pr-fold-all">' + foldAllText() + '</button>' : '') + '</section></aside>';
  }
  function allShut(){ return (b.pages || []).every(isShut); }
  function foldAllText(){ return allShut() ? 'Expand all' : 'Collapse all'; }
  // Page i as it is now, folded or not, seen or not, where it is: nothing else is drawn again.
  function show(i){
    var p = b && (b.pages || [])[i], el = document.getElementById('pr-page-' + i), at = root.querySelector('.pr-files [data-go="' + i + '"]');
    if (!p || !at) return;
    at.parentNode.classList.toggle('is-seen', isSeen(p));
    root.querySelector('.pr-files .side-box-title').textContent = editedText();
    if (!el) return;   // another tab: its edits aren't there
    var to = isShut(p), was = el.querySelector('.pr-page-in').hidden, box = el.querySelector('.pr-seen-in');
    el.querySelector('.pr-fold').setAttribute('aria-expanded', String(!to));
    el.querySelector('.pr-page-in').hidden = to;
    box.checked = isSeen(p); box.nextElementSibling.textContent = seenText(p);
    var all = root.querySelector('.pr-fold-all');
    if (all) all.textContent = foldAllText();
    // Folded from its middle: its head stays in sight, the next page's under it.
    if (to && !was && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'instant' });
  }
  // As it would be anyway (seen: folded): not kept, so it opens again once its edits change.
  function fold(i, to){
    var p = (b.pages || [])[i];
    if (to === isSeen(p)) delete shut[p]; else shut[p] = to;
    show(i);
  }
  function seenText(p){ return isSeen(p) ? 'Seen' : 'Mark as seen'; }
  function markSeen(i, yes){
    var p = (b.pages || [])[i], ref = seenRef(p), v = versionOf(p), was = seen[p];
    if (!ref || !v) { show(i); return; }
    delete shut[p]; seen[p] = yes ? v : ''; show(i);
    (yes ? ref.set({ version: v, at: Number(v), readAt: firebase.firestore.FieldValue.serverTimestamp() }) : ref.delete()).catch(function(err){
      console.error('[BOLD Proposal] marking it as seen failed', err);
      seen[p] = was; show(i);
      var t = document.querySelector('#pr-page-' + i + ' .pr-seen-in + span');
      if (t) t.textContent = 'Couldn’t save — try again';
    });
  }
  function changesHtml(){
    return (b.pages || []).map(function(p, i){
      var st = stateOf(p), q = props[p], go = BOLD.targetPage(p);
      var diff = q === undefined ? '<p class="pr-muted">Loading…</p>' : !q ? '<p class="pr-muted">No edits to this page yet — View site to add them.</p>' : isWhole(p)
        ? (q.kind === 'delete' ? '<p class="hist-note">Removes it.</p>' : BoldHistory.changesHtml(q.kind === 'new' ? {} : wholeContent(p, mainOf(p)), wholeContent(p, afterOf(p)), {}))
        : BoldHistory.changesHtml(P.flatten(mainOf(p)), P.flatten(afterOf(p)), {});
      return '<section class="pr-page" id="pr-page-' + i + '"><h3 class="pr-page-head"><button type="button" class="pr-fold" data-i="' + i + '" aria-expanded="' + !isShut(p) + '" aria-controls="pr-in-' + i + '">' + esc(pageName(p)) + '</button>' +
          (st !== 'current' ? '<span class="pr-state pr-' + st + '">' + STATES[st] + '</span>' : '') +
          '<a href="' + esc(go) + '" class="pr-page-link" data-page="' + esc(p) + '" aria-label="Open ' + esc(pageName(p)) + '">Open page</a>' +
          '<label class="pr-seen"><input type="checkbox" class="tick pr-seen-in" data-i="' + i + '"' + (isSeen(p) ? ' checked' : '') + (q ? '' : ' disabled') + '><span>' + seenText(p) + '</span></label></h3>' +
        '<div class="pr-page-in" id="pr-in-' + i + '"' + (isShut(p) ? ' hidden' : '') + '>' +
        (st !== 'current' ? '<p class="pr-page-note">' + esc(STATE[st]) + (st === 'conflict' && canEdit() ? ' <a href="' + esc(go) + '" class="pr-page-link" data-page="' + esc(p) + '">Rebase it on its page</a>.' : '') + '</p>' : '') +
        // A tool: Claude's review of it as it is now (functions/reviewer.js).
        (q && /^agentTools\//.test(p) ? '<p class="pr-page-note">' + (q.review && q.review.of === (q.editedAt || q.at) ? '<strong>Reviewer: ' + esc(q.review.verdict) + '.</strong> ' + esc(q.review.summary || '') : 'Claude is reviewing it…') + '</p>' : '') +
        '<div class="pr-diff">' + diff + '</div></div></section>';
    }).join('');
  }

  function render(){
    if (error) { root.innerHTML = '<div class="hero"><h1>Not found</h1><p class="hero-note">' + esc(error) + '</p></div>'; return; }
    if (!loaded) return;
    if (!b) { root.innerHTML = '<div class="hero"><h1>Not found</h1><p class="hero-note">No proposed change has this address.</p></div>'; return; }
    document.title = (num ? '#' + num + ' ' : '') + (b.title || 'Proposed change') + ' | BOLD Lab';
    var keep = talk && talk.el.parentNode ? talk.el : null;
    root.innerHTML = headHtml() + '<div class="pr-tabs-at">' + tabsHtml() + '</div><main class="left-page pr-parts"><div class="side-cols"><div class="pr-sides">' + filesHtml() + detailsHtml() + '</div>' +
      '<div class="pr-body">' + (tab === 'commits' ? commitsHtml() : tab === 'changes' ? changesHtml() : conversationHtml()) + '</div></div></main>';
    if (tab === 'conversation') mountTalk(keep);
  }
  // Its conversation (talk.js): a thread in Conversations, started by its first message. A branch made from a
  // proposed change of before keeps that one's (b.talk: { post, on }), its old comments read from its page.
  function mountTalk(){
    var slot = root.querySelector('.pr-talk');
    if (!slot || !window.BoldTalk || !b) return;
    if (!talk) {
      var t = b.talk && b.talk.post ? b.talk : { post: 'cm-branch-' + id, on: 'branch/' + id };
      var m = /^change\/(handbook|guides)\/([a-z0-9_-]+)\/([A-Za-z0-9]+)$/.exec(t.on || '');
      talk = BoldTalk.create({ post: t.post, on: t.on, label: 'Conversation', heading: true,
        old: m ? function(){ return db.collection(m[1]).doc(m[2]).collection('comments').where('proposalId', '==', m[3]); } : null,
        effects: ['Start its conversation in Conversations', 'Tell whoever opened it, and whoever joins in, of replies'] });
    }
    slot.appendChild(talk.el);
  }

  function act(what){
    var name = b.by && b.by.name;
    busy = true; notice = ''; render();
    var job = what === 'ready'
      ? BOLD.confirmAction({ title: 'Ready for review?', go: 'Ask for review', effects: ['Make it a proposed change, for someone BOLD-internal who hasn’t committed to it to accept or decline (a PI or admin, for the BOLDiquette)', 'Send every PI and admin a Slack message asking them to review it'], always: true })
          .then(function(ok){ if (!ok) throw { cancelled: true }; return call('branchMeta', { id: id, ready: true }); })
      : what === 'withdraw'
      ? BOLD.confirmAction({ title: 'Withdraw it?', go: 'Withdraw it', effects: ['Tell everyone who committed to it, and the PIs and admins, on Slack that it’s withdrawn'], always: true })
          .then(function(ok){ if (!ok) throw { cancelled: true }; return call('branchMeta', { id: id, withdraw: true }); })
      : BOLD.confirmProposal(what, name, (b.pages || []).length > 1 ? [(what === 'accept' ? 'Change ' : 'Leave ') + (b.pages || []).map(pageName).join(', ') + (what === 'accept' ? ', all together' : ' as they are')] : [])
          .then(function(ok){ if (!ok) throw { cancelled: true }; return call('decideBranch', { id: id, accept: what === 'accept', editedAt: b.editedAt || b.at || 0 }); });
    job.then(function(){
      busy = false; notice = what === 'ready' ? 'It’s ready for review: the PIs and admins have been asked.' : what === 'accept' ? 'Accepted: the site has changed.' : what === 'decline' ? 'Declined.' : 'Withdrawn.';
      if (what === 'ready' && BOLD.branchId() === id) BOLD.setBranch(Object.assign({}, BOLD.branch(), { draft: false }), { quiet: true, known: true });
      else if (what !== 'ready' && BOLD.branchId() === id) BOLD.setBranch(null, { quiet: true });
      render();
    }, function(err){
      busy = false;
      if (!(err && err.cancelled)) { console.error('[BOLD Proposal] ' + what + ' failed', err); notice = (err && err.message && /functions\/(failed-precondition|permission-denied|not-found)/.test(err.code || '')) ? err.message : 'Couldn’t do that — try again.'; }
      render();
    });
  }
  function saveMeta(){
    var t = (root.querySelector('.pr-title-in') || {}).value || '', d = (root.querySelector('.pr-desc-in') || {}).value || '';
    var errEl = root.querySelector('.pr-edit .ev-error');
    if (!t.trim()) { errEl.textContent = 'Give it a title.'; errEl.hidden = false; return; }
    busy = true; render();
    call('branchMeta', { id: id, title: t, description: d }).then(function(){ busy = false; editing = false; render(); }, function(err){
      console.error('[BOLD Proposal] saving failed', err); busy = false; render();
      var e2 = root.querySelector('.pr-edit .ev-error'); if (e2) { e2.textContent = 'Couldn’t save — try again.'; e2.hidden = false; }
    });
  }

  function goTab(t){ tab = t; try { history.replaceState(null, '', location.pathname + location.search + '#' + tab); } catch (err){} render(); }
  root.addEventListener('click', function(e){
    var a = e.target.closest('[data-tab]');
    if (a) { e.preventDefault(); goTab(a.getAttribute('data-tab')); return; }
    var to = e.target.closest('[data-go]');
    if (to) { e.preventDefault(); var i = Number(to.getAttribute('data-go')); if (tab !== 'changes') goTab('changes'); fold(i, false); document.getElementById('pr-page-' + i).scrollIntoView(); document.querySelector('#pr-page-' + i + ' .pr-fold').focus({ preventScroll: true }); return; }
    // A page it changes: opened with the site on it.
    var pl = e.target.closest('.pr-page-link');
    if (pl && live()) { e.preventDefault(); BOLD.setBranch({ id: id, num: num, title: b.title, draft: b.status === 'draft', targets: [pl.getAttribute('data-page')].concat(b.pages || []) }, { go: true }); return; }
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('pr-commit-head')) { var k = t.getAttribute('data-key'); open[k] = !open[k]; render(); return; }
    if (t.classList.contains('pr-fold')) { fold(Number(t.getAttribute('data-i')), t.getAttribute('aria-expanded') === 'true'); return; }
    if (t.classList.contains('pr-fold-all')) { var every = !allShut(); (b.pages || []).forEach(function(p, n){ fold(n, every); }); return; }
    if (t.classList.contains('pr-main')) { BOLD.setBranch(null); return; }
    if (t.classList.contains('pr-browse')) { BOLD.setBranch({ id: id, num: num, title: b.title, draft: b.status === 'draft', targets: b.pages || [] }, { go: true }); return; }
    if (t.classList.contains('pr-reviewer-pick')) { pickReviewer(); return; }
    if (t.classList.contains('pr-reviewer-save')) { saveReviewer(); return; }
    if (t.classList.contains('pr-reviewer-cancel')) { picking = false; reviewerError = ''; render(); return; }
    if (t.classList.contains('pr-accept')) { act('accept'); return; }
    if (t.classList.contains('pr-ready')) { act('ready'); return; }
    if (t.classList.contains('pr-decline')) { act('decline'); return; }
    if (t.classList.contains('pr-withdraw')) { act('withdraw'); return; }
    if (t.classList.contains('pr-edit-btn')) { editing = true; render(); var f = root.querySelector('.pr-title-in'); if (f) f.focus(); return; }
    if (t.classList.contains('pr-cancel')) { editing = false; render(); return; }
    if (t.classList.contains('pr-save')) { saveMeta(); return; }
  });

  root.addEventListener('change', function(e){ if (e.target.classList.contains('pr-seen-in')) markSeen(Number(e.target.getAttribute('data-i')), e.target.checked); });

  // Drawn again as what it shows changes, but not over its title and description being edited.
  function draw(){ if (!editing) render(); }
  // Each page it changes, and its part of it there, followed.
  var followed = {};
  function follow(){
    (b.pages || []).forEach(function(p){
      if (followed[p]) return;
      followed[p] = true;
      unsubs.push(db.doc(p).onSnapshot(function(s){ pages[p] = s.exists ? s.data() : null; draw(); }, function(err){ console.error('[BOLD Proposal] reading ' + p + ' failed', err); }));
      unsubs.push(db.doc(p + '/proposals/' + id).onSnapshot(function(s){ props[p] = s.exists ? s.data() : null; draw(); }, function(err){ console.error('[BOLD Proposal] reading its part on ' + p + ' failed', err); }));
      unsubs.push(seenRef(p).onSnapshot(function(s){ seen[p] = s.exists ? s.data().version : ''; show((b.pages || []).indexOf(p)); }, function(err){ console.error('[BOLD Proposal] reading what they’ve seen failed', err); }));
    });
  }
  var h = location.hash.replace(/^#/, '');
  if (TABS.some(function(t){ return t[0] === h; })) tab = h;
  BOLD.onAccess(function(){ if (loaded) draw(); });
  BOLD.onUser(function(user){
    unsubs.forEach(function(u){ if (typeof u === 'function') u(); }); unsubs = [];
    pages = {}; props = {}; seen = {}; shut = {}; followed = {};
    me = user ? String(user.email || '').toLowerCase() : null;
    if (!user) { root.innerHTML = '<div class="hero"><h1>Proposed change</h1><p class="hero-note">Sign in to see it.</p></div>'; return; }
    unsubs.push(db.collection('branches').doc(id).onSnapshot(function(s){
      loaded = true; b = s.exists ? s.data() : null; num = (b && b.num) || 0;
      if (b) follow();
      draw();
    }, function(err){
      console.error('[BOLD Proposal] loading it failed', err);
      loaded = true; error = err && err.code === 'permission-denied' ? 'You can’t see this proposed change.' : 'Couldn’t load it — reload to try again.'; render();
    }));
  });
})();
