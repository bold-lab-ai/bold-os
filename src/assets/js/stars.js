// Pinned and recent (stars.js): a person's own quick way back to what they work on. Each item is
// an exact page — its address (file + query + hash), so a board card on a project is its own entry,
// not the project — named from the page's <title>. The star in the masthead marks the current page;
// the star on a row (list.js, projects.js) marks that row's page without opening it (BOLD.stars.toggle).
// Both are theirs alone — stars/{uid}/things/{key} and recents/{uid}/things/{key}, { href, name, at } —
// read and written only by them (firestore.rules), and shown in the sidebar's Starred and Recent groups
// (shell-open.njk), most recent first. An entry opens its exact page; one you can no longer view opens to
// it, which says why. The groups only redraw when what's shown actually changes, so the list doesn't jump.
(function(){
  if (!window || !window.BOLD) return;
  var db = null, me = null, unsubStars = null, unsubRecents = null, trimming = false;
  var stars = {}, recents = {}, lastSig = {};
  var RECENT_LIMIT = 40, SHOW = 12;

  function log(err){ console.warn('[BOLD Pinned]', err && (err.code || err.message) || err); }
  function store(){ try { return firebase.firestore ? (db = db || firebase.firestore(BOLD.getApp())) : null; } catch (e){ return null; } }
  // Pure: an address (or the current page, when none) → its exact page as a relative address:
  // the file + query + hash. The site is flat (files at the root), so the file is the last path segment,
  // which also drops a preview's base (…/pr-79/project.html → project.html).
  function norm(a){
    var s = (a == null) ? (location.pathname + location.search + location.hash) : String(a);
    var hash = '', q = '', i = s.indexOf('#');
    if (i >= 0) { hash = s.slice(i + 1); s = s.slice(0, i); }
    i = s.indexOf('?'); if (i >= 0) { q = s.slice(i + 1); s = s.slice(0, i); }
    var segs = s.split('/').filter(Boolean), file = segs.length ? segs[segs.length - 1] : 'index.html';
    if (!/\.html$/.test(file)) file += '.html';   // GitHub Pages serves both
    return file + (q ? '?' + q : '') + (hash ? '#' + hash : '');
  }
  // The current page's exact address, '' for a page that's never monitored (a form, your profile, …):
  // those aren't pinned or recent. BoldThings' NEVER says which (functions/monitor-things.js).
  function addr(){
    var a = norm(null), file = a.split(/[?#]/)[0];
    var N = window.BoldThings && window.BoldThings.NEVER;
    if (Array.isArray(N) && N.indexOf(file) >= 0) return '';
    return a;
  }
  function keyOf(a){ return encodeURIComponent(norm(a == null ? null : a)); }
  // The page's name, its <title> without the site's own tag.
  function cleanTitle(title){
    var t = String(title || '').replace(/\s*[|·]\s*BOLD\s*\.?\s*(OS|Lab)\b.*$/i, '').trim();
    return t || 'BOLD.OS';
  }
  // Pure: the name a page's title gives an entry, '' if the stored one already says it.
  function nameFor(stored, title){
    var n = cleanTitle(title);
    return stored && stored.name === n ? '' : n;
  }
  function order(map){
    return Object.keys(map).map(function(k){ return map[k]; }).sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  }

  /* ---------- the star in the masthead ---------- */
  var starBtn = document.getElementById('mastStar');
  function drawStar(){
    if (!starBtn) return;
    var t = me ? addr() : '';
    if (!t) { starBtn.hidden = true; return; }
    var on = !!stars[keyOf(null)], lbl = on ? 'Unstar this' : 'Star this';
    starBtn.hidden = false;
    starBtn.classList.toggle('is-on', on);
    starBtn.title = lbl; starBtn.setAttribute('aria-label', lbl); starBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  // Star an exact page (the current one, or a row's): theirs alone, shown under Starred at once.
  function toggle(target, name){
    if (!me) return;
    var k = keyOf(target == null ? null : target); if (!k) return;
    var d = store(); if (!d) return;
    var ref = d.collection('stars').doc(me.uid).collection('things').doc(k);
    if (stars[k]) ref.delete().catch(log);
    else ref.set({ href: norm(target == null ? null : target), name: name || cleanTitle(document.title), at: Date.now() }).catch(log);
  }
  function toggleStar(){ toggle(null); }
  function isStarred(target){ return !!(me && stars[keyOf(target == null ? null : target)]); }
  function paintStars(){ try { document.dispatchEvent(new CustomEvent('bold:stars')); } catch (e){} }

  /* ---------- recent: the current page, once per visit ---------- */
  function record(){
    if (!me) return;
    var k = keyOf(null); if (!k) return;
    try {
      var key = 'boldRecent:' + me.uid + ':' + k, now = Date.now();
      if (now - Number(localStorage.getItem(key) || 0) < 5 * 60000) return;
      localStorage.setItem(key, String(now));
    } catch (e){}
    var d = store(); if (!d) return;
    d.collection('recents').doc(me.uid).collection('things').doc(k)
      .set({ href: addr(), name: cleanTitle(document.title), at: Date.now() }).catch(log);
  }

  // The page's own name, once its data has set it: its entries take it. Its `at` is kept, so
  // correcting a name doesn't reshuffle the list; a no-op while the entries already say it.
  function settleNames(){
    if (!me) return;
    var k = keyOf(null); if (!k) return;
    var d = store(); if (!d) return;
    var r = recents[k], nr = r ? nameFor(r, document.title) : '';
    if (nr) d.collection('recents').doc(me.uid).collection('things').doc(k).set({ href: addr(), name: nr, at: r.at || Date.now() }).catch(log);
    var s = stars[k], ns = s ? nameFor(s, document.title) : '';
    if (ns) d.collection('stars').doc(me.uid).collection('things').doc(k).set({ href: addr(), name: ns, at: s.at || Date.now() }).catch(log);
  }

  /* ---------- the sidebar's Starred and Recent groups ---------- */
  // Draw only when what's shown (the entries, their names, which is current) has changed: a snapshot
  // that says nothing new doesn't wipe and re-append the links, so the list doesn't jump.
  function fillGroup(sel, map){
    var group = document.querySelector(sel); if (!group) return;
    var list = order(map).slice(0, SHOW), cur = addr();
    var sig = list.length ? list.map(function(e){ return (e.name || e.href) + '|' + e.href + '|' + (e.href === cur ? '1' : '0'); }).join('\n') : '';
    if (sig !== lastSig[sel]) {
      lastSig[sel] = sig;
      Array.prototype.forEach.call(group.querySelectorAll('.nav-sub[data-loaded]'), function(a){ a.remove(); });
      list.forEach(function(e){
        var a = document.createElement('a');
        a.className = 'nav-link nav-sub'; a.setAttribute('data-loaded', '');
        a.href = e.href || '#'; a.textContent = e.name || e.href; a.title = e.name || e.href;
        if (e.href === cur) a.classList.add('active');
        a.addEventListener('click', function(){ var s = document.getElementById('shell'); if (s && s.classList.contains('is-nav-open')) s.classList.remove('is-nav-open'); });
        group.appendChild(a);
      });
    }
    group.hidden = !list.length;
  }
  // Recents is what you've had on screen: keep it to the last handful, and drop anything with no
  // exact page (an entry from before it was kept per page).
  function trimRecents(){
    if (trimming || !me) return;
    var list = order(recents);
    var dead = list.filter(function(e){ return !e.href; });
    var over = list.length - dead.length > RECENT_LIMIT ? list.slice(RECENT_LIMIT) : [];
    var toDelete = dead.concat(over);
    if (!toDelete.length) return;
    trimming = true;
    var d = store(), uid = me.uid;
    Promise.all(toDelete.map(function(e){
      return d.collection('recents').doc(uid).collection('things').doc(keyOf(e.href || e.thing)).delete();
    })).then(function(){ trimming = false; }).catch(function(){ trimming = false; });
  }

  function stop(){
    if (unsubStars) { try { unsubStars(); } catch (e){} unsubStars = null; }
    if (unsubRecents) { try { unsubRecents(); } catch (e){} unsubRecents = null; }
    stars = {}; recents = {}; lastSig = {}; me = null;
    ['[data-nav-stars]', '[data-nav-recents]'].forEach(function(sel){ var g = document.querySelector(sel); if (g) g.hidden = true; });
    if (starBtn) starBtn.hidden = true;
    paintStars();
  }
  function start(user){
    stop();
    me = user && user.uid ? user : null;
    if (!me || !store()) { drawStar(); return; }
    var d = store();
    unsubStars = d.collection('stars').doc(me.uid).collection('things').onSnapshot(function(s){
      stars = {}; s.docs.forEach(function(x){ var v = x.data(); if (v && v.href) stars[x.id] = v; });
      fillGroup('[data-nav-stars]', stars); drawStar(); paintStars(); settleNames();
    }, log);
    unsubRecents = d.collection('recents').doc(me.uid).collection('things').onSnapshot(function(s){
      recents = {}; s.docs.forEach(function(x){ var v = x.data(); if (v && v.href) recents[x.id] = v; });
      fillGroup('[data-nav-recents]', recents); trimRecents(); settleNames();
    }, log);
    record();
    drawStar();
  }

  // A page's own <title>, set when its data loads: the current page's entries take it.
  (function(){
    var el = document.querySelector('title');
    if (el && window.MutationObserver) new MutationObserver(settleNames).observe(el, { childList: true, characterData: true, subtree: true });
  })();

  BOLD.onUser(start);
  if (starBtn) starBtn.addEventListener('click', toggleStar);

  // For the rows (list.js, projects.js): a row's star, its state, and the exact-page helpers.
  BOLD.stars = {
    cleanTitle: cleanTitle, order: order, nameFor: nameFor, norm: norm, addr: addr,
    isStarred: isStarred, toggle: toggle,
    starSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.6l2.47 5.01 5.53.8-4 3.9.94 5.5L12 16.9l-4.94 2.6.94-5.5-4-3.9 5.53-.8z"/></svg>'
  };
})();
