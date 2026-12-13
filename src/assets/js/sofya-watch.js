"use strict";
// Unprompted Replies (functions/sofya-watch.js): voting on every decision Sofya made, for whoever may edit Agents (Who can
// do what: BOLD-internal and above today), on experiment-sofya.html. Blind first: each person answers "Should Sofya reply
// here?" from the post alone, and only then sees what Sofya decided, and rates its reply up or down. One vote a person, on
// the record (sofyaWatch/{id}.marks, by uid: { should: 'yes' | 'no', rating: '' | 'up' | 'down', name, at }).
window.BoldWatch = (function(){
  var esc = BOLD.escapeHtml;
  var REASONS = { question: 'An unanswered question', overlap: 'An overlap', mistake: 'A mistake' };
  function may(){ return !!(BOLD.can && BOLD.can('agents', 'edit')); }
  function who(){ return BOLD.whoCan ? BOLD.whoCan('agents', 'edit') : ''; }
  function col(){ return firebase.firestore(BOLD.getApp()).collection('sofyaWatch'); }
  function uid(){ var u = BOLD.getAuth() && BOLD.getAuth().currentUser; return u ? u.uid : ''; }
  function judged(r){ return r.state === 'spoke' || r.state === 'quiet'; }
  function votes(r){ var m = r.marks || {}; return Object.keys(m).map(function(k){ return m[k]; }).filter(function(v){ return v && (v.should === 'yes' || v.should === 'no'); }); }
  function mine(r){ var v = (r.marks || {})[uid()]; return v && (v.should === 'yes' || v.should === 'no') ? v : null; }
  function mean(xs){ return xs.length ? xs.reduce(function(s, x){ return s + x; }, 0) / xs.length : null; }
  // The share who said it should reply (null: no votes).
  function wanted(r){ return mean(votes(r).map(function(v){ return v.should === 'yes' ? 1 : 0; })); }
  // Its decision's reward: +1 for each vote that agrees with what it decided, -1 for each that doesn't; the mean.
  function decisionReward(r){ return judged(r) ? mean(votes(r).map(function(v){ return (v.should === 'yes') === (r.state === 'spoke') ? 1 : -1; })) : null; }
  // Its reply's reward: the mean of the ratings, up +1, down -1.
  function replyReward(r){ return r.state === 'spoke' ? mean(votes(r).filter(function(v){ return v.rating === 'up' || v.rating === 'down'; }).map(function(v){ return v.rating === 'up' ? 1 : -1; })) : null; }
  // Over many, against what most voters said (a tie counts for neither): how often it replied where a reply was wanted,
  // and how many of the posts that wanted one it replied to.
  function scores(list){
    var o = { posts: 0, replied: 0, repliedWanted: 0, wantedN: 0, wantedReplied: 0, up: 0, down: 0 };
    list.forEach(function(r){
      votes(r).forEach(function(v){ if (r.state === 'spoke' && v.rating === 'up') o.up++; if (r.state === 'spoke' && v.rating === 'down') o.down++; });
      var w = wanted(r);
      if (!judged(r) || w === null || w === 0.5) return;
      o.posts++;
      if (r.state === 'spoke') { o.replied++; if (w > 0.5) o.repliedWanted++; }
      if (w > 0.5) { o.wantedN++; if (r.state === 'spoke') o.wantedReplied++; }
    });
    return o;
  }
  function signed(x){ return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2); }
  function btn(id, act, value, label, on, count){
    return '<button type="button" class="btn-box sw-vote" data-id="' + esc(id) + '" data-act="' + act + '" data-value="' + value + '" aria-pressed="' + !!on + '">' +
      label + (count ? ' · ' + count : '') + '</button>';
  }
  function tally(r, field, value){ return votes(r).filter(function(v){ return v[field] === value; }).length; }
  // One decision to vote on: the question, and, once voted, what Sofya decided.
  function voteHtml(r){
    var v = mine(r), id = r.id;
    if (!judged(r)) return '<p class="sw-note">' + (r.state === 'failed' ? 'Sofya couldn’t decide: the call failed.' : r.state === 'waiting' ? 'Waiting for Sofya.' : 'Sofya is deciding…') + '</p>';
    var html = '<p class="sw-ask">Should Sofya reply here?</p><p class="sw-marks">' +
      btn(id, 'should', 'yes', 'Yes', v && v.should === 'yes', v && tally(r, 'should', 'yes')) +
      btn(id, 'should', 'no', 'No', v && v.should === 'no', v && tally(r, 'should', 'no')) + '</p>';
    if (!v) return html;
    if (r.state === 'quiet') return html + '<div class="sw-box"><p class="sw-who">Sofya stayed quiet</p><p class="sw-note">' + esc(r.why || '') + '</p>' +
      (r.answered ? '<p class="sw-note">' + esc(r.answered.name || 'Someone') + ' replied later.</p>' : '') + '</div>';
    var x = replyReward(r);
    return html + '<div class="sw-box"><p class="sw-who">Sofya would reply</p>' +
      '<div class="bs-text md-desc sw-answer">' + BoldMarkdown.render(r.answer || '', { breaks: true }) + '</div>' +
      '<p class="sw-note"><strong>' + esc(REASONS[r.reason] || '') + '.</strong> ' + esc(r.why || '') + '</p>' +
      '<p class="sw-note">Based on ' + (r.evidence || []).map(function(u){ return /^https:\/\/[^\s"'<>]+$/.test(u) ? '<a href="' + esc(u) + '">' + esc(u.replace(/^https:\/\/[^/]+\/(bold-os\/)?/, '')) + '</a>' : ''; }).filter(Boolean).join(', ') + '</p>' +
      (r.answered ? '<p class="sw-note">' + esc(r.answered.name || 'Someone') + ' replied later.</p>' : '') +
      '<p class="sw-marks">' + btn(id, 'rating', 'up', '👍', v.rating === 'up', tally(r, 'rating', 'up')) + btn(id, 'rating', 'down', '👎', v.rating === 'down', tally(r, 'rating', 'down')) +
      (x === null ? '' : ' <span class="sw-note">Reply ' + signed(x) + '</span>') + '</p></div>';
  }
  // A click: their own vote; the same again takes it back (the question: the whole vote).
  function vote(r, act, value){
    var u = BOLD.getAuth().currentUser, v = mine(r), change = {};
    if (!u || !r) return Promise.resolve();
    if (act === 'should') change['marks.' + u.uid] = v && v.should === value ? firebase.firestore.FieldValue.delete() : { should: value, rating: v ? v.rating || '' : '', name: u.displayName || '', at: Date.now() };
    else if (v) change['marks.' + u.uid] = { should: v.should, rating: v.rating === value ? '' : value, name: u.displayName || '', at: Date.now() };
    else return Promise.resolve();
    return col().doc(r.id).update(change);
  }
  return { may: may, who: who, col: col, judged: judged, votes: votes, mine: mine, wanted: wanted, decisionReward: decisionReward, replyReward: replyReward,
    scores: scores, signed: signed, voteHtml: voteHtml, vote: vote };
})();
