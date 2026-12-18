// A project's Activity tab (2026-12-18): everything that happened to it, newest first. What's recorded as it
// happens (projectWorkspaces/{pid}/activity, functions/project-activity.js), with what its card and its
// presentations already say: its registration, its proposal and its decision, each presentation.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var logged = [], loaded = false, failed = false, unsub = null, followed = '';

  // Follows the activity of workspace `pid` while the tab is open; `redraw` after each change.
  function follow(db, pid, redraw){
    if (!pid || followed === pid) return;
    stop();
    followed = pid;
    unsub = db.collection('projectWorkspaces').doc(pid).collection('activity').orderBy('at', 'desc').limit(300).onSnapshot(function(snap){
      logged = snap.docs.map(function(d){ return d.data(); }); loaded = true; failed = false; redraw();
    }, function(err){ console.error('[BOLD Lab] loading the activity failed', err); loaded = true; failed = true; redraw(); });
  }
  function stop(){ if (unsub) unsub(); unsub = null; followed = ''; logged = []; loaded = false; failed = false; }

  // What the card and its presentations say happened.
  function fromRecords(card, talks){
    var out = [], by = card.submittedBy || {}, p = card.proposal;
    if (card.createdAt) out.push({ at: card.createdAt, byName: by.name || '', text: p ? 'Proposed the project' : 'Registered the project', agent: !!card.byAgent });
    if (p && p.decidedAt && p.status !== 'proposed') out.push({ at: p.decidedAt, byName: p.decidedByName || '', text: p.status === 'approved' ? 'Approved the project' : 'Declined the project' });
    (talks || []).forEach(function(t){
      var at = /^\d{4}-\d\d-\d\d$/.test(t.date || '') ? Date.parse(t.date + 'T12:00:00') : t.at;
      if (at) out.push({ at: at, byName: t.presenter || (t.by && t.by.name) || '', text: 'Presented “' + (t.title || 'a talk') + '”', day: true });
    });
    return out;
  }

  function when(x){
    var d = new Date(x.at);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + (x.day ? '' : ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
  }

  // The tab: `o` { db, pid, card, talks, redraw }.
  function html(o){
    follow(o.db, o.pid, o.redraw);
    var all = logged.concat(fromRecords(o.card, o.talks)).sort(function(a, b){ return b.at - a.at; });
    var out = '<div class="pa">';
    if (!loaded) out += '<p class="detail-muted">Loading…</p>';
    else if (failed) out += '<p class="detail-muted">The activity didn’t load. Reload the page to try again.</p>';
    if (all.length) out += '<ol class="pa-list">' + all.map(function(x){
      return '<li><span class="pa-when">' + esc(when(x)) + '</span><span class="pa-what">' + (x.byName ? '<strong>' + esc(x.byName) + '</strong> ' + esc(x.text.charAt(0).toLowerCase() + x.text.slice(1)) : esc(x.text)) +
        (x.agent ? ' <span class="badge">AI</span>' : '') + '</span></li>';
    }).join('') + '</ol>';
    else if (loaded) out += '<p class="detail-muted">Nothing yet.</p>';
    return out + '<p class="detail-muted pa-note">Changes are recorded from 18 December 2026; before then, only registration, the proposal and presentations.</p></div>';
  }

  window.ProjectActivity = { html: html, stop: stop };
})();
