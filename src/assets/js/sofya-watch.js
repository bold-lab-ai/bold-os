"use strict";
// The trial of Sofya speaking unasked (functions/sofya-watch.js): what it would have said, for whoever may edit Agents
// (Who can do what: BOLD-internal and above today).
// BoldWatch.at(pid, mid): the line under that message (mid '': under the post), or ''; call again as onChange says.
// BoldWatch.project(el, id): the line on a project's page. BoldWatch.item(r): one, on experiment-sofya.html.
// Each is marked Useful or Not useful, in either place: one record (sofyaWatch/{id}), so the other follows.
window.BoldWatch = (function(){
  var esc = BOLD.escapeHtml, listeners = [], watched = {}, byId = {}, open = {};
  var REASONS = { question: 'An unanswered question', overlap: 'An overlap', mistake: 'A mistake' };
  function may(){ return !!(BOLD.can && BOLD.can('agents', 'edit')); }
  function who(){ return BOLD.whoCan ? BOLD.whoCan('agents', 'edit') : ''; }
  function col(){ return firebase.firestore(BOLD.getApp()).collection('sofyaWatch'); }
  function name(){ return BOLD.agents ? BOLD.agents.name('sofya') : 'Sofya'; }
  function changed(){ listeners.forEach(function(fn){ fn(); }); }
  function keep(snap){ return snap.docs.map(function(d){ var r = Object.assign({ id: d.id }, d.data()); byId[r.id] = r; return r; }); }
  function watch(field, value){
    var key = field + ':' + value;
    if (watched[key]) return;
    var w = watched[key] = { list: [] };
    col().where(field, '==', value).onSnapshot(function(snap){ w.list = keep(snap); changed(); }, function(err){ console.error('[BOLD Watch] loading failed', err); delete watched[key]; });
  }
  function marksHtml(r){
    var pair = r.state === 'spoke' ? [['useful', 'Useful'], ['not', 'Not useful']] : [['right', 'Right to stay quiet'], ['missed', 'Should have spoken']];
    return '<p class="sw-marks">' + pair.map(function(p){
      return '<button type="button" class="btn-box sw-mark' + (r.mark === p[0] ? ' is-primary' : '') + '" data-id="' + esc(r.id) + '" data-mark="' + p[0] + '" aria-pressed="' + (r.mark === p[0]) + '">' + p[1] + '</button>';
    }).join('') + (r.mark && r.markedByName ? ' <span class="sw-note">' + esc(r.markedByName) + '</span>' : '') + '</p>';
  }
  // What it would have said, why, what it rests on, and the marks.
  function bodyHtml(r){
    if (r.state !== 'spoke') return '<p class="sw-note">' + esc(r.why || '') + '</p>' + marksHtml(r);
    return '<div class="bs-text md-desc sw-answer">' + BoldMarkdown.render(r.answer || '', { breaks: true }) + '</div>' +
      '<p class="sw-note"><strong>' + esc(REASONS[r.reason] || '') + '.</strong> ' + esc(r.why || '') + '</p>' +
      '<p class="sw-note">Based on ' + (r.evidence || []).map(function(u){ return /^https:\/\/[^\s"'<>]+$/.test(u) ? '<a href="' + esc(u) + '">' + esc(u.replace(/^https:\/\/[^/]+\/(bold-os\/)?/, '')) + '</a>' : ''; }).filter(Boolean).join(', ') + '</p>' +
      (r.answered ? '<p class="sw-note">' + esc(r.answered.name || 'Someone') + ' answered later.</p>' : '') + marksHtml(r);
  }
  function lineHtml(r, words){
    return '<details class="sw-line" data-sw="' + esc(r.id) + '"' + (open[r.id] ? ' open' : '') + '><summary>' + esc(name()) + ' ' + words + ' <span class="sw-note">Only ' + esc(who()) + ' see this</span></summary>' + bodyHtml(r) + '</details>';
  }
  document.addEventListener('toggle', function(e){ var id = e.target.getAttribute && e.target.getAttribute('data-sw'); if (id) open[id] = e.target.open; }, true);
  document.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('.sw-mark');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var r = byId[b.getAttribute('data-id')], mark = b.getAttribute('data-mark'), u = BOLD.getAuth().currentUser;
    if (!r || !u) return;
    // The same again takes it back.
    col().doc(r.id).update({ mark: r.mark === mark ? '' : mark, markedBy: String(u.email).toLowerCase(), markedByName: u.displayName || '', markedAt: Date.now() })
      .catch(function(err){ console.error('[BOLD Watch] marking failed', err); window.alert('Couldn’t save that — try again.'); });
  }, true);
  return {
    onChange: function(fn){ listeners.push(fn); },
    may: may, who: who, col: col, keep: keep, bodyHtml: bodyHtml, name: name,
    at: function(pid, mid){
      if (!may() || !pid) return '';
      watch('pid', pid);
      var w = watched['pid:' + pid], r = w && w.list.filter(function(x){ return x.mid === mid && x.state === 'spoke'; })[0];
      return r ? lineHtml(r, 'would have answered here') : '';
    },
    project: function(el, id){
      function draw(){
        if (!may() || !id) return;
        watch('project', id);
        var w = watched['project:' + id], r = w && w.list.filter(function(x){ return x.state === 'spoke'; })[0];
        el.innerHTML = r ? lineHtml(r, 'would have told its people something') : '';
      }
      listeners.push(draw); BOLD.onAccess(draw);
    }
  };
})();
