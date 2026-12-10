// The monitor: who consumes what on BOLD.OS (functions/monitor.js). On every page (layouts/base.njk), so a page
// needs nothing: its thing comes from its address (monitor-things.js), and the line at its top right says how many
// viewed and used it. For what's inside a page:
//   data-monitor="gpu:bold-a100-01"   counts as viewed once on screen for SECONDS ("#intro" is a part of the page's thing)
//   data-use="file"                   a click on it counts as using the page's thing (monitor-things.js DID)
// Links that leave the site and copy boxes (BOLD.copyBoxHtml) count as used by themselves.
// BOLD.monitor.page('project:abc') says what a page is when its address doesn't; page('') for nothing.
// Once a day a person and thing, kept in consumption/{uid:…}; nothing signed out.
(function(){
  var T = window.BoldThings, SECONDS = 10;
  if (!T) return;
  var esc = BOLD.escapeHtml, user = null, db = null, own = null, seconds = {}, done = null, day = '';
  var shell = document.getElementById('shell');

  function store(){ try { return firebase.firestore ? (db = db || firebase.firestore(BOLD.getApp())) : null; } catch (e){ return null; } }
  function pageThing(){
    if (own !== null && own.at === location.href.split('#')[0]) return own.thing;
    return T.pageThing(location.pathname, location.search, location.hash);
  }
  function thingOf(el){
    var v = el.getAttribute('data-monitor') || '';
    if (v.charAt(0) === '#') { var p = pageThing(); v = p ? p.split('#')[0] + v : ''; }
    return T.valid(v) ? v : '';
  }
  // Open to this person: signed in, and past the page's gate.
  function ready(){ return !!(user && store() && !(shell && shell.hidden)); }

  // ---------- recording ----------
  function dayKey(){ return 'boldMonitor:' + user.uid; }
  function load(){
    var d = new Date().toISOString().slice(0, 10);
    if (done && day === d) return;
    day = d; done = {}; seconds = {};
    try { var s = JSON.parse(localStorage.getItem(dayKey()) || '{}'); if (s.day === d) done = s.done || {}; } catch (e){}
  }
  function record(thing, how, did){
    if (!ready() || !T.valid(thing)) return;
    load();
    var k = how + ':' + (did || '') + ':' + encodeURIComponent(thing);
    if (done[k]) return;
    done[k] = 1;
    try { localStorage.setItem(dayKey(), JSON.stringify({ day: day, done: done })); } catch (e){}
    store().collection('consumption').doc(user.uid + ':' + k).set({ thing: thing, how: how, did: did || '', who: String(user.email || '').toLowerCase(),
      last: firebase.firestore.FieldValue.serverTimestamp() }).catch(function(err){ console.warn('[BOLD Monitor] not recorded', thing, err && err.code); });
  }
  // Half of it on screen, or enough of it to fill 40% of the window.
  function onScreen(el){
    var r = el.getBoundingClientRect(), h = window.innerHeight, w = window.innerWidth;
    var y = Math.min(r.bottom, h) - Math.max(r.top, 0), x = Math.min(r.right, w) - Math.max(r.left, 0);
    return y > 0 && x > 0 && (y >= r.height / 2 || y >= h * 0.4);
  }
  setInterval(function(){
    if (document.visibilityState === 'hidden' || !ready()) return;
    load();
    var now = {}, p = pageThing();
    if (p && !T.TYPES[T.parse(p).type].parts) now[p] = 1;
    Array.prototype.forEach.call(document.querySelectorAll('[data-monitor]'), function(el){ var t = thingOf(el); if (t && !now[t] && onScreen(el)) now[t] = 1; });
    Object.keys(now).forEach(function(t){
      seconds[t] = (seconds[t] || 0) + 1;
      if (seconds[t] >= SECONDS) record(t, 'viewed');
    });
    line();
  }, 1000);

  // What a click uses: the thing around it, or the page's.
  function used(e){
    var t = e.target.closest && e.target.closest('a[href], [data-use], .copy-btn');
    if (!t || t.closest('.masthead, .sidebar, footer, .mn-line')) return;
    var did = t.getAttribute('data-use') || (t.classList.contains('copy-btn') ? 'copied' : t.matches('a[href]') ? T.linkKind(t.href, location.host) : '');
    if (!did || T.BROWSER_DID.indexOf(did) < 0) return;
    var around = t.closest('[data-monitor]'), thing = (around && thingOf(around)) || pageThing(), p = T.parse(thing);
    if (p && p.type !== 'page' && !T.TYPES[p.type].viewsOnly) record(thing.split('#')[0], 'used', did);
  }
  document.addEventListener('click', used, true);
  document.addEventListener('auxclick', function(e){ if (e.button === 1) used(e); }, true);

  // ---------- the line: Viewed by 14 · Used by 5 ----------
  var box = null, at = '', unsub = null, open = false, data = null, projects = null;
  function ref(thing){ return store().collection('consumed').doc(T.areaOf(thing)).collection('things').doc(encodeURIComponent(thing)); }
  function when(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function line(){
    var thing = ready() ? pageThing() : '';
    if (thing === at) return;
    if (unsub) { unsub(); unsub = null; }
    at = thing; data = null; projects = null; open = false;
    draw();
    if (!thing) return;
    unsub = ref(thing).onSnapshot(function(s){ data = s.exists ? s.data() : null; if (!data || !data.used) open = false; draw(); }, function(){ data = null; draw(); });
  }
  function word(id, text, tip, button){
    var tag = button ? 'button' : 'span';
    return '<span class="mn-word"><' + tag + (button ? ' type="button" class="mn-used" aria-expanded="' + open + '" aria-controls="mnList"' : ' tabindex="0"') + ' aria-describedby="' + id + '">' + text + '</' + tag + '>' +
      '<span class="mn-tip" role="tooltip" id="' + id + '">' + esc(tip) + '</span></span>';
  }
  function listHtml(){
    var all = (data.by || []).map(function(x){ return Object.assign({}, x, { href: '' }); }).concat(projects || []).sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
    var hidden = projects === null ? 0 : Math.max(0, data.used - all.length);
    return '<div class="mn-list" id="mnList" role="dialog" aria-label="Used by"><div class="mn-title">Used by</div>' +
      (projects === null ? '<p class="mn-note">Loading&hellip;</p>' : '<ul>' + all.map(function(x){
        return '<li>' + (x.href ? '<a href="' + esc(x.href) + '">' + esc(x.name) + '</a>' : '<span>' + esc(x.name) + '</span>') +
          '<span class="mn-did">' + esc([T.DID[x.did] || 'used it', when(x.at)].filter(Boolean).join(' · ')) + '</span></li>';
      }).join('') + '</ul>' + (hidden ? '<p class="mn-note">And ' + hidden + ' you can’t see.</p>' : '')) +
      '<p class="mn-note"><a href="used.html">Everything on BOLD.OS</a></p></div>';
  }
  function draw(){
    if (!box) {
      var host = document.querySelector('.shell-main');
      if (!host) return;
      box = document.createElement('div'); box.className = 'mn-line';
      host.insertBefore(box, host.firstChild);
    }
    // Nobody yet, still: the words are there, so the page doesn't jump once somebody has.
    box.hidden = !at;
    if (!at) return;
    var p = T.parse(at), viewed = (data && data.viewed) || 0, n = (data && data.used) || 0, focus = document.activeElement && box.contains(document.activeElement) && document.activeElement.className;
    box.innerHTML = '<div class="mn-in">' + word('mnTipViewed', 'Viewed by ' + viewed, T.viewedTip()) +
      (T.TYPES[p.type].viewsOnly || p.type === 'page' ? '' : '<span class="mn-dot" aria-hidden="true">·</span>' + word('mnTipUsed', 'Used by ' + n, n ? T.usedTip(p.type) : T.usedTip(p.type).replace(' Click to see who.', ''), n > 0)) +
      (open && data ? listHtml() : '') + '</div>';
    if (focus === 'mn-used') { var b = box.querySelector('.mn-used'); if (b) b.focus(); }
  }
  function toggle(on){
    open = on; draw();
    if (!on || projects !== null || !data) return;
    var thing = at;
    (BOLD.can('projects', 'view') ? ref(thing).collection('by').doc('projects').get() : Promise.resolve(null)).then(function(s){ return s && s.exists ? s.data().list || [] : []; }, function(){ return []; })
      .then(function(l){ if (at !== thing) return; projects = l; draw(); });
  }
  document.addEventListener('click', function(e){
    var t = e.target.closest && e.target.closest('.mn-used');
    if (t) { toggle(!open); return; }
    if (open && box && !box.contains(e.target)) toggle(false);
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && open) { toggle(false); var b = box.querySelector('.mn-used'); if (b) b.focus(); }
  });

  BOLD.monitor = { page: function(thing){ own = { at: location.href.split('#')[0], thing: T.valid(thing) ? thing : '' }; } };
  BOLD.onUser(function(u){ if (user && (!u || u.uid !== user.uid)) { done = null; seconds = {}; at = ''; if (unsub) { unsub(); unsub = null; } data = null; draw(); } user = u || null; });
})();
