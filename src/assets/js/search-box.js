// The search box: in the masthead (partials/masthead.njk) and any [data-search-box],
// shown to whoever is signed in (base.njk loads search-rank.js then this).
//
// Two-tier scalable autocomplete (GitHub / Notion / Algolia style):
//   Tier 1 (0ms local): site pages (from #sidebar + core utility pages, filtered by BOLD.can),
//     `in:<scope>` filter operator completion into a removable scope chip, per-user recent
//     searches, and an LRU + prefix-refinement cache (0 network calls while narrowing a
//     complete prefix).
//   Tier 2 (scalable server index): debounced, sequence-guarded calls to `searchSuggest`
//     (functions/search-index.js, O(K) Firestore inverted index) with a bounded metadata-only
//     fallback if the function is not yet deployed.
//
// Shortcuts: `/` or `⌘K` / `Ctrl+K` focuses; `Tab` (or `→` at end) autocompletes inline ghost
// text, scope chips, or highlighted suggestions without navigating; `↑`/`↓` moves in-place;
// `Enter` submits full search by default or opens the highlighted jump-to match.
window.BoldSearch = (function(){
  var esc = (window.BOLD && BOLD.escapeHtml) || function(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  };
  var rank = function(){ return window.BoldSearchRank || null; };

  // Where one can search: key, label, access area, and the pages that belong to it.
  var SCOPES = [
    { key: 'boldiquette', label: 'BOLDiquette', area: 'boldiquette', pages: /^boldiquette\.html$/ },
    { key: 'guides', label: 'How to', area: 'guides', pages: /^guides?\.html$/ },
    { key: 'skills', label: 'Agent skills', area: 'skills', pages: /^skills?\.html$/ },
    { key: 'events', label: 'Events', area: 'events', pages: /^(events?|session|talk|calendar|event-.*)\.html$/ },
    { key: 'rota', label: 'Group meetings', area: 'events', pages: /^group-meetings\.html$/ },
    { key: 'projects', label: 'Projects', area: 'projects', areaWhat: 'titles', pages: /^(projects?|project-meetings|projects-register)\.html$/ },
    { key: 'problems', label: 'Problem Bank', area: 'problem-bank', pages: /^problems?\.html$/ },
    { key: 'benchmarks', label: 'Evaluator releases', area: 'problem-bank', pages: /^benchmarks\.html$/ },
    { key: 'gpu-servers', label: 'GPU servers', area: 'gpu-servers', pages: /^gpu-servers?\.html$/ },
    { key: 'people', label: 'People', area: 'people', pages: /^(people|person|join-requests)\.html$/ },
    { key: 'partnerships', label: 'Partnerships', area: 'partnerships', pages: /^partnerships\.html$/ },
    { key: 'board', label: 'Internal Review', area: 'ml-cycle', pages: /^(audit-board|how-to-submit-a-paper)\.html$/ },
    { key: 'conversations', label: 'Conversations', area: 'conversations', pages: /^conversations\.html$/ },
    { key: 'comments', label: 'Comments', area: 'guides', pages: /^comments\.html$/ },
  ];
  // The lists with the shared pages (collections.js), before Conversations and Comments.
  if (window.BoldCollections && BoldCollections.all) {
    SCOPES.splice.apply(SCOPES, [SCOPES.length - 2, 0].concat(BoldCollections.all.filter(function(d){ return d.own; }).map(function(d){
      return { key: d.key, label: d.title, area: d.area || d.key, pages: { test: function(p){ return p === d.page || p === d.itemPage; } } };
    })));
  }

  var SCOPE_BADGE = {
    page: 'Page', boldiquette: 'BOLDiquette', guides: 'How to', skills: 'Skill',
    events: 'Event', rota: 'Group meeting', projects: 'Project', problems: 'Problem',
    benchmarks: 'Evaluator', 'gpu-servers': 'GPU server', people: 'Person',
    partnerships: 'Partnership', board: 'Review', conversations: 'Conversation', comments: 'Comment',
  };
  function scopeBadge(key){
    if (SCOPE_BADGE[key]) return SCOPE_BADGE[key];
    var s = scope(key);
    return s ? s.label : 'Match';
  }

  function scope(key){ return SCOPES.filter(function(s){ return s.key === key; })[0] || null; }
  function canScope(s){
    if (!s) return false;
    if (!window.BOLD || typeof BOLD.can !== 'function') return true;
    // Before access loads, don't hide everything; once loaded, respect settings/access.
    if (typeof BOLD.myGroup === 'function' && !BOLD.myGroup()) return true;
    return BOLD.can(s.area || s.key, s.areaWhat || 'view');
  }
  function visibleScopes(){ return SCOPES.filter(canScope); }

  // The section the page you're on belongs to, or null.
  function here(){
    var page = (location.pathname || '').split('/').pop() || 'index.html';
    if (page === 'search.html') return scope(new URLSearchParams(location.search).get('in'));
    return SCOPES.filter(function(s){ return s.pages && s.pages.test(page); })[0] || null;
  }

  // "in:skills foo" → { q: 'foo', in: 'skills' }. Kept compatible with pages/search.js.
  function parse(text){
    var s = String(text || '');
    var m = /(^|\s)in:(\S+)/i.exec(s);
    var key = m && scope(m[2].toLowerCase()) ? m[2].toLowerCase() : '';
    return { q: (key ? s.replace(m[0], ' ') : s).replace(/\s+/g, ' ').trim(), in: key };
  }

  // Live draft parser for the autocomplete box:
  // Detects incomplete `in:` / `in:<prefix>` operator at the end of input, OR completed `in:<scope> `.
  function parseDraft(text){
    var raw = String(text || '');
    var scopes = visibleScopes();
    // 1. Trailing `in:<partial>` (no trailing space yet): show scope operator completions.
    var trailing = /(^|\s)in:([^\s]*)$/i.exec(raw);
    if (trailing) {
      var pref = trailing[2].toLowerCase();
      var before = raw.slice(0, trailing.index).trim();
      var matches = scopes.filter(function(s){
        if (!pref) return true;
        var k = s.key.toLowerCase(), l = s.label.toLowerCase();
        return k.indexOf(pref) === 0 || l.indexOf(pref) === 0 || k.indexOf(pref) !== -1 || l.indexOf(pref) !== -1;
      }).sort(function(a, b){
        var ap = a.key.indexOf(pref) === 0 || a.label.toLowerCase().indexOf(pref) === 0 ? 0 : 1;
        var bp = b.key.indexOf(pref) === 0 || b.label.toLowerCase().indexOf(pref) === 0 ? 0 : 1;
        return ap - bp || a.label.localeCompare(b.label);
      });
      return { mode: 'scope', prefix: pref, rest: before, tokenStart: trailing.index + trailing[1].length, matches: matches };
    }
    // 2. Completed `in:<validKey>` followed by whitespace: promote cleanly to a scope chip.
    var done = /(^|\s)in:([a-z0-9-]+)(?=\s)/i.exec(raw);
    if (done) {
      var k = done[2].toLowerCase(), sc = scope(k);
      if (sc && canScope(sc)) {
        var rest = (raw.slice(0, done.index) + ' ' + raw.slice(done.index + done[0].length)).replace(/\s+/g, ' ').trimStart();
        return { mode: 'promote', scope: sc, rest: rest };
      }
    }
    return { mode: 'query', q: raw.trim(), raw: raw };
  }

  function href(q, key){ return 'search.html?q=' + encodeURIComponent(q) + (key ? '&in=' + encodeURIComponent(key) : ''); }

  // ---------- Tier 1: Local site pages (from #sidebar + utility pages, 0ms) ----------
  var EXTRA_PAGES = [
    { title: 'Home', where: 'BOLD.OS', href: 'index.html', area: 'boldiquette', aliases: 'dashboard letter' },
    { title: 'Your profile', where: 'Account', href: 'profile.html', area: 'profile', aliases: 'account details bio' },
    { title: 'Notifications', where: 'Inbox', href: 'notifications.html', area: 'profile', aliases: 'inbox bell alerts' },
    { title: 'GPU servers', where: 'Compute', href: 'gpu-servers.html', area: 'gpu-servers', aliases: 'gpus nodes hardware' },
    { title: 'Group meetings', where: 'Events · Rota', href: 'group-meetings.html', area: 'events', aliases: 'rota presenters' },
    { title: 'Comments', where: 'Activity', href: 'comments.html', area: 'guides', aliases: 'threads feedback' },
    { title: 'Changes', where: 'Site', href: 'changelog.html', area: 'changelog', aliases: 'proposals branches history' },
    { title: 'Used', where: 'Monitor', href: 'used.html', area: 'people', aliases: 'analytics views' },
    { title: 'Settings', where: 'Admin', href: 'settings.html', area: 'settings', fullWrite: true, aliases: 'pilots features keys' },
  ];

  function collectLocalPages(){
    var seen = {}, out = [];
    var add = function(title, where, url, aliases){
      title = String(title || '').replace(/\s+/g, ' ').trim();
      url = String(url || '').trim();
      if (!title || !url || url === '#' || seen[url]) return;
      seen[url] = true;
      out.push({ id: 'page:' + url, scope: 'page', title: title, where: where || 'Page', text: aliases || '', href: url, boost: 98, isPage: true });
    };
    var nav = document.getElementById('sidebar');
    if (nav) {
      var groups = nav.querySelectorAll('.nav-group');
      Array.prototype.forEach.call(groups, function(g){
        if (g.hidden) return;
        var headEl = g.querySelector('.nav-group-label');
        var gLabel = headEl ? headEl.textContent.trim() : '';
        if (headEl && headEl.tagName === 'A' && !headEl.hidden) {
          var gh = headEl.getAttribute('href');
          if (gh && !/^https?:/.test(gh)) add(gLabel, 'Section', gh, '');
        }
        var subs = g.querySelectorAll('a.nav-link');
        Array.prototype.forEach.call(subs, function(a){
          if (a.hidden) return;
          var ah = a.getAttribute('href');
          if (!ah || /^https?:/.test(ah)) return;
          var label = a.textContent.trim();
          add(label, gLabel && gLabel !== label ? gLabel : 'Section', ah, gLabel);
        });
      });
    }
    var accessLoaded = window.BOLD && typeof BOLD.myGroup === 'function' && !!BOLD.myGroup();
    EXTRA_PAGES.forEach(function(p){
      if (p.fullWrite) {
        // Show Settings only when Settings button in masthead is visible (PI/admin).
        var ms = document.getElementById('mastSettings');
        if (!ms || ms.hidden) return;
      } else if (accessLoaded && window.BOLD && BOLD.can && !BOLD.can(p.area, 'view')) {
        return;
      }
      add(p.title, p.where, p.href, p.aliases);
    });
    return out;
  }

  // ---------- Per-user recent searches (localStorage) ----------
  var MAX_RECENT = 6;
  function recentKey(){
    var e = '';
    try {
      var h = window.BOLD && BOLD.authHint && BOLD.authHint();
      e = (h && h.e) || '';
    } catch (err){}
    return 'boldSearchRecent:' + (e || 'anon');
  }
  function loadRecent(){
    try {
      var raw = JSON.parse(localStorage.getItem(recentKey()) || '[]');
      return Array.isArray(raw) ? raw.filter(function(r){ return r && typeof r.q === 'string' && r.q.trim(); }).slice(0, MAX_RECENT) : [];
    } catch (e){ return []; }
  }
  function saveRecent(q, scopeKey){
    q = String(q || '').trim();
    if (!q) return;
    scopeKey = scopeKey || '';
    var list = loadRecent().filter(function(r){ return !(r.q.toLowerCase() === q.toLowerCase() && (r.scope || '') === scopeKey); });
    list.unshift({ q: q, scope: scopeKey, at: Date.now() });
    try { localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, MAX_RECENT))); } catch (e){}
  }
  function removeRecent(q, scopeKey){
    var list = loadRecent().filter(function(r){ return !(r.q === q && (r.scope || '') === (scopeKey || '')); });
    try { localStorage.setItem(recentKey(), JSON.stringify(list)); } catch (e){}
  }

  // ---------- Tier 1 Client LRU + Prefix-Refinement Cache ----------
  var CACHE_MAX = 40, CACHE_TTL = 90 * 1000;
  function makeCache(){
    var map = {}, order = [];
    function sig(){ return (window.BOLD && BOLD.accessSig ? BOLD.accessSig('search') : '') || 'default'; }
    function norm(s){ return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
    function makeKey(sc, q){ return sig() + '|' + (sc || '') + '|' + norm(q); }
    function get(sc, q){
      var k = makeKey(sc, q), entry = map[k];
      if (!entry) return null;
      if (Date.now() - entry.at > CACHE_TTL) { delete map[k]; return null; }
      return entry;
    }
    function set(sc, q, items, complete){
      var k = makeKey(sc, q);
      if (!map[k]) {
        order.push(k);
        while (order.length > CACHE_MAX) { var old = order.shift(); delete map[old]; }
      }
      map[k] = { items: items || [], complete: !!complete, at: Date.now() };
    }
    // Look for a shorter prefix in cache:
    // - If `complete === true`, we already have EVERY match and need 0 network calls!
    // - If `complete === false`, we can still show instant optimistic results while fetching.
    function findPrefix(sc, q){
      var n = norm(q);
      for (var l = n.length - 1; l >= 2; l--){
        var hit = get(sc, n.slice(0, l));
        if (hit) return hit;
      }
      return null;
    }
    return { get: get, set: set, findPrefix: findPrefix, clear: function(){ map = {}; order = []; } };
  }

  // ---------- Tier 1.5: Precomputed localStorage catalog (stale-while-revalidate, <2ms typing) ----------
  var CATALOG_STALE_MS = 2 * 60 * 1000;
  var catalogState = { sig: '', etag: '', truncated: true, at: 0, items: [], loaded: false };
  var catalogInFlight = null;

  function catalogSig(){
    return (window.BOLD && BOLD.accessSig ? BOLD.accessSig('search') : '') || 'anon';
  }
  function catalogStorageKey(sig){ return 'boldSearchCatalogV2:' + (sig || catalogSig()); }

  function hydrateCatalogFromStorage(){
    var sig = catalogSig();
    if (catalogState.loaded && catalogState.sig === sig) return catalogState;
    try {
      var raw = JSON.parse(localStorage.getItem(catalogStorageKey(sig)) || 'null');
      if (raw && Array.isArray(raw.items)) {
        catalogState = {
          sig: sig, etag: raw.etag || '', truncated: !!raw.truncated,
          at: raw.at || 0, items: raw.items, loaded: true,
        };
        return catalogState;
      }
    } catch (e){}
    if (catalogState.sig !== sig) {
      catalogState = { sig: sig, etag: '', truncated: true, at: 0, items: [], loaded: false };
    }
    return catalogState;
  }

  function saveCatalogToStorage(sig, next){
    catalogState = {
      sig: sig, etag: next.etag || '', truncated: !!next.truncated,
      at: Date.now(), items: next.items || [], loaded: true,
    };
    try {
      localStorage.setItem(catalogStorageKey(sig), JSON.stringify({
        etag: catalogState.etag, truncated: catalogState.truncated,
        at: catalogState.at, items: catalogState.items,
      }));
    } catch (e){}
    return catalogState;
  }

  function defaultCatalogCall(etag){
    if (serverState === 'fallback') return Promise.reject({ code: 'fallback' });
    if (!window.firebase || !firebase.app || !firebase.functions) return Promise.reject({ code: 'no-sdk' });
    var fn = firebase.app().functions('europe-west2').httpsCallable('searchSuggest');
    return fn({ action: 'catalog', etag: etag || '' }).then(function(r){
      serverState = 'ok';
      return r.data || { etag: '', truncated: true, items: [] };
    }, function(err){
      var code = String((err && err.code) || '');
      if (/not-found|unimplemented|unavailable|internal|failed-precondition/i.test(code) || !code) {
        serverState = 'fallback';
      }
      throw err;
    });
  }

  function ensureCatalog(catalogFn, fallbackFn){
    var cur = hydrateCatalogFromStorage();
    if (cur.loaded && cur.at && Date.now() - cur.at < CATALOG_STALE_MS) return Promise.resolve(cur);
    if (catalogInFlight) return catalogInFlight;
    var sig = cur.sig;
    var call = catalogFn || defaultCatalogCall;
    var fb = fallbackFn || loadFallbackCatalog;
    catalogInFlight = Promise.resolve().then(function(){
      return call(cur.etag);
    }).then(function(res){
      if (res && res.unchanged && cur.loaded) {
        return saveCatalogToStorage(sig, { etag: res.etag || cur.etag, truncated: !!res.truncated, items: cur.items });
      }
      var list = (res && Array.isArray(res.items)) ? res.items : [];
      return saveCatalogToStorage(sig, { etag: (res && res.etag) || '', truncated: !!(res && res.truncated), items: list });
    }, function(){
      return fb().then(function(all){
        return saveCatalogToStorage(sig, { etag: 'fb', truncated: true, items: Array.isArray(all) ? all : [] });
      }, function(){ return cur; });
    }).finally(function(){ catalogInFlight = null; });
    return catalogInFlight;
  }

  // ---------- Tier 2 Backend (`searchSuggest`) + Bounded Metadata Fallback ----------
  var serverState = 'unknown';   // 'unknown' | 'ok' | 'fallback'
  var fallbackCatalogPromise = null;
  var FALLBACK_TTL = 5 * 60 * 1000;
  var FALLBACK_LIMIT = 150;

  function defaultSuggestCall(q, scopeKey, limit){
    if (serverState === 'fallback') return Promise.reject({ code: 'fallback' });
    if (!window.firebase || !firebase.app || !firebase.functions) return Promise.reject({ code: 'no-sdk' });
    var fn = firebase.app().functions('europe-west2').httpsCallable('searchSuggest');
    return fn({ q: q, scope: scopeKey || '', limit: limit || 8 }).then(function(r){
      serverState = 'ok';
      return r.data || { suggestions: [], complete: false };
    }, function(err){
      var code = String((err && err.code) || '');
      if (/not-found|unimplemented|unavailable|internal|failed-precondition/i.test(code) || !code) {
        serverState = 'fallback';
      }
      throw err;
    });
  }

  function plainShort(t){
    return String(t || '').replace(/@\[([^\]]+)\]\((?:U[A-Z0-9]+|agent:[a-z]+)\)/g, '@$1')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_>#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
  }

  // Lightweight bounded metadata fallback (ONLY runs if `searchSuggest` isn't deployed yet).
  // Cached in sessionStorage keyed by BOLD.accessSig('search') so it loads at most once per 5 min.
  function loadFallbackCatalog(){
    var sig = (window.BOLD && BOLD.accessSig ? BOLD.accessSig('search') : '') || 'anon';
    var storeKey = 'boldSearchFallbackV1:' + sig;
    try {
      var cached = JSON.parse(sessionStorage.getItem(storeKey) || 'null');
      if (cached && cached.at && Date.now() - cached.at < FALLBACK_TTL && Array.isArray(cached.items)) {
        return Promise.resolve(cached.items);
      }
    } catch (e){}
    if (fallbackCatalogPromise) return fallbackCatalogPromise;
    if (!window.firebase || !firebase.firestore || !window.BOLD || !BOLD.getApp) return Promise.resolve([]);
    var db;
    try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return Promise.resolve([]); }

    var jobs = [];
    var push = function(arr, scopeKey, title, where, text, url, boost){
      title = plainShort(title);
      if (!title || !url) return;
      arr.push({ id: scopeKey + ':' + url, scope: scopeKey, title: title, where: plainShort(where), text: plainShort(text), href: url, boost: boost || 70 });
    };
    var can = function(area, what){ return !BOLD.can || BOLD.can(area, what || 'view'); };

    if (can('boldiquette')) jobs.push(db.collection('handbook').limit(20).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){
        var x = d.data(), u = d.id === 'boldiquette' ? 'boldiquette.html' : 'index.html', name = x.title || d.id;
        push(out, 'boldiquette', name, 'BOLDiquette', x.description, u, 95);
        (x.parts || []).forEach(function(p){ push(out, 'boldiquette', p.title, name + (p.section ? ' › ' + p.section : ''), '', u + '#' + p.id, 94); });
      });
      return out;
    }).catch(function(){ return []; }));

    if (can('guides')) jobs.push(db.collection('guides').limit(FALLBACK_LIMIT).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){
        var x = d.data(), u = BOLD.guideHref ? BOLD.guideHref(d.id) : 'guide.html?guide=' + encodeURIComponent(d.id), name = x.title || d.id;
        var w = BOLD.GUIDE_AREAS && BOLD.GUIDE_AREAS[d.id] ? 'Service desk' : 'How to';
        push(out, 'guides', name, w, x.description, u, 90);
        (x.parts || []).forEach(function(p){ push(out, 'guides', p.title, name + (p.section ? ' › ' + p.section : ''), '', u + '#p-' + p.id, 89); });
      });
      return out;
    }).catch(function(){ return []; }));

    if (can('skills')) jobs.push(db.collection('skills').limit(FALLBACK_LIMIT).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){ var x = d.data(); push(out, 'skills', x.title || x.name || d.id, 'Skill', x.description, 'skill.html?skill=' + encodeURIComponent(d.id), 82); });
      return out;
    }).catch(function(){ return []; }));

    if (can('events') && BOLD.visibleLevels) jobs.push(db.collection('events').where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels()).limit(FALLBACK_LIMIT).get().then(function(s){
      var out = [];
      s.docs.filter(function(d){ return d.data().page !== 'group-meetings.html'; }).forEach(function(d){
        var x = d.data();
        push(out, 'events', x.title, 'Event' + (x.place ? ' · ' + x.place : ''), x.place, x.page || 'event.html?event=' + encodeURIComponent(d.id), 78);
      });
      return out;
    }).catch(function(){ return []; }));

    if (can('gpu-servers')) jobs.push(db.collection('gpuServers').limit(FALLBACK_LIMIT).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){ var x = d.data(); push(out, 'gpu-servers', x.name || d.id, ['GPU server', x.gpuModel, x.location].filter(Boolean).join(' · '), x.hostname, 'gpu-server.html?id=' + encodeURIComponent(d.id), 78); });
      return out;
    }).catch(function(){ return []; }));

    if (can('people')) jobs.push(Promise.all([db.collection('members').limit(FALLBACK_LIMIT).get(), db.collection('people').limit(FALLBACK_LIMIT).get().catch(function(){ return { docs: [] }; })]).then(function(r){
      var ids = {}, out = [];
      r[1].docs.forEach(function(d){ var e = String(d.data().email || '').toLowerCase(); if (e) ids[e] = d.id; });
      r[0].docs.forEach(function(d){
        var x = d.data(), id = ids[String(x.email || d.id).toLowerCase()];
        if (!x.name) return;
        push(out, 'people', x.name, [x.role, x.institution].filter(Boolean).join(' · ') || 'Member', [x.basedIn, x.interests].join(' '), id ? 'person.html?id=' + encodeURIComponent(id) : 'people.html', 85);
      });
      return out;
    }).catch(function(){ return []; }));

    if (can('partnerships')) jobs.push(db.collection('partnerships').limit(FALLBACK_LIMIT).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){ var x = d.data(); push(out, 'partnerships', x.name || d.id, 'Partnership', x.contribution, 'partnerships.html#' + encodeURIComponent(d.id), 74); });
      return out;
    }).catch(function(){ return []; }));

    if (can('projects', 'titles') && firebase.functions) jobs.push(firebase.app().functions('europe-west2').httpsCallable('getAllProjects')({}).then(function(r){
      var d = r.data || {}, out = [];
      [].concat(d.ongoing || [], d.submission || [], d.planned || [], d.completed || []).slice(0, FALLBACK_LIMIT).forEach(function(p){
        push(out, 'projects', p.title, 'Project' + (p.owner ? ' · ' + p.owner : ''), (p.keywords || []).join(' '),
          'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : ''), 86);
      });
      return out;
    }).catch(function(){ return []; }));

    if (window.BoldCollections && BoldCollections.all && window.BoldLists) {
      BoldCollections.all.filter(function(d){ return d.own && can(d.area); }).forEach(function(d){
        jobs.push(BoldLists.get(db, d).then(function(rows){
          var out = [];
          rows.slice(0, FALLBACK_LIMIT).forEach(function(r){ push(out, d.key, r.title, d.title, r.data && r.data.description, r.href, 76); });
          return out;
        }).catch(function(){ return []; }));
      });
    }

    fallbackCatalogPromise = Promise.all(jobs).then(function(lists){
      var all = [].concat.apply([], lists);
      try { sessionStorage.setItem(storeKey, JSON.stringify({ at: Date.now(), items: all })); } catch (e){}
      return all;
    }).finally(function(){ fallbackCatalogPromise = null; });
    return fallbackCatalogPromise;
  }

  function rankItems(items, q, limit){
    var R = rank();
    if (!R || !q) return [];
    var scored = R.rank(items, q, { prefixLast: true, minPrefix: q.length === 1 ? 1 : 2, fuzzy: q.length >= 4, useBoost: true });
    if (scored.some(function(h){ return !h.partial; })) scored = scored.filter(function(h){ return !h.partial; });
    var seen = {}, out = [];
    for (var i = 0; i < scored.length && out.length < (limit || 6); i++){
      var it = scored[i].item;
      if (seen[it.href]) continue;
      seen[it.href] = true;
      out.push(it);
    }
    return out;
  }

  function highlightTitle(text, q){
    var R = rank();
    if (!R || !q) return esc(text);
    return R.highlight(text, q, esc, function(m){ return '<mark>' + m + '</mark>'; }, { prefixLast: true, minPrefix: q.length === 1 ? 1 : 2, fuzzy: q.length >= 4 });
  }

  // ---------- Mount one [data-search-box] ----------
  var nextBoxId = 0;

  function mount(box, opts){
    opts = opts || {};
    var cur = here();
    var boxId = ++nextBoxId;
    var menuId = 'msMenu-' + boxId;
    var isSearchPage = ((location.pathname || '').split('/').pop() === 'search.html');
    var cache = makeCache();
    var suggestFn = opts.suggestFn || defaultSuggestCall;
    var fallbackFn = opts.fallbackFn || loadFallbackCatalog;
    // If tests inject a custom suggestFn without catalogFn, don't hit real Firebase in background.
    var catalogFn = opts.catalogFn || (opts.suggestFn ? null : defaultCatalogCall);
    var navigate = opts.navigate || function(url){ location.href = url; };
    var getLocalPages = opts.localPages || collectLocalPages;
    var debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : 180;

    box.innerHTML =
      '<form class="ms-form" action="search.html" role="search">' +
        '<div class="ms-field">' +
          '<span class="ms-chip" hidden>' +
            '<span class="ms-chip-label"></span>' +
            '<button type="button" class="ms-chip-x" aria-label="Remove section filter">&times;</button>' +
          '</span>' +
          '<div class="ms-input-wrap">' +
            '<div class="ms-ghost" aria-hidden="true"><span class="ms-ghost-typed"></span><span class="ms-ghost-rest"></span></div>' +
            '<input class="ms-input" name="q" type="search" role="combobox" aria-label="Search BOLD.OS" ' +
              'aria-autocomplete="list" aria-expanded="false" aria-controls="' + menuId + '" autocomplete="off" spellcheck="false">' +
          '</div>' +
          '<button type="button" class="ms-clear" aria-label="Clear search" hidden>&times;</button>' +
          '<kbd class="ms-key" aria-hidden="true">/</kbd>' +
        '</div>' +
      '</form>' +
      '<div class="ms-menu" id="' + menuId + '" role="listbox" aria-label="Search suggestions" hidden></div>';

    var form = box.querySelector('.ms-form');
    var field = box.querySelector('.ms-field');
    var chipEl = box.querySelector('.ms-chip');
    var chipLabel = box.querySelector('.ms-chip-label');
    var chipX = box.querySelector('.ms-chip-x');
    var input = box.querySelector('.ms-input');
    var ghostTyped = box.querySelector('.ms-ghost-typed');
    var ghostRest = box.querySelector('.ms-ghost-rest');
    var clearBtn = box.querySelector('.ms-clear');
    var menu = box.querySelector('.ms-menu');

    var activeScope = null;          // scope object when chip is active
    var rows = [];                   // selectable items currently rendered
    var active = -1;                 // -1 = default submit; 0..rows.length-1 = highlighted option
    var open = false;
    var composing = false;
    var remoteItems = [];            // latest server/fallback matches for current query
    var loading = false;
    var reqSeq = 0;
    var debounceTimer = null;
    var loadTimer = null;
    var ghostCompletion = null;      // { rest, full, kind: 'text'|'scope', scopeObj? }
    var lastPointer = { x: -1, y: -1 };
    var keyboardNav = false;

    function updatePlaceholder(){
      if (activeScope) input.placeholder = 'Search ' + activeScope.label + '…';
      else input.placeholder = 'Search BOLD.OS…';
    }
    function syncChip(){
      if (activeScope) {
        chipLabel.textContent = activeScope.label;
        chipEl.hidden = false;
        field.classList.add('has-chip');
      } else {
        chipLabel.textContent = '';
        chipEl.hidden = true;
        field.classList.remove('has-chip');
      }
      clearBtn.hidden = !(input.value || activeScope);
      updatePlaceholder();
    }
    function setScope(sc){
      activeScope = sc && canScope(sc) ? sc : null;
      syncChip();
    }

    // Initialize from URL on search.html (preserve both query and `in=` scope chip).
    if (isSearchPage) {
      var sp = new URLSearchParams(location.search);
      var parsedInit = parse(sp.get('q') || '');
      input.value = parsedInit.q;
      var initKey = parsedInit.in || sp.get('in') || '';
      if (initKey && scope(initKey)) setScope(scope(initKey));
      else syncChip();
    } else {
      syncChip();
    }

    function setOpen(next){
      open = !!next;
      menu.hidden = !open;
      input.setAttribute('aria-expanded', open ? 'true' : 'false');
      field.classList.toggle('is-open', open);
      if (!open) {
        active = -1;
        input.removeAttribute('aria-activedescendant');
        clearGhost();
      }
    }

    function clearGhost(){
      ghostCompletion = null;
      ghostTyped.textContent = '';
      ghostRest.textContent = '';
    }

    function updateGhost(){
      if (!open || composing || document.activeElement !== input || input.scrollLeft > 0) { clearGhost(); return; }
      var val = input.value;
      if (!val) { clearGhost(); return; }
      try {
        if (input.selectionStart !== val.length || input.selectionEnd !== val.length) { clearGhost(); return; }
      } catch (e){}

      // Case 1: typing `in:<prefix>` -> inline complete `in:<scopeKey>`.
      var draft = parseDraft(val);
      if (draft.mode === 'scope') {
        var target = (active >= 0 && rows[active] && rows[active].kind === 'scope') ? rows[active].scopeObj : draft.matches[0];
        if (target && draft.prefix && target.key.indexOf(draft.prefix) === 0 && target.key.length > draft.prefix.length) {
          var rest = target.key.slice(draft.prefix.length);
          ghostCompletion = { rest: rest, full: target.key, kind: 'scope', scopeObj: target };
          ghostTyped.textContent = val;
          ghostRest.textContent = rest;
          return;
        }
        clearGhost();
        return;
      }

      // Case 2: inline prefix completion against highlighted jump-to row or top jump-to match.
      var R = rank();
      if (!R || !R.inlineCompletion) { clearGhost(); return; }
      var cand = null;
      if (active >= 0 && rows[active] && rows[active].completeText) {
        cand = R.inlineCompletion(val, rows[active].completeText);
      } else {
        for (var i = 0; i < rows.length; i++){
          if (rows[i].kind === 'jump' && rows[i].completeText) {
            cand = R.inlineCompletion(val, rows[i].completeText);
            if (cand) break;
          }
        }
      }
      if (cand) {
        ghostCompletion = { rest: cand.rest, full: cand.full, kind: 'text' };
        ghostTyped.textContent = val;
        ghostRest.textContent = cand.rest;
      } else {
        clearGhost();
      }
    }

    // Update highlighted row IN PLACE (zero DOM destruction on hover or ArrowUp/ArrowDown).
    function setActive(idx, fromKey){
      var prev = active;
      active = (idx >= 0 && idx < rows.length) ? idx : -1;
      if (prev === active) { updateGhost(); return; }
      if (prev >= 0) {
        var prevEl = menu.querySelector('.ms-row[data-i="' + prev + '"]');
        if (prevEl) { prevEl.classList.remove('is-active'); prevEl.setAttribute('aria-selected', 'false'); }
      }
      if (active >= 0) {
        var nextEl = menu.querySelector('.ms-row[data-i="' + active + '"]');
        if (nextEl) {
          nextEl.classList.add('is-active');
          nextEl.setAttribute('aria-selected', 'true');
          input.setAttribute('aria-activedescendant', nextEl.id);
          if (fromKey && nextEl.scrollIntoView) nextEl.scrollIntoView({ block: 'nearest' });
        }
      } else {
        input.removeAttribute('aria-activedescendant');
      }
      updateGhost();
    }

    // Merge Tier 1 local pages + precomputed localStorage catalog + Tier 2 deep server matches cleanly.
    function mergedMatches(q){
      var scopeKey = activeScope ? activeScope.key : '';
      var pool = [];
      if (!scopeKey) pool = pool.concat(getLocalPages());
      var cat = hydrateCatalogFromStorage();
      if (cat.items.length) {
        pool = pool.concat(scopeKey ? cat.items.filter(function(x){ return x.scope === scopeKey; }) : cat.items);
      }
      if (remoteItems.length) {
        pool = pool.concat(scopeKey ? remoteItems.filter(function(x){ return x.scope === scopeKey; }) : remoteItems);
      }
      return rankItems(pool, q, 6);
    }

    function needsDeepServer(q, sc){
      var cat = hydrateCatalogFromStorage();
      if (!catalogFn && opts.suggestFn) return true; // unit tests injecting suggestFn directly
      if (!cat.loaded || cat.truncated) return true;
      if (sc === 'comments' || sc === 'conversations') return true;
      // If local catalog already gives strong matches (4+), skip per-keystroke roundtrip for instant UX!
      var localHits = mergedMatches(q);
      return localHits.length < 4;
    }

    function rowKey(r){
      return r ? [r.kind, r.href || '', r.scopeKey || '', r.q || ''].join('|') : '';
    }

    function renderMenu(){
      var prevKey = active >= 0 && rows[active] ? rowKey(rows[active]) : '';
      var val = input.value;
      var draft = parseDraft(val);
      rows = [];
      var html = '';

      function addGroup(title){ html += '<div class="ms-group-head">' + esc(title) + '</div>'; }
      function addRow(r){
        var idx = rows.length;
        rows.push(r);
        var id = menuId + '-opt-' + idx;
        var extra = r.del ? '<button type="button" class="ms-recent-del" data-del-q="' + esc(r.q) + '" data-del-s="' + esc(r.scopeKey || '') + '" aria-label="Remove recent search" title="Remove">&times;</button>' : '';
        var hint = r.hint ? '<span class="ms-hint">' + esc(r.hint) + '</span>' : '';
        var badge = r.badge ? '<span class="ms-badge">' + esc(r.badge) + '</span>' : '';
        html += '<div role="option" id="' + id + '" class="ms-row ms-row-' + esc(r.kind) + '" data-i="' + idx + '" aria-selected="false">' +
          '<div class="ms-row-main">' +
            '<span class="ms-row-title">' + r.titleHtml + '</span>' +
            (r.subHtml ? '<span class="ms-row-sub">' + r.subHtml + '</span>' : '') +
          '</div>' +
          '<div class="ms-row-meta">' + badge + hint + extra + '</div>' +
        '</div>';
      }

      if (draft.mode === 'scope') {
        addGroup('Filter by section');
        if (draft.matches.length) {
          draft.matches.slice(0, 8).forEach(function(s){
            addRow({
              kind: 'scope', scopeObj: s, scopeKey: s.key, rest: draft.rest,
              titleHtml: esc(s.label),
              subHtml: '',
              badge: 'in:' + s.key,
              hint: 'Tab',
            });
          });
        } else {
          html += '<div class="ms-empty">No section matches “' + esc(draft.prefix) + '”.</div>';
        }
      } else if (!draft.q) {
        // Zero-state (focused empty box): current section shortcut, recent searches, quick jump.
        if (cur && !activeScope && canScope(cur)) {
          addRow({
            kind: 'scope', scopeObj: cur, scopeKey: cur.key, rest: '',
            titleHtml: 'Filter to <strong>' + esc(cur.label) + '</strong>',
            badge: 'in:' + cur.key,
            hint: 'Tab',
          });
        }
        var recents = loadRecent().slice(0, 4);
        if (recents.length) {
          addGroup('Recent searches');
          recents.forEach(function(rc){
            var sc = rc.scope ? scope(rc.scope) : null;
            addRow({
              kind: 'recent', q: rc.q, scopeKey: sc ? sc.key : '', completeText: rc.q,
              href: href(rc.q, sc ? sc.key : ''),
              titleHtml: esc(rc.q),
              badge: sc ? 'in ' + sc.label : '',
              del: true,
            });
          });
        }
        if (!activeScope) {
          var currentFile = (location.pathname || '').split('/').pop() || 'index.html';
          var quick = getLocalPages().filter(function(p){ return p.href !== currentFile; }).slice(0, 4);
          if (quick.length) {
            addGroup('Quick jump');
            quick.forEach(function(p){
              addRow({
                kind: 'jump', href: p.href, completeText: p.title,
                titleHtml: esc(p.title),
                subHtml: p.where && p.where !== 'Page' ? esc(p.where) : '',
                badge: 'Page',
              });
            });
          }
        }
        if (!rows.length) {
          html += '<div class="ms-empty">Type to search' + (activeScope ? ' ' + esc(activeScope.label) : ' BOLD.OS') + ', or type <code>in:</code> to filter.</div>';
        }
      } else {
        // Active query autocomplete mode: Top jump-to matches (max 6) + compact search action (1–2 rows).
        var matches = mergedMatches(draft.q);
        if (matches.length) {
          addGroup(activeScope ? 'Top matches in ' + activeScope.label : 'Top matches');
          matches.forEach(function(m){
            var sub = m.where && m.where !== scopeBadge(m.scope) ? esc(m.where) : '';
            addRow({
              kind: 'jump', href: m.href, scopeKey: m.scope, completeText: m.title,
              titleHtml: highlightTitle(m.title, draft.q),
              subHtml: sub,
              badge: scopeBadge(m.scope),
              hint: '↵',
            });
          });
        } else if (loading) {
          html += '<div class="ms-status">Searching…</div>';
        }
        addGroup('Search');
        var primaryScope = activeScope ? activeScope.key : '';
        addRow({
          kind: 'search', q: draft.q, scopeKey: primaryScope,
          href: href(draft.q, primaryScope),
          titleHtml: 'Search for “<strong>' + esc(draft.q) + '</strong>”',
          badge: activeScope ? 'in ' + activeScope.label : 'Everywhere',
          hint: '↵',
        });
        if (!activeScope && cur && canScope(cur)) {
          addRow({
            kind: 'search', q: draft.q, scopeKey: cur.key,
            href: href(draft.q, cur.key),
            titleHtml: 'Search for “<strong>' + esc(draft.q) + '</strong>”',
            badge: 'in ' + cur.label,
          });
        }
      }

      html += '<div class="ms-foot" aria-hidden="true">' +
        '<span><kbd>Tab</kbd> complete</span>' +
        '<span><kbd>↑</kbd><kbd>↓</kbd> move</span>' +
        '<span><kbd>↵</kbd> open</span>' +
        '<span><code>in:</code> filter</span>' +
      '</div>';

      menu.innerHTML = html;

      // Preserve user's keyboard selection across async server updates (never yank highlight!).
      var nextActive = -1;
      if (draft.mode === 'scope' && rows.length) {
        nextActive = 0;
      } else if (prevKey) {
        for (var i = 0; i < rows.length; i++){
          if (rowKey(rows[i]) === prevKey) { nextActive = i; break; }
        }
      }
      active = -1;
      if (nextActive >= 0) setActive(nextActive, false);
      else {
        input.removeAttribute('aria-activedescendant');
        updateGhost();
      }
    }

    function scheduleFetch(q){
      clearTimeout(debounceTimer);
      clearTimeout(loadTimer);
      loading = false;
      var sc = activeScope ? activeScope.key : '';
      if (!q || q.length < 2) {
        remoteItems = [];
        reqSeq++;
        renderMenu();
        return;
      }

      // 1. Exact cache hit -> 0 network requests!
      var exact = cache.get(sc, q);
      if (exact) {
        remoteItems = exact.items;
        renderMenu();
        return;
      }

      // 2. Prefix-refinement cache hit:
      //    If a shorter prefix returned the COMPLETE set, refine locally with 0 network calls!
      //    Otherwise show optimistic filtered items immediately while debouncing server call.
      var pref = cache.findPrefix(sc, q);
      if (pref) {
        remoteItems = pref.items;
        renderMenu();
        if (pref.complete) return;
      } else {
        renderMenu();
      }

      // 3. Instant localStorage catalog hit: if full catalog already satisfied the query locally,
      //    avoid burning a Cloud Function roundtrip on every keystroke!
      if (!needsDeepServer(q, sc)) {
        reqSeq++;
        return;
      }

      var mySeq = ++reqSeq;
      debounceTimer = setTimeout(function(){
        if (mySeq !== reqSeq) return;
        loadTimer = setTimeout(function(){
          if (mySeq === reqSeq && !mergedMatches(q).length) { loading = true; renderMenu(); }
        }, 220);

        suggestFn(q, sc, 8).then(function(res){
          clearTimeout(loadTimer);
          if (mySeq !== reqSeq) return;
          loading = false;
          var list = (res && Array.isArray(res.suggestions)) ? res.suggestions : [];
          cache.set(sc, q, list, !!(res && res.complete));
          remoteItems = list;
          if (open) renderMenu();
        }, function(){
          // Graceful bounded fallback if `searchSuggest` is not yet deployed or unreachable.
          return fallbackFn().then(function(all){
            clearTimeout(loadTimer);
            if (mySeq !== reqSeq) return;
            loading = false;
            var filtered = sc ? all.filter(function(x){ return x.scope === sc; }) : all;
            var ranked = rankItems(filtered, q, 12);
            cache.set(sc, q, ranked, ranked.length < 12);
            remoteItems = ranked;
            if (open) renderMenu();
          }, function(){
            clearTimeout(loadTimer);
            if (mySeq !== reqSeq) return;
            loading = false;
            if (open) renderMenu();
          });
        });
      }, debounceMs);
    }

    function applyScopeChoice(sc, restText){
      setScope(sc);
      input.value = restText || '';
      clearBtn.hidden = !(input.value || activeScope);
      remoteItems = [];
      setOpen(true);
      scheduleFetch(input.value.trim());
      input.focus();
    }

    function acceptTextCompletion(text, optionalScopeKey){
      if (optionalScopeKey && scope(optionalScopeKey)) setScope(scope(optionalScopeKey));
      input.value = text;
      clearBtn.hidden = !(input.value || activeScope);
      try { input.setSelectionRange(text.length, text.length); } catch (e){}
      setOpen(true);
      scheduleFetch(text.trim());
      input.focus();
    }

    function executeRow(r){
      if (!r) return;
      if (r.kind === 'scope') {
        applyScopeChoice(r.scopeObj, r.rest);
        return;
      }
      if (r.kind === 'search' || r.kind === 'recent') {
        saveRecent(r.q, r.scopeKey);
        setOpen(false);
        navigate(r.href);
        return;
      }
      if (r.kind === 'jump' && r.href) {
        if (input.value.trim()) saveRecent(input.value.trim(), activeScope ? activeScope.key : '');
        setOpen(false);
        navigate(r.href);
      }
    }

    function submitDefault(){
      var draft = parseDraft(input.value);
      if (draft.mode === 'scope') {
        if (draft.matches[0]) applyScopeChoice(draft.matches[0], draft.rest);
        return;
      }
      if (draft.mode === 'promote') {
        applyScopeChoice(draft.scope, draft.rest);
        return;
      }
      var p = parse(input.value);
      var q = p.q;
      var scKey = p.in || (activeScope ? activeScope.key : '');
      if (!q) return;
      saveRecent(q, scKey);
      setOpen(false);
      navigate(href(q, scKey));
    }

    function onInputChange(){
      clearBtn.hidden = !(input.value || activeScope);
      var draft = parseDraft(input.value);
      if (draft.mode === 'promote') {
        applyScopeChoice(draft.scope, draft.rest);
        return;
      }
      setOpen(true);
      if (draft.mode === 'scope') {
        clearTimeout(debounceTimer);
        clearTimeout(loadTimer);
        loading = false;
        reqSeq++;
        renderMenu();
        return;
      }
      scheduleFetch(draft.q);
    }

    input.addEventListener('compositionstart', function(){ composing = true; clearGhost(); });
    input.addEventListener('compositionend', function(){ composing = false; onInputChange(); });
    input.addEventListener('input', onInputChange);
    input.addEventListener('focus', function(){
      setOpen(true);
      // Quietly hydrate / stale-while-revalidate the compact local catalog on focus.
      if (catalogFn) {
        ensureCatalog(catalogFn, fallbackFn).then(function(){
          if (open && input.value.trim()) renderMenu();
        });
      }
      var draft = parseDraft(input.value);
      if (draft.mode === 'query' && draft.q.length >= 2) scheduleFetch(draft.q);
      else renderMenu();
    });
    input.addEventListener('click', function(){ if (!open) { setOpen(true); renderMenu(); } else updateGhost(); });
    input.addEventListener('scroll', updateGhost);

    input.addEventListener('keydown', function(e){
      if (composing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        keyboardNav = true;
        if (!open) { setOpen(true); renderMenu(); }
        if (!rows.length) return;
        var next;
        if (e.key === 'ArrowDown') next = active < rows.length - 1 ? active + 1 : -1;
        else next = active > -1 ? active - 1 : rows.length - 1;
        setActive(next, true);
        return;
      }
      if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && open) {
        var draft = parseDraft(input.value);
        // 1. Scope operator mode -> apply chip cleanly!
        if (draft.mode === 'scope') {
          var chosen = (active >= 0 && rows[active] && rows[active].kind === 'scope') ? rows[active] : rows[0];
          if (chosen && chosen.kind === 'scope') {
            e.preventDefault();
            applyScopeChoice(chosen.scopeObj, chosen.rest);
            return;
          }
        }
        // 2. Highlighted row with scope or completable text -> autocomplete into box!
        if (active >= 0 && rows[active]) {
          var r = rows[active];
          if (r.kind === 'scope') { e.preventDefault(); applyScopeChoice(r.scopeObj, r.rest); return; }
          if (r.completeText && r.completeText.toLowerCase() !== input.value.trim().toLowerCase()) {
            e.preventDefault();
            acceptTextCompletion(r.completeText, r.kind === 'recent' ? r.scopeKey : '');
            return;
          }
        }
        // 3. Inline ghost completion -> accept into box!
        if (ghostCompletion) {
          e.preventDefault();
          if (ghostCompletion.kind === 'scope') applyScopeChoice(ghostCompletion.scopeObj, draft.rest || '');
          else acceptTextCompletion(ghostCompletion.full);
          return;
        }
        // 4. Otherwise allow normal Tab focus traversal out of the search box.
        setOpen(false);
        return;
      }
      if (e.key === 'ArrowRight' && ghostCompletion && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        var atEnd = false;
        try { atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length; } catch (err){}
        if (atEnd) {
          e.preventDefault();
          var d = parseDraft(input.value);
          if (ghostCompletion.kind === 'scope') applyScopeChoice(ghostCompletion.scopeObj, d.rest || '');
          else acceptTextCompletion(ghostCompletion.full);
          return;
        }
      }
      if (e.key === 'Backspace' && activeScope) {
        var atStart = false;
        try { atStart = input.selectionStart === 0 && input.selectionEnd === 0; } catch (err){ atStart = !input.value; }
        if (!input.value || atStart) {
          e.preventDefault();
          setScope(null);
          remoteItems = [];
          scheduleFetch(input.value.trim());
          return;
        }
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (open && active >= 0 && rows[active]) executeRow(rows[active]);
        else submitDefault();
        return;
      }
      if (e.key === 'Escape') {
        if (open) { e.preventDefault(); setOpen(false); }
        else input.blur();
      }
    });

    form.addEventListener('submit', function(e){
      e.preventDefault();
      if (open && active >= 0 && rows[active]) executeRow(rows[active]);
      else submitDefault();
    });

    chipX.addEventListener('mousedown', function(e){ e.preventDefault(); });
    chipX.addEventListener('click', function(){
      setScope(null);
      remoteItems = [];
      setOpen(true);
      scheduleFetch(input.value.trim());
      input.focus();
    });

    clearBtn.addEventListener('mousedown', function(e){ e.preventDefault(); });
    clearBtn.addEventListener('click', function(){
      input.value = '';
      setScope(null);
      remoteItems = [];
      clearGhost();
      setOpen(true);
      renderMenu();
      input.focus();
    });

    // Hover updates active row IN PLACE; guarded so stationary mouse doesn't hijack arrow keys.
    menu.addEventListener('mousemove', function(e){
      if (keyboardNav && Math.abs(e.clientX - lastPointer.x) < 3 && Math.abs(e.clientY - lastPointer.y) < 3) return;
      keyboardNav = false;
      lastPointer.x = e.clientX;
      lastPointer.y = e.clientY;
      var li = e.target.closest('.ms-row');
      if (!li) return;
      var i = +li.getAttribute('data-i');
      if (i !== active) setActive(i, false);
    });

    menu.addEventListener('mousedown', function(e){
      // Keep input focused and stop bubbling so a DOM re-render (e.g. removing a recent item)
      // never makes document's outside-click check see a detached target.
      e.preventDefault();
      e.stopPropagation();
      var del = e.target.closest('.ms-recent-del');
      if (del) {
        removeRecent(del.getAttribute('data-del-q'), del.getAttribute('data-del-s'));
        renderMenu();
        return;
      }
      var li = e.target.closest('.ms-row');
      if (li) executeRow(rows[+li.getAttribute('data-i')]);
    });

    // Clean click-outside dismissal (no fragile blur setTimeout race!).
    var onDocDown = function(e){
      if (open && !box.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    // Also close on real focus loss to another focusable element outside the box.
    box.addEventListener('focusout', function(e){
      if (open && e.relatedTarget && !box.contains(e.relatedTarget)) setOpen(false);
    });

    if (window.BOLD && BOLD.onAccess) {
      BOLD.onAccess(function(){ cache.clear(); if (open) renderMenu(); });
    }

    return {
      input: input, menu: menu, setScope: setScope,
      destroy: function(){
        clearTimeout(debounceTimer);
        clearTimeout(loadTimer);
        document.removeEventListener('mousedown', onDocDown);
      },
    };
  }

  var shortcutsWired = false;
  function wireGlobalShortcuts(){
    if (shortcutsWired) return;
    shortcutsWired = true;
    document.addEventListener('keydown', function(e){
      var isCmdK = (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey) && !e.altKey;
      var isSlash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey;
      if (!isCmdK && !isSlash) return;
      if (isSlash) {
        var t = e.target, tag = t && t.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      }
      var boxes = document.querySelectorAll('[data-search-box]');
      var input = Array.prototype.map.call(boxes, function(b){ return b.querySelector('.ms-input'); })
        .filter(function(i){ return i && !i.closest('[hidden]') && (typeof i.offsetParent === 'undefined' || i.offsetParent !== null); }).pop();
      if (input) {
        e.preventDefault();
        input.focus();
        try { input.select(); } catch (err){}
      }
    });
  }

  function mountAll(){
    var boxes = document.querySelectorAll('[data-search-box]');
    Array.prototype.forEach.call(boxes, function(b){ mount(b); });
    var show = function(on){ Array.prototype.forEach.call(boxes, function(b){ b.hidden = !on; }); };
    // Shown at once from the last sign-in (as the masthead's name is); auth decides.
    var hint = null;
    try { hint = window.BOLD && BOLD.authHint && BOLD.authHint(); } catch (e){}
    show(!!hint);
    if (window.BOLD && BOLD.onUser) {
      BOLD.onUser(function(user){
        show(!!user);
        // Pre-warm the compact autocomplete catalog & searchSuggest container on idle (~800ms after sign-in).
        if (user) {
          setTimeout(function(){ ensureCatalog(defaultCatalogCall, loadFallbackCatalog); }, 800);
        }
      });
    }
    wireGlobalShortcuts();
  }

  return {
    SCOPES: SCOPES, scope: scope, parse: parse, parseDraft: parseDraft, href: href,
    cachedCatalog: function(){ return hydrateCatalogFromStorage(); },
    mount: mount, mountAll: mountAll,
    _resetServerState: function(){
      serverState = 'unknown';
      fallbackCatalogPromise = null;
      catalogState = { sig: '', etag: '', truncated: true, at: 0, items: [], loaded: false };
      catalogInFlight = null;
    },
  };
})();
if (typeof document !== 'undefined' && document.querySelectorAll('[data-search-box]').length) BoldSearch.mountAll();
