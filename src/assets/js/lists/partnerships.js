// Partnerships' own (functions/collections.js): I'm funded by this, which each member says of what funds them
// (members/{email}.fundingSources), so projects' pages write their papers' acknowledgments; and who has.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml, M = window.BoldPartnerships, F = null, db = null, redraws = [];
  var me = null, record = null, loaded = false, broken = false, mine = [], by = {}, busy = '', failed = {}, stops = [], as = '';
  function redraw(){ redraws.forEach(function(f){ f(); }); }
  function scope(d){ return (d.ack || {}).scope || ''; }
  // Follows this person's own funding and, for whoever sees People, everyone's.
  function follow(d, f){
    if (redraws.indexOf(f) < 0) redraws.push(f);
    db = d; F = firebase.firestore.FieldValue;
    var u = BOLD.getAuth().currentUser, people = BOLD.can('people', 'view'), key = u ? u.email + people : '';
    if (key === as) return;
    stops.forEach(function(s){ s(); }); stops = []; as = key; record = null; loaded = broken = false; mine = []; by = {}; busy = ''; failed = {};
    me = u && u.email ? { email: u.email.toLowerCase(), name: u.displayName || '' } : null;
    if (!me) return;
    stops.push(db.collection('members').doc(me.email).onSnapshot(function(s){
      record = s.exists ? s.data() : null; loaded = true; mine = record && Array.isArray(record.fundingSources) ? record.fundingSources : []; redraw();
    }, function(err){ if (!BOLD.getAuth().currentUser) return; console.warn('[BOLD Partnerships] reading your funding sources failed', err); broken = true; redraw(); }));
    if (people) stops.push(db.collection('members').onSnapshot(function(s){
      by = {};
      s.docs.forEach(function(x){
        var v = x.data(), name = String(v.name || '').trim();
        if (!v.test && name) (Array.isArray(v.fundingSources) ? v.fundingSources : []).forEach(function(id){ (by[id] = by[id] || []).push(name); });
      });
      Object.keys(by).forEach(function(k){ by[k].sort(function(a, b){ return a.localeCompare(b); }); });
      redraw();
    }, function(err){ if (BOLD.getAuth().currentUser) console.warn('[BOLD Partnerships] reading who signed up failed', err); }));
  }
  BOLD.onUser(function(u){ if (!u) { stops.forEach(function(s){ s(); }); stops = []; as = ''; me = null; } });

  // Who it's acknowledged for; for one that funds people, who signed up.
  function lineHtml(id, d){
    var people = by[id] || [];
    return scope(d) === 'person' ? '<span class="proj-meta">' + (people.length ? 'Signed up (' + people.length + '): ' + people.map(esc).join(', ') : 'Nobody has signed up yet') + '</span>' +
        (failed[id] ? '<span class="proj-meta ev-error">' + esc(failed[id]) + '</span>' : '')
      : scope(d) === 'project' ? '<span class="proj-meta">Papers that used it tick it on their project’s Acknowledgments tab.</span>'
      : scope(d) === 'lab' ? '<span class="proj-meta">Acknowledged on every paper.</span>' : '';
  }
  function buttonHtml(id, d){
    if (scope(d) !== 'person') return '';
    var on = loaded && mine.indexOf(id) !== -1, can = !!(me && loaded && BOLD.can('profile', 'edit'));
    var why = can ? '' : !loaded ? (broken ? 'Couldn’t load your profile: reload the page' : 'Loading…') : BOLD.cannotReason('profile', 'edit');
    return '<div class="join-wrap"><button type="button" class="join-btn pt-signup-btn' + (on ? ' is-signed' : '') + '" data-act="fund" data-id="' + esc(id) + '" aria-pressed="' + on + '"' +
      (can && busy !== id ? '' : ' disabled' + (why ? ' title="' + esc(why) + '"' : '')) + '>' + (busy === id ? 'Saving…' : on ? 'Signed up ✓' : 'I’m funded by this') + '</button></div>';
  }
  // One source added or taken off, whatever else is on their profile.
  function toggle(id){
    if (!me || !loaded || busy || !BOLD.can('profile', 'edit')) return;
    var on = mine.indexOf(id) === -1, ref = db.collection('members').doc(me.email), patch = { fundingSources: on ? F.arrayUnion(id) : F.arrayRemove(id), updatedAt: Date.now() };
    busy = id; delete failed[id]; redraw();
    (record ? ref.update(patch) : ref.set(Object.assign({ name: me.name || me.email, email: me.email }, patch), { merge: true })).catch(function(err){
      console.error('[BOLD Partnerships] saving a funding source failed', err); failed[id] = 'Couldn’t save. Try again.';
    }).then(function(){ busy = ''; redraw(); });
  }
  function since(s){
    var d = /^\d{4}-\d{2}(-\d{2})?$/.test(s || '') ? new Date((s.length === 7 ? s + '-01' : s) + 'T00:00:00') : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', s.length === 7 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' }) : s;
  }
  BoldLists.extend('partnerships', {
    meta: function(row){
      var d = row.data;
      return [M.statusInfo(d.status).label, M.contributionTypeLabel(d.contributionType), d.ack && d.ack.grantId && 'Grant ' + d.ack.grantId, d.since && 'Since ' + since(d.since),
        d.owner && 'BOLD lead: ' + d.owner, d.contact && 'Partner contact: ' + d.contact].filter(Boolean).join(' · ');
    },
    loaded: function(d, rows, f){ follow(d, f); },
    line: function(row){ return lineHtml(row.id, row.data); },
    aside: function(row){ return buttonHtml(row.id, row.data); },
    act: function(b, row){ toggle(row.id); },
    isMine: function(row){ return mine.indexOf(row.id) !== -1; },
    // On its page: who it funds, and the wording as a paper would have it.
    sections: [{ id: 'funding', title: 'Funding', show: function(x){ return !!scope(x); }, draw: function(el, x, d){
      var draw = function(){
        var sample = scope(x) === 'person' ? M.fillAckTemplate(x.ack.template, ['AB']) : '';
        el.innerHTML = '<div class="proj-group"><h3>Who it funds</h3>' + lineHtml(x.id, x) + buttonHtml(x.id, x) + (sample ? '<p class="proj-meta">On a paper by AB: ' + esc(sample) + '</p>' : '') + '</div>';
      };
      el.onclick = function(e){ var b = e.target.closest('[data-act]'); if (b && !b.disabled) toggle(x.id); };
      redraws = []; follow(d, draw); draw();
    } }],
  });
})();
