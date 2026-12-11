"use strict";
// The trial of Sofya speaking unasked (functions/sofya-watch.js): what it would have said, for whoever may edit Agents
// (Who can do what: BOLD-internal and above today).
// BoldWatch.at(pid, mid): the line under that message (mid '': under the post), or ''; call again as onChange says.
// BoldWatch.project(el, id): the line on a project's page. BoldWatch.item(r): one, on experiment-sofya.html.
// Each person votes on each: Useful or Not useful (a silence: Right to stay quiet or Should have spoken), in either place,
// on one record (sofyaWatch/{id}.marks, by their uid: { mark, name, at }), so the other follows. Its reward: the mean of its
// votes, +1 for useful or right, -1 for not or missed (BoldWatch.reward).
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
  var GOOD = { useful: 1, right: 1, not: -1, missed: -1 };
  function votes(r){ var m = r.marks || {}; return Object.keys(m).map(function(k){ return m[k]; }).filter(function(v){ return v && GOOD[v.mark]; }); }
  // A suggestion's reward: the mean of its votes, in [-1, 1]; null with none.
  function reward(r){ var v = votes(r); return v.length ? v.reduce(function(s, x){ return s + GOOD[x.mark]; }, 0) / v.length : null; }
  function signed(x){ return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2); }
  function mine(r){ var u = BOLD.getAuth() && BOLD.getAuth().currentUser, v = u && (r.marks || {})[u.uid]; return v ? v.mark : ''; }
  function marksHtml(r){
    var pair = r.state === 'spoke' ? [['useful', 'Useful'], ['not', 'Not useful']] : [['right', 'Right to stay quiet'], ['missed', 'Should have spoken']];
    var v = votes(r), my = mine(r), x = reward(r);
    return '<p class="sw-marks">' + pair.map(function(p){
      var by = v.filter(function(y){ return y.mark === p[0]; });
      return '<button type="button" class="btn-box sw-mark" data-id="' + esc(r.id) + '" data-mark="' + p[0] + '" aria-pressed="' + (my === p[0]) + '"' +
        (by.length ? ' title="' + esc(by.map(function(y){ return y.name || 'Someone'; }).join(', ')) + '"' : '') + '>' + p[1] + (by.length ? ' · ' + by.length : '') + '</button>';
    }).join('') + (x === null ? '' : ' <span class="sw-note">Reward ' + signed(x) + '</span>') + '</p>';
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
    // Their own vote; the same again takes it back.
    var change = {};
    change['marks.' + u.uid] = mine(r) === mark ? firebase.firestore.FieldValue.delete() : { mark: mark, name: u.displayName || '', at: Date.now() };
    col().doc(r.id).update(change)
      .catch(function(err){ console.error('[BOLD Watch] marking failed', err); window.alert('Couldn’t save that — try again.'); });
  }, true);
  return {
    onChange: function(fn){ listeners.push(fn); },
    may: may, who: who, col: col, votes: votes, reward: reward, signed: signed, mine: mine, keep: keep, bodyHtml: bodyHtml, name: name,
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
