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

  // As Agents' activity (agents.js): the date, and the time but for what has only a day.
  function when(x){
    var d = new Date(x.at);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + (x.day ? '' : ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  }

  // The tab, drawn as Agents' activity is (bold.css .ag-log): when, what in bold, who under it. `o` { db, pid, card, talks, redraw }.
  function html(o){
    follow(o.db, o.pid, o.redraw);
    var all = logged.concat(fromRecords(o.card, o.talks)).sort(function(a, b){ return b.at - a.at; });
    var out = '<div class="pa">';
    if (!loaded) out += '<p class="proj-msg">Loading\u2026</p>';
    else if (failed) out += '<p class="proj-msg">The activity didn\u2019t load. Reload the page to try again.</p>';
    if (all.length) out += '<ul class="ag-log">' + all.map(function(x){
      return '<li><span class="ag-when">' + esc(when(x)) + '</span><span class="ag-what"><strong>' + esc(x.text) + '</strong>' +
        (x.byName || x.agent ? '<span class="ag-who">' + esc(x.byName || 'Someone') + (x.agent ? ' <span class="mention-ai">AI</span>' : '') + '</span>' : '') + '</span></li>';
    }).join('') + '</ul>';
    else if (loaded) out += '<p class="proj-msg">Nothing yet.</p>';
    return out + '<p class="pa-note">Changes are recorded from 18 December 2026; before then, only registration, the proposal and presentations.</p></div>';
  }

  window.ProjectActivity = { html: html, stop: stop };
})();
