// Unprompted Replies (experiment-sofya.html; functions/sofya-watch.js): every decision Jude made, to vote on blind
// (sofya-watch.js), how it's doing, the download, and, for PIs and admins, the switch (settings/sofyaWatch).
(function(){
  var esc = BOLD.escapeHtml, top = document.getElementById('swTop'), listEl = document.getElementById('swList'), tabs = document.getElementById('swTabs');
  if (!listEl || !BOLD.getAuth()) return;
  // seen: voted on while To vote is open, kept there (what Jude decided shows under it) until the tab is left.
  var list = null, byId = {}, seen = {}, on = null, me = null, started = false, error = '', counting = false;
  function all(){ return location.hash === '#all'; }
  function when(t){ return new Date(t || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function plural(n, one, many){ return n + ' ' + (n === 1 ? one : many); }
  // Everything, for training: what Jude read and decided, the votes, the rewards. Names only, no emails or uids.
  function download(){
    var W = BoldWatch, rows = list.map(function(r){
      var v = W.votes(r);
      return { id: r.id, kind: r.kind, title: r.title, excerpt: r.excerpt, at: new Date(r.at || 0).toISOString(),
        // past: judged later, with the rest of the site as it was then, not as it was posted.
        past: !!r.past, judged_at: r.judgedAt ? new Date(r.judgedAt).toISOString() : '',
        decision: r.state === 'spoke' ? 'reply' : r.state === 'quiet' ? 'quiet' : r.state, reason: r.reason || '', why: r.why || '', answer: r.answer || '', evidence: r.evidence || [],
        replied_later: !!r.answered, should_reply: { yes: v.filter(function(x){ return x.should === 'yes'; }).length, no: v.filter(function(x){ return x.should === 'no'; }).length,
          // Given under Jude's real answer, so not blind (functions/agent-tags.js rate).
          not_blind: v.filter(function(x){ return x.via === 'answer'; }).length },
        reply_rating: { up: v.filter(function(x){ return x.rating === 'up'; }).length, down: v.filter(function(x){ return x.rating === 'down'; }).length },
        wanted: W.wanted(r), decision_reward: W.decisionReward(r), reply_reward: W.replyReward(r) };
    });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
    a.download = 'unprompted-replies.json'; a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  }
  function scoreHtml(){
    var s = BoldWatch.scores(list), todo = list.filter(function(r){ return BoldWatch.judged(r) && !BoldWatch.mine(r); }).length, parts = [],
      waiting = list.filter(function(r){ return r.past && r.state === 'waiting'; }).length;
    if (s.posts) {
      parts.push('<strong>' + (s.replied ? 'A reply was wanted ' + s.repliedWanted + ' of the ' + plural(s.replied, 'time', 'times') + ' they would reply' : 'They would reply to none') + '</strong>');
      parts.push(s.wantedN ? 'they would reply to ' + s.wantedReplied + ' of the ' + plural(s.wantedN, 'post', 'posts') + ' that wanted one' : 'no post wanted a reply');
      if (s.up + s.down) parts.push('their replies ' + s.up + ' 👍 ' + s.down + ' 👎');
    } else parts.push('<strong>No votes yet</strong>');
    if (todo) parts.push(todo + ' for you to vote on');
    return '<p class="sw-score">' + parts.join(' · ') + ' · <button type="button" class="btn-text" id="swDownload">Download</button></p>' +
      (on === null ? '' : '<p class="sw-switch">' + (on ? 'Jude is reading what’s new' + (waiting ? ', and ' + plural(waiting, 'past post', 'past posts') + ' to go' : '') + '.' : 'It’s off.') + ' <button type="button" class="btn-box" id="swSwitch">' + (on ? 'Stop' : 'Start') + '</button>' +
        (on && !waiting ? ' <button type="button" class="btn-box" id="swPast"' + (counting ? ' disabled' : '') + '>' + (counting ? 'Counting…' : 'Read past posts') + '</button>' : '') + '</p>');
  }
  function draw(){
    tabs.hidden = !BoldWatch.may();
    var whoEl = document.getElementById('swWho');
    if (whoEl) whoEl.textContent = BoldWatch.who();
    Array.prototype.forEach.call(tabs.children, function(a){
      var is = a.getAttribute('href') === (all() ? '#all' : '#vote');
      a.classList.toggle('is-current', is);
      if (is) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (!BoldWatch.may()) { top.innerHTML = ''; listEl.innerHTML = '<p class="proj-msg">Only ' + esc(BoldWatch.who()) + ' see this.</p>'; return; }
    if (error) { listEl.innerHTML = '<p class="proj-msg">' + esc(error) + '</p>'; return; }
    if (list === null) return;
    top.innerHTML = scoreHtml();
    var shown = all() ? list : list.filter(function(r){ return BoldWatch.judged(r) && (!BoldWatch.mine(r) || seen[r.id]); });
    listEl.innerHTML = shown.length ? '<ul class="proj-list sw-list">' + shown.map(function(r){
      var href = r.kind === 'comment' ? (r.page === 'handbook/boldiquette' ? 'boldiquette.html' : 'guide.html?guide=' + encodeURIComponent(r.page.split('/')[1])) + '#c=' + encodeURIComponent(r.comment) : r.kind === 'project' ? 'project.html#id=' + encodeURIComponent(r.project) : 'conversations.html#post=' + encodeURIComponent(r.pid) + (r.mid ? '&msg=' + encodeURIComponent(r.mid) : '');
      return '<li data-sw="' + esc(r.id) + '"><div><a class="proj-title" href="' + href + '">' + esc(r.title || 'Untitled') + '</a>' +
        '<span class="proj-meta">' + (r.kind === 'project' ? 'New project' : r.kind === 'comment' ? 'Comment' : r.mid ? 'Reply' : 'New conversation') + ' · ' + esc(r.name) + ' · ' + when(r.at) + '</span>' +
        (r.excerpt ? '<blockquote class="sw-quote">' + esc(r.excerpt) + '</blockquote>' : '') + BoldWatch.voteHtml(r) + '</div></li>';
    }).join('') + '</ul>' : '<p class="proj-msg">' + (all() ? 'Nothing yet.' : 'Nothing for you to vote on.') + '</p>';
  }
  function start(){
    if (started || !BoldWatch.may()) { draw(); return; }
    started = true;
    var db = firebase.firestore(BOLD.getApp()), fail = function(err){ console.error('[BOLD Watch] loading failed', err); error = 'Couldn’t load it. Try reloading the page.'; draw(); };
    BoldWatch.col().orderBy('at', 'desc').limit(2000).onSnapshot(function(s){
      list = s.docs.map(function(d){ var r = Object.assign({ id: d.id }, d.data()); byId[r.id] = r; return r; });
      draw();
    }, fail);
    if (BOLD.isFullWrite()) db.doc('settings/sofyaWatch').onSnapshot(function(d){ on = (d.data() || {}).on === true; draw(); }, fail);
  }
  // What was written before: how many first, then, once they say so, lined up (functions/sofya-watch.js judgePast).
  function readPast(){
    var past = function(d){ return firebase.app().functions('europe-west2').httpsCallable('sofyaWatchPast', { timeout: 300000 })(d).then(function(r){ return r.data.n; }); };
    counting = true; draw();
    past({ count: true }).then(function(n){
      counting = false; draw();
      if (!n) { window.alert('Jude has read them all.'); return; }
      return BOLD.confirmAlways({ title: 'Read past posts?', go: 'Read ' + n, effects: [
        'Let Jude read ' + plural(n, 'past post', 'past posts') + ': messages in open conversations, comments on the BOLDiquette and the guides, and projects, without asking whoever wrote them. Jude’s requests are logged for training',
        'Ask ' + BoldWatch.who() + ' to vote on what Jude decided. They post nothing'] }).then(function(ok){ if (ok) return past({}); });
    }).catch(function(err){ console.error('[BOLD Watch] reading past posts failed', err); counting = false; draw(); window.alert('Couldn’t do that — try again.'); });
  }
  listEl.addEventListener('click', function(e){
    var b = e.target.closest('.sw-vote');
    if (!b) return;
    seen[b.getAttribute('data-id')] = true;
    BoldWatch.vote(byId[b.getAttribute('data-id')], b.getAttribute('data-act'), b.getAttribute('data-value'))
      .catch(function(err){ console.error('[BOLD Watch] voting failed', err); window.alert('Couldn’t save that — try again.'); });
  });
  top.addEventListener('click', function(e){
    if (e.target.closest('#swDownload')) { download(); return; }
    if (e.target.closest('#swPast')) { readPast(); return; }
    if (!e.target.closest('#swSwitch')) return;
    var to = !on;
    BOLD.confirmAlways({ title: to ? 'Start Unprompted Replies?' : 'Stop Unprompted Replies?', go: to ? 'Start' : 'Stop', effects: to
      ? ['Let Jude read every new message in open conversations, every new comment on the BOLDiquette and the guides, and every new project, without asking whoever wrote it. Jude’s requests are logged for training', 'Ask ' + BoldWatch.who() + ' to vote on what Jude decided. They post nothing']
      : ['Jude stops reading what’s new. What they decided so far, and the votes, stay here'] }).then(function(ok){
      if (ok) return firebase.firestore(BOLD.getApp()).doc('settings/sofyaWatch').set({ on: to, updatedBy: me, updatedAt: Date.now() });
    }).catch(function(err){ console.error('[BOLD Watch] switching failed', err); window.alert('Couldn’t save that — try again.'); });
  });
  window.addEventListener('hashchange', function(){ seen = {}; draw(); });
  BOLD.onUser(function(u){ me = u && u.email ? u.email.toLowerCase() : null; });
  BOLD.onAccess(start);
})();
