// Sofya's trial (experiment-sofya.html; functions/sofya-watch.js): everything it would have said, and some of its
// silences, for whoever may edit Agents to mark (sofya-watch.js), how it's doing, and, for PIs and admins, the switch
// (settings/sofyaWatch).
(function(){
  var esc = BOLD.escapeHtml, top = document.getElementById('swTop'), listEl = document.getElementById('swList'), tabs = document.getElementById('swTabs');
  if (!listEl || !BOLD.getAuth()) return;
  var list = null, on = null, me = null, started = false, error = '';
  function quiet(){ return location.hash === '#quiet'; }
  function when(t){ return new Date(t || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function count(f){ return (list || []).filter(f).length; }
  function marked(m){ return count(function(r){ return r.mark === m; }); }
  function plural(n, one, many){ return n + ' ' + (n === 1 ? one : many); }
  function draw(){
    tabs.hidden = !BoldWatch.may();
    var whoEl = document.getElementById('swWho');
    if (whoEl) whoEl.textContent = BoldWatch.who();
    Array.prototype.forEach.call(tabs.children, function(a){
      var is = a.getAttribute('href') === (quiet() ? '#quiet' : '#spoke');
      a.classList.toggle('is-current', is);
      if (is) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (!BoldWatch.may()) { top.innerHTML = ''; listEl.innerHTML = '<p class="proj-msg">Only ' + esc(BoldWatch.who()) + ' see this.</p>'; return; }
    if (error) { listEl.innerHTML = '<p class="proj-msg">' + esc(error) + '</p>'; return; }
    if (list === null) return;
    var yes = marked('useful'), no = marked('not'), missed = marked('missed'), waiting = count(function(r){ return r.state === 'spoke' && !r.mark; });
    top.innerHTML = '<p class="sw-score"><strong>' + (yes + no ? yes + ' of ' + (yes + no) + ' useful' : 'None marked yet') + '</strong>' +
      (waiting ? ' · ' + waiting + ' to mark' : '') + (missed ? ' · ' + plural(missed, 'time', 'times') + ' it should have spoken' : '') + '</p>' +
      (on === null ? '' : '<p class="sw-switch">' + (on ? 'Sofya is reading what’s new.' : 'The trial is off.') + ' <button type="button" class="btn-box" id="swSwitch">' + (on ? 'Stop the trial' : 'Start the trial') + '</button></p>');
    var shown = list.filter(function(r){ return quiet() ? r.sample : r.state === 'spoke'; });
    listEl.innerHTML = shown.length ? '<ul class="proj-list sw-list">' + shown.map(function(r){
      var href = r.kind === 'project' ? 'project.html#id=' + encodeURIComponent(r.project) : 'conversations.html#post=' + encodeURIComponent(r.pid) + (r.mid ? '&msg=' + encodeURIComponent(r.mid) : '');
      return '<li data-sw="' + esc(r.id) + '"><div><a class="proj-title" href="' + href + '">' + esc(r.title || 'Untitled') + '</a>' +
        '<span class="proj-meta">' + (r.kind === 'project' ? 'New project' : 'Message') + ' · ' + esc(r.name) + ' · ' + when(r.at) + '</span>' +
        (r.excerpt ? '<blockquote class="sw-quote">' + esc(r.excerpt) + '</blockquote>' : '') +
        '<div class="sw-box">' + (r.state === 'spoke' ? '<p class="sw-who">Sofya</p>' : '') + BoldWatch.bodyHtml(r) + '</div></div></li>';
    }).join('') + '</ul>' : '<p class="proj-msg">' + (quiet() ? 'Nothing yet.' : 'It hasn’t wanted to say anything yet.') + '</p>';
  }
  function start(){
    if (started || !BoldWatch.may()) { draw(); return; }
    started = true;
    var db = firebase.firestore(BOLD.getApp()), fail = function(err){ console.error('[BOLD Watch] loading failed', err); error = 'Couldn’t load the trial. Try reloading the page.'; draw(); };
    BoldWatch.col().orderBy('at', 'desc').limit(300).onSnapshot(function(s){ list = BoldWatch.keep(s); draw(); }, fail);
    // The switch: PIs and admins only.
    if (BOLD.isFullWrite()) db.doc('settings/sofyaWatch').onSnapshot(function(d){ on = (d.data() || {}).on === true; draw(); }, fail);
  }
  top.addEventListener('click', function(e){
    if (!e.target.closest('#swSwitch')) return;
    var to = !on;
    BOLD.confirmAlways({ title: to ? 'Start the trial?' : 'Stop the trial?', go: to ? 'Start' : 'Stop', effects: to
      ? ['Let Sofya read every new message in open conversations, and every new project, without asking whoever wrote it. Its requests are logged for training', 'Show ' + BoldWatch.who() + ' what it would have said. It posts nothing']
      : ['Sofya stops reading what’s new. What it has said so far stays here'] }).then(function(ok){
      if (ok) return firebase.firestore(BOLD.getApp()).doc('settings/sofyaWatch').set({ on: to, updatedBy: me, updatedAt: Date.now() });
    }).catch(function(err){ console.error('[BOLD Watch] switching failed', err); window.alert('Couldn’t save that — try again.'); });
  });
  window.addEventListener('hashchange', draw);
  BOLD.onUser(function(u){ me = u && u.email ? u.email.toLowerCase() : null; });
  BOLD.onAccess(start);
})();
