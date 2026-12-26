// Search results (search.html?q=&in=), from the masthead's box (search-box.js).
// Everything the signed-in person can read, loaded here and searched in the page:
// the BOLDiquette's and the guides' parts, skills, events with their sessions and
// talks, projects (getAllProjects), people (members), papers on the review board, conversations and comments,
// ranked by search-rank.js (BoldSearchRank: whole words, title first; shared with the agents'
// search). The sections down the side (BoldSearch.SCOPES) show how many results each has and pick one.
(function(){
  var esc = BOLD.escapeHtml;
  var list = document.getElementById('srResults'), side = document.getElementById('srScopes');
  if (!list || !BOLD.getAuth() || !window.BoldSearch || !window.BoldSearchRank) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var params = new URLSearchParams(location.search);
  var parsed = BoldSearch.parse(params.get('q') || '');
  var q = parsed.q, show = parsed.in || params.get('in') || '';
  if (!BoldSearch.scope(show)) show = '';
  var MAX = 100;
  var items = {}, done = {}, failed = {};   // by scope key

  // Markdown and tags as plain text.
  function plain(t){
    return String(t || '').replace(/@\[([^\]]+)\]\((?:U[A-Z0-9]+|agent:[a-z]+)\)/g, '@$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*_>#]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function item(title, where, text, href){ return { title: plain(title) || 'Untitled', where: where, text: plain(text), href: href }; }

  // ---------- what each section holds ----------
  function parts(col, page, prefix, where){
    return db.collection(col).get().then(function(s){
      var out = [];
      s.docs.forEach(function(d){
        var x = d.data(), url = page(d.id), name = x.title || d.id;
        // A guide with its own page in another area (BOLD.GUIDE_AREAS: Get started, on the Service desk) says so.
        var w = col === 'guides' && BOLD.GUIDE_AREAS[d.id] ? 'Service desk' : where;
        out.push(item(name, w, x.description, url));
        (x.parts || []).forEach(function(p){
          out.push(item(p.title, (w === where ? name : w + ' › ' + name) + (p.section ? ' › ' + p.section : ''), p.body, url + '#' + prefix + p.id));
        });
      });
      return out;
    });
  }
  var cards = null;
  function allCards(){
    if (!cards) cards = Promise.all([
      db.collectionGroup('cards').get(),
      db.collection('boards').where('status', '==', 'approved').get(),
    ]).then(function(r){
      var boards = {};
      r[1].docs.forEach(function(d){ boards[d.id] = d.data().label || d.id; });
      return r[0].docs.map(function(d){ return { id: d.id, board: d.ref.parent.parent.id, boardLabel: boards[d.ref.parent.parent.id], x: d.data() }; })
        .filter(function(c){ return c.boardLabel; });
    });
    return cards;
  }
  function cardHref(c){ return 'audit-board.html#board=' + encodeURIComponent(c.board) + '&card=' + encodeURIComponent(c.id); }
  var bank = null;
  function problemBank(kind){
    bank = bank || firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry')({ action: 'search' }).then(function(r){ return r.data.items; });
    return bank.then(function(rows){
      return rows.filter(function(x){ return x.kind === kind; }).map(function(x){ return item(x.title, x.label, x.text, 'problem.html?problem=' + encodeURIComponent(x.problem_id)); });
    });
  }
  var LOAD = {
    boldiquette: function(){
      return parts('handbook', function(id){ return id === 'boldiquette' ? 'boldiquette.html' : 'index.html'; }, '', 'BOLDiquette');
    },
    guides: function(){
      return parts('guides', function(id){ return BOLD.guideHref(id); }, 'p-', 'How to');
    },
    skills: function(){
      return db.collection('skills').get().then(function(s){
        return s.docs.map(function(d){ var x = d.data();
          return item(x.title || x.name || d.id, 'Skill', [x.name, x.description, x.body].join(' '), 'skill.html?skill=' + encodeURIComponent(d.id)); });
      });
    },
    events: function(){
      var talk = function(x){ return [x.abstract, x.speaker, x.affiliation, x.description, x.summary].filter(Boolean).join(' '); };
      return Promise.all([
        db.collection('events').where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels()).get(),
        db.collection('collabWeekSessions').get(),
        db.collection('collabWeekTalks').get(),
      ]).then(function(r){
        return r[0].docs.filter(function(d){ return d.data().page !== 'group-meetings.html'; }).map(function(d){ var x = d.data(); return item(x.title, 'Event' + (x.place ? ' · ' + x.place : ''), [x.description, x.place].join(' '), x.page || 'event.html?event=' + encodeURIComponent(d.id)); })
          .concat(r[1].docs.map(function(d){ var x = d.data(); return item(x.title, 'Session', talk(x), 'session.html?session=' + encodeURIComponent(d.id)); }))
          .concat(r[2].docs.map(function(d){ var x = d.data(); return item(x.title, 'Talk' + (x.speaker ? ' · ' + x.speaker : ''), talk(x), 'talk.html?talk=' + encodeURIComponent(d.id)); }));
      });
    },
    rota: function(){
      return Promise.all([firebase.app().functions('europe-west2').httpsCallable('groupRotaSnapshot')({}),
        db.collection('people').get().catch(function(){ return { docs: [] }; })]).then(function(r){
        var snapshot = r[0].data, names = {}, dates = new Set((snapshot.meetings || []).map(function(m){ return m.date; }));
        r[1].docs.forEach(function(d){ names[d.id] = d.data().name || ''; });
        if (!dates.size) return [];
        return [item('Group meetings', 'Rota', (snapshot.seasons || []).map(function(s){ return s.label || ''; }).join(' '), 'group-meetings.html')]
          .concat((snapshot.slots || []).filter(function(s){ return dates.has(s.meetingId); }).map(function(s){ var person = names[s.presenterSlackId] || s.legacyName || 'Open slot';
            return item(s.topic || person, 'Group meeting · ' + (s.date || s.meetingId) + ' · Slot ' + s.slotNumber,
              [person, s.topic, s.format].join(' '), 'group-meetings.html?date=' + encodeURIComponent(s.date || s.meetingId) + '&slot=' + encodeURIComponent(s.slotNumber));
          }));
      }).catch(function(){ return []; });
    },
    projects: function(){
      return firebase.app().functions('europe-west2').httpsCallable('getAllProjects')({}).then(function(r){
        var d = r.data || {};
        return [].concat(d.ongoing || [], d.submission || [], d.planned || [], d.completed || []).map(function(p){
          return item(p.title, 'Project' + (p.owner ? ' · ' + p.owner : ''), [p.abstract, (p.keywords || []).join(' '), p.owner, (p.authors || []).map(function(a){ return a.name; }).filter(function(n){ return n !== p.owner; }).join(' ')].join(' '),
            'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : ''));
        });
      });
    },
    // The Problem Bank: through its callable, which keeps people's emails out and leaves
    // archived problems (and their releases) out of search. One call serves both sections.
    problems: function(){ return problemBank('problems'); },
    benchmarks: function(){ return problemBank('benchmarks'); },
    'gpu-servers': function(){
      return db.collection('gpuServers').get().then(function(s){
        return s.docs.map(function(d){
          var x = d.data();
          var where = ['GPU server', x.gpuModel ? x.gpuModel + ' × ' + (x.expectedGpus || '?') : '', x.location].filter(Boolean).join(' · ');
          return item(x.name || d.id, where, [d.id, x.hostname, x.location, x.gpuModel, x.notes].filter(Boolean).join(' '), 'gpu-server.html?id=' + encodeURIComponent(d.id));
        });
      });
    },
    people: function(){
      // Each member's own page, by their Slack id (people/{id}).
      return Promise.all([db.collection('members').get(), db.collection('people').get().catch(function(){ return { docs: [] }; })]).then(function(r){
        var ids = {};
        r[1].docs.forEach(function(d){ var e = String(d.data().email || '').toLowerCase(); if (e) ids[e] = d.id; });
        return r[0].docs.map(function(d){ var x = d.data(), id = ids[String(x.email || d.id).toLowerCase()];
          return item(x.name || x.email, [x.role, x.institution].filter(Boolean).join(' · ') || 'Member', [x.interests, x.basedIn, x.pronouns, x.contact].join(' '),
            id ? 'person.html?id=' + encodeURIComponent(id) : 'people.html'); });
      });
    },
    partnerships: function(){
      var LABELS = { active: 'Active', discussion: 'In discussion', inactive: 'Inactive' };
      return db.collection('partnerships').get().then(function(s){
        return s.docs.map(function(d){
          var x = d.data();
          return item(x.name || d.id, ['Partnership', LABELS[x.status] || x.status, x.contributionType].filter(Boolean).join(' · '),
            [x.contribution, x.owner, x.contact, x.notes].filter(Boolean).join(' '), 'partnerships.html#' + encodeURIComponent(d.id));
        });
      });
    },
    board: function(){
      return allCards().then(function(cs){
        return cs.map(function(c){ return item(c.x.title, c.boardLabel, c.x.abstractText || c.x.abstract, cardHref(c)); });
      });
    },
    // Conversations (conversations.html): each thread as one result, its post and replies together;
    // the open ones and the private ones they're in (firestore.rules seesConversation).
    conversations: function(){
      var u = firebase.auth().currentUser, slackId = '', c = db.collection('conversations');
      ((u && u.providerData) || []).forEach(function(p){ if (p.providerId === 'oidc.slack') slackId = p.uid; });
      return Promise.all([c.where('private', '==', false).get(), slackId ? c.where('readers', 'array-contains', slackId).get() : Promise.resolve({ docs: [] })]).then(function(r){
        var seen = {}, docs = r[0].docs.concat(r[1].docs).filter(function(d){ return !seen[d.id] && (seen[d.id] = true); });
        return Promise.all(docs.map(function(d){
          var x = d.data();
          return d.ref.collection('messages').get().then(function(m){ return m.docs.map(function(y){ return y.data().body; }); }, function(){ return []; }).then(function(replies){
            var where = [x.name, x.projectTitle, x.private ? 'private' : ''].filter(Boolean).join(' · ') || 'Conversations';
            return item(x.title, where, [x.body].concat(replies).join(' '), 'conversations.html#post=' + encodeURIComponent(d.id));
          });
        }));
      });
    },
    comments: function(){
      return Promise.all([db.collectionGroup('comments').get(), allCards(), db.collection('guides').get(), db.collection('handbook').get()]).then(function(r){
        var titles = {};
        r[2].docs.concat(r[3].docs).forEach(function(d){ titles[d.ref.path] = d.data().title || d.id; });
        var out = r[0].docs.map(function(d){
          var c = d.data(), page = d.ref.parent.parent, col = page.parent.id;
          if (col !== 'guides' && col !== 'handbook') return null;
          var url = col === 'guides' ? BOLD.guideHref(page.id) : page.id === 'boldiquette' ? 'boldiquette.html' : 'index.html';
          return item(titles[page.path] || page.id, 'Comment by ' + (c.by ? c.by.name || c.by.email : 'someone') + (c.byAgent ? ' (AI)' : '') + (c.resolved ? ' · resolved' : ''),
            [c.text, c.quote].join(' '), url + '#c=' + encodeURIComponent(d.id));
        }).filter(Boolean);
        r[1].forEach(function(cd){
          // Its discussion and its checklist points' feedback, replies included.
          var threads = [].concat.apply(cd.x.discussion || [], (cd.x.checklist || []).map(function(it){ return it.comments || []; }));
          var msgs = [].concat.apply([], threads.map(function(m){ return [m].concat(m.replies || []); })).filter(function(m){ return m && m.id; });
          msgs.forEach(function(m){
            out.push(item(cd.x.title, 'Comment by ' + (m.author || 'someone') + ' · ' + cd.boardLabel, m.body, cardHref(cd) + '&msg=' + encodeURIComponent(m.id)));
          });
        });
        return out;
      });
    },
  };
  // The lists with the shared pages (collections.js).
  BoldCollections.all.filter(function(d){ return d.own; }).forEach(function(d){
    LOAD[d.key] = function(){
      return BoldLists.get(db, d).then(function(rows){ return rows.map(function(r){ return item(r.title, d.title, d.search.filter(function(k){ return k !== 'title'; }).map(function(k){ return r.data[k]; }).filter(Boolean).join(' '), r.href); }); });
    };
  });

  // ---------- matching ----------
  var R = window.BoldSearchRank, query = R.prepare(q);
  var ranked = {};   // by scope key, once loaded
  function hits(key){
    if (!ranked[key]) ranked[key] = done[key] ? R.rank(items[key] || [], query) : [];
    return ranked[key];
  }
  function mark(text){ return R.highlight(text, query, esc, function(m){ return '<mark>' + m + '</mark>'; }); }
  function snippet(text){ return R.snippet(text, query, 230); }

  // ---------- drawing ----------
  function render(){
    document.getElementById('srTitle').textContent = q ? 'Results for “' + q + '”' : 'Search';
    var keys = BoldSearch.SCOPES.map(function(s){ return s.key; });
    var count = function(k){ return done[k] ? hits(k).filter(function(h){ return !h.partial; }).length : null; };
    var total = keys.every(function(k){ return done[k]; }) ? keys.reduce(function(n, k){ return n + count(k); }, 0) : null;
    side.innerHTML = [{ key: '', label: 'Everywhere' }].concat(BoldSearch.SCOPES).map(function(s){
      var n = s.key ? count(s.key) : total;
      return '<a class="sr-scope' + (s.key === show ? ' is-current' : '') + '" href="' + esc(BoldSearch.href(q, s.key)) + '"' + (s.key === show ? ' aria-current="page"' : '') + '>' +
        esc(s.label) + '<span class="sr-count">' + (n === null ? '…' : n) + '</span></a>';
    }).join('');
    if (!q) { list.innerHTML = '<p class="proj-msg">Type in the search box at the top.</p>'; return; }
    var want = show ? [show] : keys, loading = want.some(function(k){ return !done[k]; });
    // Every word matching comes first; then, if nothing does anywhere, the closest.
    var all = [].concat.apply([], want.map(function(k){ return hits(k).map(function(h){ return { it: h.item, s: h.score, t: h.tier || 0, partial: h.partial, key: k }; }); }));
    if (all.some(function(h){ return !h.partial; })) all = all.filter(function(h){ return !h.partial; });
    // The whole phrase before its words, in every section alike (search-rank.js tier).
    all.sort(function(a, b){ return b.t - a.t || b.s - a.s; });
    var partial = all.length && all[0].partial;
    var broke = want.filter(function(k){ return failed[k]; }).map(function(k){ return BoldSearch.scope(k).label; });
    // Easter egg (eggs.js): sudo. Nothing is logged; the rules decide, as ever.
    var sudo = /^sudo\b/i.test(q) ? '<p class="sr-sudo">You are not in the sudoers file. This incident will be reported.</p>' : '';
    list.innerHTML = sudo + (partial && !loading ? '<p class="proj-msg">Nothing has every word; these have most of them.</p>' : '') +
      (all.length ? '<ul class="sr-list">' + all.slice(0, MAX).map(function(h){
        return '<li class="sr-item"><a class="sr-title" href="' + esc(h.it.href) + '">' + mark(h.it.title) + '</a>' +
          '<span class="sr-where">' + (show ? '' : esc(BoldSearch.scope(h.key).label) + ' · ') + mark(h.it.where) + '</span>' +
          (h.it.text ? '<p class="sr-text">' + mark(snippet(h.it.text)) + '</p>' : '') + '</li>';
      }).join('') + '</ul>' : loading ? '' : '<p class="proj-msg">Nothing found' + (show ? ' in ' + esc(BoldSearch.scope(show).label) + '. <a href="' + esc(BoldSearch.href(q, '')) + '">Search everywhere</a>' : '') + '.</p>') +
      (all.length > MAX ? '<p class="proj-msg">Showing the first ' + MAX + '. Add a word to narrow it down.</p>' : '') +
      (loading ? '<p class="proj-msg">Searching&hellip;</p>' : '') +
      (broke.length ? '<p class="proj-msg">Couldn’t search ' + esc(broke.join(', ')) + '.</p>' : '');
  }

  var PAGE_SIZE = 30;
  var serverData = null;   // { results, total, hasMore, counts, partial, loadingMore } when siteSearch succeeds
  var serverLoading = false;

  function renderServer(){
    document.getElementById('srTitle').textContent = q ? 'Results for “' + q + '”' : 'Search';
    var keys = BoldSearch.SCOPES.map(function(s){ return s.key; });
    var counts = (serverData && serverData.counts) || {};
    var totalAll = serverLoading && !serverData ? null : keys.reduce(function(n, k){ return n + (counts[k] || 0); }, 0);
    side.innerHTML = [{ key: '', label: 'Everywhere' }].concat(BoldSearch.SCOPES).map(function(s){
      var n = serverLoading && !serverData ? null : (s.key ? (counts[s.key] || 0) : totalAll);
      return '<a class="sr-scope' + (s.key === show ? ' is-current' : '') + '" href="' + esc(BoldSearch.href(q, s.key)) + '"' + (s.key === show ? ' aria-current="page"' : '') + '>' +
        esc(s.label) + '<span class="sr-count">' + (n === null ? '…' : n) + '</span></a>';
    }).join('');
    if (!q) { list.innerHTML = '<p class="proj-msg">Type in the search box at the top.</p>'; return; }
    var sudo = /^sudo\b/i.test(q) ? '<p class="sr-sudo">You are not in the sudoers file. This incident will be reported.</p>' : '';
    if (serverLoading && !serverData) { list.innerHTML = sudo + '<p class="proj-msg">Searching&hellip;</p>'; return; }
    var rows = (serverData && serverData.results) || [];
    var partial = !!(serverData && serverData.partial);
    list.innerHTML = sudo + (partial ? '<p class="proj-msg">Nothing has every word; these have most of them.</p>' : '') +
      (rows.length ? '<ul class="sr-list">' + rows.map(function(it){
        var sc = BoldSearch.scope(it.scope);
        return '<li class="sr-item"><a class="sr-title" href="' + esc(it.href) + '">' + mark(it.title) + '</a>' +
          '<span class="sr-where">' + (show ? '' : (sc ? esc(sc.label) + ' · ' : '')) + mark(it.where) + '</span>' +
          (it.snippet ? '<p class="sr-text">' + mark(snippet(it.snippet)) + '</p>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="proj-msg">Nothing found' + (show ? ' in ' + esc(BoldSearch.scope(show).label) + '. <a href="' + esc(BoldSearch.href(q, '')) + '">Search everywhere</a>' : '') + '.</p>') +
      (serverData && serverData.hasMore ? '<div class="sr-more-wrap"><button type="button" class="btn-text" id="srMore"' + (serverData.loadingMore ? ' disabled' : '') + '>' +
        (serverData.loadingMore ? 'Loading more…' : 'Load more (' + rows.length + ' of ' + serverData.total + ')') + '</button></div>' : '') +
      (serverLoading && serverData ? '<p class="proj-msg">Searching full text&hellip;</p>' : '');
    var moreBtn = document.getElementById('srMore');
    if (moreBtn) moreBtn.addEventListener('click', loadMoreServer);
  }

  function loadMoreServer(){
    if (!serverData || !serverData.hasMore || serverData.loadingMore) return;
    serverData.loadingMore = true;
    renderServer();
    firebase.app().functions('europe-west2').httpsCallable('siteSearch')({ q: q, scope: show, limit: PAGE_SIZE, offset: serverData.results.length }).then(function(r){
      var d = r.data || {};
      serverData.results = serverData.results.concat(d.results || []);
      serverData.hasMore = !!d.hasMore;
      serverData.total = typeof d.total === 'number' ? d.total : serverData.results.length;
      serverData.loadingMore = false;
      renderServer();
    }, function(){
      serverData.loadingMore = false;
      renderServer();
    });
  }

  function runFallbackLoaders(){
    render();
    Object.keys(LOAD).forEach(function(k){
      LOAD[k]().then(function(r){ items[k] = r; done[k] = true; ranked[k] = null; render(); })
        .catch(function(err){ console.error('[BOLD Search] searching ' + k + ' failed', err); items[k] = []; done[k] = true; failed[k] = true; ranked[k] = null; render(); });
    });
  }

  var started = false;
  BOLD.onUser(function(user){
    if (!q) { render(); return; }
    if (!user || started) return;
    started = true;
    // Instant first paint from cached localStorage autocomplete catalog while full-text `siteSearch` loads.
    var cat = BoldSearch.cachedCatalog ? BoldSearch.cachedCatalog() : null;
    if (cat && cat.items && cat.items.length) {
      var scored = R.rank(cat.items, query, { prefixLast: true, fuzzy: true, useBoost: true });
      if (scored.some(function(h){ return !h.partial; })) scored = scored.filter(function(h){ return !h.partial; });
      var previewCounts = {};
      scored.forEach(function(h){ if (!h.partial) previewCounts[h.item.scope] = (previewCounts[h.item.scope] || 0) + 1; });
      var scoped = show ? scored.filter(function(h){ return h.item.scope === show; }) : scored;
      if (scoped.length) {
        serverData = {
          results: scoped.slice(0, PAGE_SIZE).map(function(h){
            return { scope: h.item.scope, title: h.item.title, where: h.item.where, snippet: h.item.text || '', href: h.item.href };
          }),
          total: scoped.length, hasMore: false, counts: previewCounts, partial: !!(scoped[0] && scoped[0].partial), loadingMore: false,
        };
      }
    }
    // Scalable indexed search first (`siteSearch`, O(K) Firestore reads); fall back to client loaders if not deployed yet.
    if (firebase.functions) {
      serverLoading = true;
      renderServer();
      firebase.app().functions('europe-west2').httpsCallable('siteSearch')({ q: q, scope: show, limit: PAGE_SIZE, offset: 0 }).then(function(r){
        serverLoading = false;
        serverData = Object.assign({ results: [], total: 0, hasMore: false, counts: {}, partial: false, loadingMore: false }, r.data || {});
        renderServer();
      }, function(err){
        console.warn('[BOLD Search] siteSearch unavailable, falling back to client search', err && err.code || err);
        serverLoading = false;
        serverData = null;
        runFallbackLoaders();
      });
    } else {
      runFallbackLoaders();
    }
  });
})();
