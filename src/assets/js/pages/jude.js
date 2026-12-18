// Chat (jude.html): talking to Jude (jude-chat.js, as on the home page), with the past ones on its left, under New
// chat, to open, go on with or delete; ?c=<id> is the one open. They're private conversations of theirs (conversations/{id}, source
// 'bold-llm', functions/bold-llm.js), whether begun here or on the home page, and followed live.
(function(){
  var esc = BOLD.escapeHtml;
  var box = document.getElementById('judeBox'), msg = document.getElementById('judeMsg'), past = document.getElementById('judePast'), more = document.getElementById('judeMore');
  if (!box || !BOLD.getAuth()) return;
  var db = null;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var FIRST = 20;
  var user = null, mine = null, on = false, chat = null, list = null, open = '', all = false, asked = 0, stop = null;
  function say(t){ msg.textContent = t || ''; msg.hidden = !t; }
  function ms(t){ return t && t.toMillis ? t.toMillis() : Number(t) || 0; }
  function at(d){ return ms(d.lastAt) || ms(d.at) || Date.now(); }
  function day(t){
    var d = new Date(t), now = new Date();
    return d.toDateString() === now.toDateString() ? 'today, ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2)
      : d.toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short' }, d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }));
  }
  function address(id){ try { history.replaceState(null, '', location.pathname + (id ? '?c=' + encodeURIComponent(id) : '')); } catch (e){} }

  // A question written on another page (page-owner.js), asked here at once: handed over in this tab, for a minute, never
  // in the address, so no link can ask Jude something for someone.
  function handed(){
    var x = null;
    try { x = JSON.parse(sessionStorage.getItem('boldAskJude') || 'null'); sessionStorage.removeItem('boldAskJude'); } catch (e){}
    return x && typeof x.text === 'string' && Date.now() - x.at < 60000 ? x.text.slice(0, 4000) : '';
  }

  function draw(){
    // Always first: a new one, the one open until another is.
    var fresh = '<li' + (open ? '' : ' class="is-current"') + '><a href="jude.html" id="judeNew"' + (open ? '' : ' aria-current="true"') + '>New chat</a></li>';
    if (!list) { past.innerHTML = fresh + '<li class="jude-none">Loading…</li>'; more.hidden = true; return; }
    var shown = all ? list : list.slice(0, FIRST);
    past.innerHTML = fresh + shown.map(function(d){
      return '<li' + (d.id === open ? ' class="is-current"' : '') + '><a href="jude.html?c=' + encodeURIComponent(d.id) + '" data-id="' + esc(d.id) + '" title="' + esc(d.title || 'Untitled') + '"' + (d.id === open ? ' aria-current="true"' : '') + '>' + esc(d.title || 'Untitled') + '</a>' +
        '<button type="button" class="btn-text" data-drop="' + esc(d.id) + '" aria-label="Delete “' + esc(d.title || 'Untitled') + '”">×</button><small>' + esc(day(at(d))) + '</small></li>';
    }).join('');
    more.hidden = list.length <= FIRST;
    more.textContent = all ? 'Show fewer' : 'Show all ' + list.length;
  }
  more.addEventListener('click', function(){ all = !all; draw(); });

  // What was said in one of theirs, from the server: its first message is the conversation's own.
  function show(id){
    var n = ++asked, ref = db.collection('conversations').doc(id), me = String(user.email || '').toLowerCase();
    open = id; address(id); draw(); say('Loading…');
    Promise.all([ref.get(), ref.collection('messages').orderBy('at').get()]).then(function(r){
      if (n !== asked) return;
      var d = r[0].exists ? r[0].data() : null;
      if (!d || d.source !== 'bold-llm' || String(d.createdBy || '').toLowerCase() !== me) throw { code: 'not-found' };
      say('');
      chat.show(id, [{ who: 'you', text: d.body || d.title || '' }].concat(r[1].docs.map(function(x){
        var m = x.data();
        return m.createdBy ? { who: 'you', text: m.body || '' } : { who: 'bold', text: m.body || '', id: x.id, actions: m.actions || [] };
      })));
      var last = box.querySelector('.ha-log > li:last-child');
      if (last) last.scrollIntoView({ block: 'nearest' });
      chat.focus();
    }).catch(function(err){
      if (n !== asked) return;
      open = ''; address(''); draw(); chat.reset();
      if (!err || (err.code !== 'not-found' && err.code !== 'permission-denied')) console.error('[BOLD Jude] opening a chat failed', err);
      say(err && (err.code === 'not-found' || err.code === 'permission-denied') ? 'That chat isn’t there, or isn’t yours.' : 'Couldn’t open that chat — try again.');
    });
  }
  function startNew(){ asked++; open = ''; address(''); say(''); chat.reset(); draw(); chat.focus(); }

  past.addEventListener('click', function(e){
    var a = e.target.closest('a'), x = e.target.closest('[data-drop]');
    if (a && !(e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); var to = a.getAttribute('data-id'); if (chat) { if (to) show(to); else startNew(); } return; }
    if (!x) return;
    var id = x.getAttribute('data-drop'), d = list.filter(function(y){ return y.id === id; })[0];
    BOLD.confirmAlways({ title: 'Delete this chat?', go: 'Delete', effects: ['Delete “' + ((d && d.title) || 'Untitled') + '” and everything said in it. This can’t be undone.'] }).then(function(ok){
      if (!ok) return;
      return db.collection('conversations').doc(id).delete().then(function(){ if (id === open) startNew(); });
    }).catch(function(err){ console.error('[BOLD Jude] deleting a chat failed', err); say('Couldn’t delete it — try again.'); });
  });

  BOLD.onUser(function(u){
    if (stop) { stop(); stop = null; }
    asked++; user = u; list = null; mine = null; draw();
    if (!u) return;
    var slack = '', who = u, me = String(u.email || '').toLowerCase();
    (u.providerData || []).forEach(function(p){ if (p.providerId === 'oidc.slack') slack = p.uid; });
    var theirs = function(){ return user === who; };
    db.collection('settings').doc('homeLetter').get().then(function(s){
      if (!theirs()) return;
      on = BoldJudeChat.firstOf(s.exists ? s.data() : {}) !== 'rules';
      say(''); box.hidden = false;
      if (!chat) chat = BoldJudeChat.mount(box, { user: function(){ return user; }, on: function(){ return on; }, mine: function(){ return mine; },
        onChange: function(id){ open = id; address(id); draw(); } });
      var want = new URLSearchParams(location.search).get('c') || '';
      if (/^[A-Za-z0-9_-]{1,80}$/.test(want)) { show(want); return; }
      chat.reset(); chat.focus();
      var q = handed(); if (q) chat.ask(q);
    }).catch(function(err){ console.error('[BOLD Jude] loading failed', err); if (theirs()) say('Couldn’t load the chat — reload to try again.'); });
    firebase.app().functions('europe-west2').httpsCallable('getMyProjects')().then(function(r){ if (theirs()) { mine = r.data || {}; if (chat) chat.drawStarters(); } }, function(){});
    if (!slack) { list = []; draw(); return; }   // theirs are found by their Slack account, as Conversations finds private ones
    stop = db.collection('conversations').where('readers', 'array-contains', slack).onSnapshot(function(snap){
      list = snap.docs.map(function(d){ return Object.assign({}, d.data(), { id: d.id }); }).filter(function(d){ return d.source === 'bold-llm' && String(d.createdBy || '').toLowerCase() === me; })
        .sort(function(a, b){ return at(b) - at(a); });
      draw();
    }, function(err){ console.error('[BOLD Jude] loading the past chats failed', err); list = []; draw(); });
  });
})();
