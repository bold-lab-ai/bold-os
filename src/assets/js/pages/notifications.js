// notifications.html (the masthead's bell; was requests.html, 2026-11-05). Three tabs, by #hash:
// - Inbox (#inbox, the default; #messages too): everything BOLD.OS told you, newest first: every Slack DM and note-to-you it sent,
//   and Conversations' (a reply where you are, a new conversation). notifications/{id}, yours alone
//   (firestore.rules); unread ones are highlighted. Opening one marks it read, as does being on the
//   page it points at (the bell settles it, bold.js); each can be marked read or unread, and all
//   read at once. Kept for good.
// - To do (#todo): everything on BOLD.OS waiting on you, from myRequests (functions/index.js),
//   each linking to where it's answered (a proposed project is only in the Inbox). It stays until it's done; the bell counts these.
// - Waiting (#waiting): what you asked that waits on someone else.
// What you hear of, here and on Slack, is in your profile's Settings (profile-notify.js); #settings goes there.
(function(){
  if (location.hash === '#settings') { location.replace('profile.html#settings'); return; }
  var body = document.getElementById('notificationsBody');
  if (!body || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml;
  // Inbox zero: the cat lives in the masthead now (eggs.js).
  var KINDS = { join: 'Joining BOLD', group: 'Changing group', letter: 'Recommendation letter', introduction: 'Introduction', supervision: 'Supervision meetings',
    agent: 'Agent acting', invite: 'Invitation', review: 'Internal Review', event: 'Event', hackathon: 'Hackathon', venue: 'Venue', proposal: 'Proposed change' };
  var SOURCES = [['', 'All'], ['bold', 'BOLD.OS'], ['conversations', 'Conversations'], ['slack', 'Slack']];
  var SOURCE_LABEL = { bold: 'BOLD.OS', conversations: 'Conversations', slack: 'Slack' };
  var reqs = null, reqError = false, notes = null, noteError = false, source = '', me = '';
  var db = function(){ return firebase.firestore(BOLD.getApp()); };
  var call = function(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name)(data || {}); };

  function when(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function ago(t){
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    if (s < 7 * 86400) return Math.round(s / 86400) + ' d ago';
    return when(t);
  }
  function names(ps){ return (ps || []).map(function(p){ return p.name; }).filter(Boolean).join(', '); }
  function reqHtml(x, toAnswer){
    var whom = toAnswer ? (x.by && x.by.name ? 'from ' + x.by.name : '') : 'waiting on ' + (names(x.on) || x.waiting || 'someone');
    var meta = [KINDS[x.kind] || 'Request', whom, (x.column === 'doing' ? 'under way since ' : 'since ') + when(x.since)].filter(Boolean).join(' · ');
    return '<li><a class="proj-title" href="' + esc(x.url) + '">' + (x.num ? '#' + x.num + ' ' : '') + esc(x.title) + '</a>' +
      '<span class="proj-meta">' + esc(meta) + '</span></li>';
  }
  function noteHtml(n){
    var label = SOURCE_LABEL[n.source] || 'BOLD.OS';
    return '<li class="nt-item' + (n.read ? '' : ' is-unread') + '"' + (n.read || !/^[a-z0-9-]+$/.test(n.feature || '') ? '' : ' data-monitor="notification:' + n.feature + '"') + ' data-id="' + esc(n.id) + '">' +
      (n.href ? '<a class="proj-title nt-text" href="' + esc(n.href) + '" data-open="' + esc(n.id) + '">' + esc(n.text) + '</a>' : '<span class="proj-title nt-text">' + esc(n.text) + '</span>') +
      '<span class="proj-meta">' + esc(label + ' · ' + ago(n.at)) +
      // A meeting about to start: Join, until it ends.
      (n.join && /^https:\/\//.test(n.join) && Date.now() < (n.endsAt || 0) ? ' · <a class="btn-text" href="' + esc(n.join) + '" target="_blank" rel="noopener">Join</a>' : '') +
      ' · <button type="button" class="btn-text nt-toggle" data-id="' + esc(n.id) + '">' + (n.read ? 'Mark unread' : 'Mark read') + '</button></span></li>';
  }
  function draw(){
    var forYou = (reqs && reqs.forYou) || [], byYou = (reqs && reqs.byYou) || [];
    var list = (notes || []).filter(function(n){ return !source || n.source === source; });
    var unread = (notes || []).filter(function(n){ return !n.read; }).length;
    var n = function(k){ return k ? ' (' + k + ')' : ''; };
    var reqPanel = function(id, items, toAnswer, none){
      return '<section class="profile-panel" id="' + id + '">' + (reqError ? '<p class="proj-msg">Couldn’t load these' + (reqError !== true ? ' (' + esc(reqError) + ')' : '') + ' — try reloading the page.</p>'
        : !reqs ? '<p class="proj-msg">Loading&hellip;</p>'
        // One item that can't be drawn is left out (and logged), not the whole list.
        : items.length ? '<ul class="proj-list">' + items.map(function(x){
            try { return reqHtml(x, toAnswer); } catch (e){ console.error('[BOLD Notifications] drawing a request failed', x, e); return ''; }
          }).join('') + '</ul>' : '<p class="proj-msg">' + none + '</p>') + '</section>';
    };
    body.innerHTML = '<nav class="guide-tabs profile-tabs" aria-label="Notifications">' +
        '<a class="guide-tab" href="#inbox">Inbox' + n(unread) + '</a>' +   // (N): unread, as To do's and Waiting's counts
        '<a class="guide-tab" href="#todo">To do' + n(forYou.length) + '</a>' +
        '<a class="guide-tab" href="#waiting">Waiting' + n(byYou.length) + '</a>' +
        '<a class="guide-tab" href="profile.html#settings">Settings</a></nav>' +
      '<section class="profile-panel" id="inbox">' +
        '<div class="nt-bar"><span class="nt-filter" role="group" aria-label="Show">' + SOURCES.map(function(s){
          return '<button type="button" class="btn-text nt-src' + (source === s[0] ? ' is-on' : '') + '" data-src="' + s[0] + '" aria-pressed="' + (source === s[0]) + '">' + esc(s[1]) + '</button>';
        }).join('') + '</span>' +
        '<button type="button" class="btn-text nt-all"' + (unread ? '' : ' disabled title="Nothing unread"') + '>Mark all read</button></div>' +
        (noteError ? '<p class="proj-msg">Couldn’t load your inbox — try reloading the page.</p>'
          : !notes ? '<p class="proj-msg">Loading&hellip;</p>'
          : (list.length ? '<ul class="proj-list nt-list">' + list.map(noteHtml).join('') + '</ul>'
          : '<p class="proj-msg">' + (source ? 'Nothing here yet.' : 'Nothing yet: what you choose to hear about in your profile’s Settings shows here.') + '</p>')) +
      '</section>' +
      reqPanel('todo', forYou, true, 'Nothing waiting on you.') +
      reqPanel('waiting', byYou, false, 'Nothing you asked is waiting.');
    showTab();
  }
  function showTab(){
    var want = ['#todo', '#waiting'].indexOf(location.hash) >= 0 ? location.hash.slice(1) : 'inbox';
    ['inbox', 'todo', 'waiting'].forEach(function(id){ var x = document.getElementById(id); if (x) x.hidden = id !== want; });
    Array.prototype.forEach.call(body.querySelectorAll('.guide-tab'), function(a){
      var on = a.getAttribute('href') === '#' + want;
      a.classList.toggle('is-current', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  window.addEventListener('hashchange', function(){
    if (location.hash === '#settings') { location.replace('profile.html#settings'); return; }
    showTab();
  });

  function setRead(ids, read){
    var b = db().batch();
    ids.forEach(function(id){ b.update(db().collection('notifications').doc(id), { read: read, readAt: Date.now() }); });
    return b.commit().catch(function(err){ console.error('[BOLD Notifications] marking read failed', err); });
  }
  body.addEventListener('click', function(e){
    var src = e.target.closest('.nt-src');
    if (src) { source = src.getAttribute('data-src'); draw(); return; }
    var t = e.target.closest('.nt-toggle');
    if (t) { var x = (notes || []).filter(function(n){ return n.id === t.getAttribute('data-id'); })[0]; if (x) setRead([x.id], !x.read); return; }
    if (e.target.closest('.nt-all')) { setRead((notes || []).filter(function(n){ return !n.read; }).map(function(n){ return n.id; }), true); return; }
    var open = e.target.closest('[data-open]');
    if (open) {
      var n = (notes || []).filter(function(x){ return x.id === open.getAttribute('data-open'); })[0];
      if (n && !n.read) { e.preventDefault(); setRead([n.id], true).then(function(){ location.href = open.getAttribute('href'); }); }
    }
  });

  var unsub = null, asked = 0;
  BOLD.onUser(function(user){
    var mine = ++asked;
    if (unsub) { unsub(); unsub = null; }
    reqs = null; notes = null; reqError = noteError = false;
    if (!user) return;
    me = String(user.email || '').toLowerCase();
    draw();
    // A failure to load says why; one while drawing what loaded isn't a failure to load.
    firebase.app().functions('europe-west2').httpsCallable('myRequests')().then(function(r){
      if (mine !== asked) return;
      reqs = r.data || {};
      try { if (BOLD.setTodoCount) BOLD.setTodoCount((reqs.forYou || []).length); draw(); }
      catch (e){ console.error('[BOLD Notifications] drawing your requests failed', e); }
    }, function(err){
      if (mine !== asked) return;
      console.error('[BOLD Notifications] loading your requests failed', err);
      reqError = (err && (err.code || err.message)) ? String(err.code || '') + (err.message ? ': ' + err.message : '') : true;
      draw();
    });
    // Theirs, newest first (sorted here: the query needs no index of its own).
    unsub = db().collection('notifications').where('to', '==', me).onSnapshot(function(s){
      notes = s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
      draw();
    }, function(err){ console.error('[BOLD Notifications] loading your messages failed', err); noteError = true; draw(); });
  });
})();
