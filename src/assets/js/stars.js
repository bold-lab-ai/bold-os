// Pinned and recent (stars.js): a person's own quick way back to what they work on.
// The star in the masthead marks the current page (BoldThings' thing for its address);
// recent follows what you've had on screen. Both are theirs alone — stars/{uid}/things/{key}
// and recents/{uid}/things/{key}, { thing, name, at } — read and written only by them
// (firestore.rules), and shown in the sidebar's Starred and Recent groups (shell-open.njk).
// A starred or recent thing opens its page (BoldThings TYPES' href); one they can no longer
// view opens to its page, which says why.
(function(){
  var T = window.BoldThings;
  if (!T || !window.BOLD) return;
  var db = null, me = null, unsubStars = null, unsubRecents = null, trimming = false;
  var stars = {}, recents = {};
  var RECENT_LIMIT = 40, SHOW = 12;

  function log(err){ console.warn('[BOLD Pinned]', err && (err.code || err.message) || err); }
  function store(){ try { return firebase.firestore ? (db = db || firebase.firestore(BOLD.getApp())) : null; } catch (e){ return null; } }
  function thing(){ return T.pageThing(location.pathname, location.search, location.hash); }
  function keyOf(t){ var p = T.parse(t); return p ? p.key : ''; }
  function hrefOf(t){
    var p = T.parse(t); if (!p) return '#';
    try { var h = T.TYPES[p.type].href ? T.TYPES[p.type].href(p.id, {}, p.part) : ''; return h || (p.type === 'page' ? (/\.[a-z]+$/i.test(p.id) ? p.id : p.id + '.html') : '#'); }
    catch (e){ return '#'; }
  }
  // The page's name, its <title> without the site's own tag.
  function cleanTitle(title){
    var t = String(title || '').replace(/\s*[|·]\s*BOLD\s*\.?\s*(OS|Lab)\b.*$/i, '').trim();
    return t || 'BOLD.OS';
  }
  function order(map){
    return Object.keys(map).map(function(k){ return map[k]; }).sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  }

  /* ---------- the star in the masthead ---------- */
  var starBtn = document.getElementById('mastStar');
  function drawStar(){
    if (!starBtn) return;
    var t = me ? thing() : '';
    if (!t) { starBtn.hidden = true; return; }
    var on = !!stars[keyOf(t)];
    starBtn.hidden = false;
    starBtn.classList.toggle('is-on', on);
    starBtn.title = on ? 'Unstar this' : 'Star this';
    starBtn.setAttribute('aria-label', on ? 'Unstar this' : 'Star this');
    starBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function toggleStar(){
    var t = thing(); if (!t || !me) return;
    var k = keyOf(t); if (!k) return;
    var d = store(); if (!d) return;
    var ref = d.collection('stars').doc(me.uid).collection('things').doc(k);
    if (stars[k]) ref.delete().catch(log);
    else ref.set({ thing: t, name: cleanTitle(document.title), at: Date.now() }).catch(log);
  }

  /* ---------- recent: what this page is, once per visit ---------- */
  function record(){
    var t = thing(); if (!t || !me) return;
    var k = keyOf(t); if (!k) return;
    try {
      var key = 'boldRecent:' + me.uid + ':' + k, now = Date.now();
      if (now - Number(localStorage.getItem(key) || 0) < 5 * 60000) return;
      localStorage.setItem(key, String(now));
    } catch (e){}
    var d = store(); if (!d) return;
    d.collection('recents').doc(me.uid).collection('things').doc(k)
      .set({ thing: t, name: cleanTitle(document.title), at: Date.now() }).catch(log);
  }

  /* ---------- the sidebar's Starred and Recent groups ---------- */
  function fillGroup(sel, map){
    var group = document.querySelector(sel); if (!group) return;
    var list = order(map).slice(0, SHOW);
    var cur = thing();
    group.hidden = !list.length;
    Array.prototype.forEach.call(group.querySelectorAll('.nav-sub[data-loaded]'), function(a){ a.remove(); });
    list.forEach(function(e){
      var a = document.createElement('a');
      a.className = 'nav-link nav-sub'; a.setAttribute('data-loaded', '');
      a.href = hrefOf(e.thing); a.textContent = e.name || e.thing; a.title = e.name || e.thing;
      if (e.thing === cur) a.classList.add('active');
      a.addEventListener('click', function(){ var s = document.getElementById('shell'); if (s && s.classList.contains('is-nav-open')) s.classList.remove('is-nav-open'); });
      group.appendChild(a);
    });
  }
  // Recents is what you've had on screen: keep it to the last handful.
  function trimRecents(){
    if (trimming || !me) return;
    var list = order(recents); if (list.length <= RECENT_LIMIT) return;
    trimming = true;
    var d = store(), uid = me.uid;
    Promise.all(list.slice(RECENT_LIMIT).map(function(e){
      return d.collection('recents').doc(uid).collection('things').doc(keyOf(e.thing)).delete();
    })).then(function(){ trimming = false; }).catch(function(){ trimming = false; });
  }

  function stop(){
    if (unsubStars) { try { unsubStars(); } catch (e){} unsubStars = null; }
    if (unsubRecents) { try { unsubRecents(); } catch (e){} unsubRecents = null; }
    stars = {}; recents = {}; me = null;
    ['[data-nav-stars]', '[data-nav-recents]'].forEach(function(sel){ var g = document.querySelector(sel); if (g) g.hidden = true; });
    if (starBtn) starBtn.hidden = true;
  }
  function start(user){
    stop();
    me = user && user.uid ? user : null;
    if (!me || !store()) { drawStar(); return; }
    var d = store();
    unsubStars = d.collection('stars').doc(me.uid).collection('things').onSnapshot(function(s){
      stars = {}; s.docs.forEach(function(x){ stars[x.id] = x.data(); });
      fillGroup('[data-nav-stars]', stars); drawStar();
    }, log);
    unsubRecents = d.collection('recents').doc(me.uid).collection('things').onSnapshot(function(s){
      recents = {}; s.docs.forEach(function(x){ recents[x.id] = x.data(); });
      fillGroup('[data-nav-recents]', recents); trimRecents();
    }, log);
    record();
    drawStar();
  }

  BOLD.onUser(start);
  if (starBtn) starBtn.addEventListener('click', toggleStar);

  // The pure parts, for tests.
  BOLD.stars = { cleanTitle: cleanTitle, order: order, hrefOf: hrefOf };
})();
