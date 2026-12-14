(function(){
  // The masthead, gate and sidebar are bold.js's; this page only fills in the projects.
  if (!BOLD.getAuth()) return;

  var el = function(id){ return document.getElementById(id); };

  // A row's star (stars.js): pin the project to Starred without opening it.
  function paintStar(b){
    var on = BOLD.stars.isStarred(b.getAttribute('data-thing'));
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Unstar this' : 'Star this';
  }
  document.addEventListener('bold:stars', function(){
    Array.prototype.forEach.call(document.querySelectorAll('#projects .row-star'), paintStar);
  });

  // Same per-person localStorage cache as the profile page (getAllProjects is
  // lab-wide, but keyed by person so sign-out clears it the same way).
  var CACHE_TTL_MS = 15 * 60 * 1000;
  var CACHE_PREFIX = 'boldProjects:';
  var VIEW_KEY = 'boldProjects:view';

  function cacheGet(key){
    try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + key) || 'null'); } catch (e) { return null; }
  }
  // Each copy keeps the access it was saved under (BOLD.accessSig): one saved under other access
  // (a change of group, or of Who can see what) is never shown, so nobody glimpses more than they may.
  function cachePut(key, data){
    try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), d: data, s: BOLD.accessSig('projects') })); } catch (e){}
  }
  function cacheClear(){
    try {
      Object.keys(localStorage).forEach(function(k){ if (k.indexOf(CACHE_PREFIX) === 0 && k !== VIEW_KEY) localStorage.removeItem(k); });
    } catch (e){}
  }

  // Renders from cache if any, then calls the function only if there's no
  // fresh cache. onError only fires when there was nothing cached to show.
  function loadCached(fn, email, render, onError, usable){
    var key = fn + ':' + email.toLowerCase();
    var hit = cacheGet(key);
    if (hit && hit.s !== BOLD.accessSig('projects')) hit = null;
    var age = hit ? Math.round((Date.now() - hit.t) / 1000) : 0;
    if (hit) render(hit.d);
    if (hit && Date.now() - hit.t < CACHE_TTL_MS && (!usable || usable(hit.d))) { console.info('[BOLD Lab] ' + fn + ': cache hit (' + age + 's old), no call'); return; }
    var t0 = performance.now();
    var call;
    try { call = firebase.app().functions('europe-west2').httpsCallable(fn); }
    catch (e) { if (!hit) onError(e); return; }
    call().then(function(res){
      var data = res.data || {};
      console.info('[BOLD Lab] ' + fn + ': fetched in ' + Math.round(performance.now() - t0) + 'ms (' + (hit ? 'stale cache shown ' + age + 's old' : 'no cache') + ')');
      cachePut(key, data);
      render(data);
    }).catch(function(err){
      console.error('[BOLD Lab] ' + fn + ' failed', err);
      if (!hit) onError(err);
    });
  }

  // Same row as the profile page's project list.
  function renderProject(p, group){
    var li = document.createElement('li');
    var main = document.createElement('div');
    main.className = 'proj-main';
    // Every project opens its own page, wherever it lives (with a venue: its card there).
    // Only its title, to join, for whoever has Projects' Edit but not View (getAllProjects).
    var href = 'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : '');
    var a = document.createElement(p.titleOnly ? 'span' : 'a');
    a.className = 'proj-title';
    if (!p.titleOnly) a.href = href;
    a.textContent = p.title + (p.projectKind === 'pan' ? ' · Pan-project' : '');
    var star = null;
    if ((p.projectId || p.cardId) && BOLD.stars) {
      star = document.createElement('button');
      star.type = 'button';
      star.className = 'row-star';
      star.dataset.thing = 'project:' + (p.projectId || p.cardId);
      star.dataset.name = p.title;
      star.innerHTML = BOLD.stars.starSvg;
      paintStar(star);
      star.addEventListener('click', function(){ BOLD.stars.toggle(star.dataset.thing, star.dataset.name); });
    }
    // Its health (project-health.js), for whoever sees it in full.
    var hw = null;
    if (p.health && window.BoldHealth) { hw = document.createElement('span'); hw.className = 'proj-health'; hw.innerHTML = BoldHealth.html(p.health); }
    var meta = document.createElement('span');
    meta.className = 'proj-meta';
    // In: <venue> (linked to its board) · <Slack channel> (linked, when it can be) · <owner>
    var parts = [];
    var textNode = function(t){ return document.createTextNode(t); };
    var linkNode = function(t, href){
      var l = document.createElement('a'); l.href = href; l.textContent = t;
      if (href.indexOf('http') === 0) { l.target = '_blank'; l.rel = 'noopener'; }
      return l;
    };
    if (p.titleOnly) {
      parts.push(textNode(levelOf(p) !== 'project' ? 'Join one of its stepping stones' : p.talk ? 'Its people see it: talk to the lead, who adds you if it fits' : p.ask ? 'Its people see it: ask to join, and its owner decides' : 'Join it to see it'));
    } else if (p.boardId) {
      var inVenue = document.createElement('span');
      inVenue.appendChild(textNode('In: '));
      inVenue.appendChild(linkNode(p.boardLabel, 'audit-board.html#board=' + encodeURIComponent(p.boardId)));
      // A project submitted to more than one venue shows its latest.
      if (p.earlier) inVenue.appendChild(textNode(' (+' + p.earlier + ' earlier)'));
      parts.push(inVenue);
    } else if (p.proposal && p.proposal.status !== 'approved') {
      // Proposed (#226): its budget, and whether it waits or was declined.
      parts.push(textNode((p.proposal.status === 'declined' ? 'Declined' : 'Waiting for a PI or admin') + ' \u00b7 ' + (p.proposal.more && p.proposal.gpuHours ? p.proposal.gpuHours.toLocaleString('en-GB') + ' GPU hours' : 'standard compute')));
    } else {
      parts.push(textNode('No venue yet'));
    }
    // What it's part of (#248), or that it isn't linked yet.
    if (window.BoldResearch) {
      var ups = (p.parents || []).map(function(id){ return byPid[id]; }).filter(Boolean);
      if (ups.length) {
        var partOf = document.createElement('span');
        partOf.appendChild(textNode('Part of: '));
        ups.forEach(function(u, i){ if (i) partOf.appendChild(textNode(', ')); partOf.appendChild(u.titleOnly ? textNode(u.title) : linkNode(u.title, 'project.html#id=' + encodeURIComponent(u.projectId || u.cardId) + (u.boardId ? '&board=' + encodeURIComponent(u.boardId) : ''))); });
        parts.push(partOf);
      } else if ((p.problems || []).length) parts.push(textNode('Explores ' + p.problems.length + ' problem' + (p.problems.length > 1 ? 's' : '')));
      else if (!BoldResearch.linked(p)) { var nl = document.createElement('span'); nl.className = 'level-badge lv-unlinked'; nl.textContent = 'Not linked yet'; nl.title = 'Say what it\u2019s part of, on its page'; parts.push(nl); }
    }
    if (p.slackChannel && !p.titleOnly) parts.push(p.slackUrl ? linkNode(p.slackChannel, p.slackUrl) : textNode(p.slackChannel));
    if (p.owner) parts.push(textNode(p.owner));
    parts.forEach(function(n, i){
      if (i) meta.appendChild(textNode(' \u00b7 '));
      meta.appendChild(n);
    });
    main.appendChild(a); if (star) main.appendChild(star); if (hw) main.appendChild(hw); main.appendChild(meta);
    // A stepping stone's problem (its pitch), else its abstract.
    if (p.summary || p.abstract) {
      var abs = document.createElement('p');
      abs.className = 'proj-abstract';
      abs.textContent = p.summary || p.abstract;
      main.appendChild(abs);
    }
    if (p.keywords && p.keywords.length) {
      var kws = document.createElement('div');
      kws.className = 'proj-keywords';
      p.keywords.forEach(function(k){
        // Click to show only the projects with this keyword; click again to clear.
        var t = document.createElement('button');
        t.type = 'button'; t.className = 'kw-tag' + (filters.keyword === k ? ' active' : ''); t.textContent = k;
        t.setAttribute('aria-pressed', String(filters.keyword === k));
        t.addEventListener('click', function(){ setFilter('keyword', filters.keyword === k ? '' : k); });
        kws.appendChild(t);
      });
      main.appendChild(kws);
    }
    // Its Internal Review stage (Registered, Abstract, Paper…) only while it's in submission (2026-11-05).
    if (group === 'submission' && p.badges && p.badges.length) {
      var row = document.createElement('div');
      row.className = 'proj-badges';
      p.badges.forEach(function(b){
        var span = document.createElement('span');
        span.className = 'badge badge-' + String(b.kind).replace(/[^a-z_-]/g, '');
        span.textContent = b.label;
        row.appendChild(span);
      });
      main.appendChild(row);
    }
    li.appendChild(main);
    // A northstar or moonshot isn't joined (#248): its stepping stones are.
    if (levelOf(p) !== 'project') return li;
    // Makes the signed-in user a member: invited to its meeting and Slack channel,
    // and able to edit its slides and notes (projectWorkspace).
    var join = document.createElement('button');
    join.type = 'button';
    join.className = 'join-btn';
    var st;
    function refresh(){
      st = window.BoldProjectJoin.joinState(p);
      join.textContent = st.label; join.disabled = st.disabled; join.title = st.title;
    }
    refresh();
    var wrap = document.createElement('div');
    wrap.className = 'join-wrap';
    wrap.appendChild(join);
    var msg = document.createElement('span');
    msg.className = 'join-msg';
    msg.setAttribute('role', 'status');
    join.addEventListener('click', async function(){
      // An invitation to answer: on its page. Below Projects' View and Edit: ask its lead.
      if (st.invite) { location.href = 'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : '') + '&invite=' + encodeURIComponent(st.invite); return; }
      if (st.talk) {
        var me = BOLD.authHint() || {}, first = String(st.talk.name || '').split(' ')[0] || 'there';
        BOLD.slackMessage({ title: 'Talk to ' + (st.talk.name || 'the lead'), to: st.talk,
          note: 'Tell them who you are and how you’d like to help with “' + (p.title || 'this project') + '”. If it fits, they add you to it.',
          text: 'Hi ' + first + '! I’m ' + (me.n || 'new to BOLD') + '. I saw “' + (p.title || 'your project') + '” on BOLD.OS and I’d love to hear more about it, and whether I could help with it. Would you have time for a quick chat?' });
        return;
      }
      var commitment = await BoldCommitmentForm.prompt(p.title || 'Join project');
      if (!commitment) return;
      if (st.ask) {
        BOLD.confirmAction({ title: 'Ask to join “' + (p.title || 'this project') + '”?', go: 'Ask', effects: ['Send its owner a Slack message asking to join; once they accept, you’re on it'] }).then(function(ok){
          if (!ok) return;
          join.disabled = true; join.textContent = 'Asking…'; msg.textContent = '';
          firebase.app().functions('europe-west2').httpsCallable('projectInvite')({ action: 'ask', commitment: commitment, id: p.projectId || p.cardId, board: p.boardId || null })
            .then(function(){ p.asked = true; join.textContent = 'Asked'; join.title = 'Its owner decides'; cacheClear(); })
            .catch(function(err){ join.disabled = false; join.textContent = 'Ask to join'; msg.textContent = (err && err.message) || 'Couldn’t ask — try again.'; });
        });
        return;
      }
      if (st.leave) {
        BOLD.confirmAlways(window.BoldProjectJoin.leaveConfirm(p.title, st.author)).then(function(ok){ if (ok) leaveProject(p, join, msg, refresh); });
        return;
      }
      BOLD.confirmAlways({ title: 'Join \u201c' + (p.title || 'this project') + '\u201d?', go: 'Join', effects: [
        p.slackChannel ? { key: 'slack', text: 'Invite you to ' + p.slackChannel + ' on Slack' } : '',
        'Add you to its meeting on Google Calendar, if it has one (Google emails you the invitation)',
        'Share its slides and notes on Google Drive with you'].filter(Boolean) }).then(function(ok){ if (ok) joinProject(p, join, msg, !!ok.skip.slack, refresh, commitment); });
    });
    wrap.appendChild(msg);
    li.appendChild(wrap);
    return li;
  }

  // Leaving one they joined or are an author of (not its submitter): off its authors, meeting, slides and notes.
  function leaveProject(p, btn, msg, refresh){
    btn.disabled = true;
    btn.textContent = 'Leaving…';
    msg.textContent = '';
    var call;
    try {
      call = firebase.app().functions('europe-west2').httpsCallable('projectWorkspace')(
        { action: 'leave', id: p.projectId || p.cardId, board: p.boardId || null });
    } catch (e) { call = Promise.reject(e); }
    call.then(function(){
      p.joined = false; p.via = null;
      cacheClear();   // the list cached before this says joined
      refresh();
      msg.textContent = 'You left it.';
    }).catch(function(err){
      console.error('[BOLD Lab] leaving the project failed', err);
      if (err && err.details && err.details.left) { p.joined = false; p.via = null; cacheClear(); }
      refresh();
      msg.textContent = window.BoldProjectJoin.leaveError(err, p.title);
    });
  }

  function joinProject(p, btn, msg, noSlack, refresh, commitment){
    btn.disabled = true;
    btn.textContent = 'Joining…';
    msg.textContent = '';
    var call;
    try {
      call = firebase.app().functions('europe-west2').httpsCallable('projectWorkspace')(
        { action: 'join', commitment: commitment, id: p.projectId || p.cardId, board: p.boardId || null, slack: noSlack ? false : undefined });
    } catch (e) { call = Promise.reject(e); }
    call.then(function(res){
      var slack = (res.data || {}).slack || {};
      p.joined = true; p.via = 'joined';
      refresh();
      msg.textContent = slack.error || '';
      cacheClear();   // the list cached before this says not joined
      // Its page is open to them now.
      if (p.titleOnly) {
        var open = document.createElement('a');
        open.href = 'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : '');
        open.textContent = 'Open it';
        msg.appendChild(open);
        if (slack.url) msg.appendChild(document.createTextNode(' \u00b7 '));
      }
      if (slack.url) {
        var a = document.createElement('a');
        a.href = slack.url; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = 'Open in Slack';
        msg.appendChild(a);
      }
    }).catch(function(err){
      console.error('[BOLD Lab] joining the project failed', err);
      refresh();
      msg.textContent = (err && err.message) || 'Couldn’t join the project.';
    });
  }

  /* ---------- search and filters ---------- */
  var current = null;                                  // the last list from the function
  var byPid = {};                                      // every project by its id, for Part of
  var filters = { q: '', author: '', keyword: '', level: 'project' };   // level (#248): northstar, moonshot or project
  var autoTab = false;                                 // arrived with a filter: open a tab that has matches
  var myKey = '';                                      // the signed-in email: the author filter's Yours ('mine')

  // Older cached lists have no `authors`, no `submission` group or no `joined` (`v` 2); refetch those.
  function hasAuthors(d){
    return d.v >= 5 && Array.isArray(d.submission) && ['ongoing', 'submission', 'completed', 'planned'].every(function(g){
      // …and lists from before projects spanned venues (no `pid`): refetch those too.
      return (d[g] || []).every(function(p){ return (p.titleOnly || Array.isArray(p.authors)) && p.pid; });
    });
  }

  // The people a project counts under in the author filter: its authors, and whoever registered it.
  function people(p){
    var out = [];
    (p.authors || []).concat(p.ownerEmail || p.owner ? [{ name: p.owner, email: p.ownerEmail }] : []).forEach(function(a){
      var key = String(a.email || a.name || '').toLowerCase();
      if (key && !out.some(function(o){ return o.key === key; })) out.push({ key: key, name: a.name || a.email });
    });
    return out;
  }

  function levelOf(p){ return window.BoldResearch ? BoldResearch.levelOf(p) : 'project'; }
  function matches(p){
    if (levelOf(p) !== filters.level) return false;
    if (filters.keyword && (p.keywords || []).indexOf(filters.keyword) === -1) return false;
    if (filters.author === 'mine') { if (!p.joined && !people(p).some(function(o){ return o.key === myKey; })) return false; }
    else if (filters.author && !people(p).some(function(o){ return o.key === filters.author; })) return false;
    if (filters.q.trim()) {
      var hay = [p.title, p.abstract, (p.keywords || []).join(' '), p.slackChannel, p.owner, p.boardLabel,
        people(p).map(function(o){ return o.name; }).join(' ')].join(' ').toLowerCase();
      return filters.q.toLowerCase().split(/\s+/).filter(Boolean).every(function(t){ return hay.indexOf(t) !== -1; });
    }
    return true;
  }

  function filtering(){ return !!(filters.q.trim() || filters.author || filters.keyword); }

  // Options for the two selects, from every project (not only the visible ones).
  function fillOptions(){
    var authors = {}, keywords = {};
    ['proposed', 'ongoing', 'submission', 'completed', 'planned'].forEach(function(g){
      ((current && current[g]) || []).forEach(function(p){
        people(p).forEach(function(o){ authors[o.key] = o.name; });
        (p.keywords || []).forEach(function(k){ keywords[k] = (keywords[k] || 0) + 1; });
      });
    });
    var authorKeys = Object.keys(authors).sort(function(a, b){ return authors[a].localeCompare(authors[b]); });
    var keywordNames = Object.keys(keywords).sort(function(a, b){ return keywords[b] - keywords[a] || a.localeCompare(b); });
    var fill = function(sel, all, opts, value){
      sel.innerHTML = '';
      var add = function(v, label){ var o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); };
      add('', all);
      // A filter that arrived by link stays selectable even if no project has it any more.
      if (value && value !== 'mine' && !opts.some(function(o){ return o[0] === value; })) add(value, value);
      opts.forEach(function(o){ add(o[0], o[1]); });
      sel.value = value;
    };
    fill(el('projAuthor'), 'All authors', [['mine', 'Mine (an author, or joined)']].concat(authorKeys.map(function(k){ return [k, authors[k]]; })), filters.author);
    fill(el('projKeyword'), 'All keywords', keywordNames.map(function(k){ return [k, k + ' (' + keywords[k] + ')']; }), filters.keyword);
  }

  // The address keeps the tab and the filters, so a filtered list can be linked.
  function syncHash(){
    var tab = tabs.filter(function(t){ return t.classList.contains('active'); })[0];
    var parts = [];
    if (tab && tab.getAttribute('data-tab') !== 'ongoing') parts.push(tab.getAttribute('data-tab'));
    ['q', 'author', 'keyword'].forEach(function(k){ var v = String(filters[k]).trim(); if (v) parts.push(k === 'author' && v === 'mine' ? 'mine' : k + '=' + encodeURIComponent(v)); });
    if (filters.level !== 'project') parts.push('level=' + filters.level);
    try { history.replaceState(null, '', location.pathname + location.search + (parts.length ? '#' + parts.join('&') : '')); } catch (e){}
  }

  // Leaving the page keeps its tab and filters for a project page's "Back to Projects".
  window.addEventListener('pagehide', function(){
    syncHash();
    try { sessionStorage.setItem('boldProjects:back', location.hash); } catch (e){}
  });

  function setFilter(name, value){
    filters[name] = value;
    if (name === 'q') el('projSearch').value = value;
    if (name === 'author') el('projAuthor').value = value;
    if (name === 'keyword') el('projKeyword').value = value;
    renderLists();
    syncHash();
  }

  function renderProjects(data){
    current = data;
    byPid = {};
    ['proposed', 'ongoing', 'submission', 'completed', 'planned'].forEach(function(g){ (data[g] || []).forEach(function(p){ byPid[p.pid] = p; }); });
    fillOptions();
    renderLists();
    el('projMsg').hidden = true;
    el('projects').hidden = false;
  }

  function renderLists(){
    if (!current) return;
    var groups = [['projOngoing', current.ongoing, 'cntOngoing', 'ongoing'], ['projSubmission', current.submission, 'cntSubmission', 'submission'], ['projCompleted', current.completed, 'cntCompleted', 'completed'], ['projPlanned', current.planned, 'cntPlanned', 'planned'], ['projProposed', current.proposed || [], 'cntProposed', 'proposed']];
    var shown = {};
    groups.forEach(function(g){
      var ul = el(g[0]); ul.innerHTML = '';
      var items = (g[1] || []).filter(matches);
      shown[g[3]] = items.length;
      el(g[2]).textContent = items.length || (filtering() ? '0' : '');
      if (!items.length) {
        var li = document.createElement('li');
        li.className = 'proj-none';
        li.innerHTML = '<p class="proj-empty">' + (filtering() ? 'No projects match.' : 'None') + '</p>';
        ul.appendChild(li);
      }
      items.forEach(function(p){ ul.appendChild(renderProject(p, g[3])); });
    });
    el('projClear').hidden = !filtering();
    // How many of each level there are (whatever the tab and filters).
    var counts = { project: 0, moonshot: 0, northstar: 0 };
    Object.keys(byPid).forEach(function(k){ counts[levelOf(byPid[k])]++; });
    el('lvProject').textContent = counts.project || ''; el('lvMoonshot').textContent = counts.moonshot || ''; el('lvNorthstar').textContent = counts.northstar || '';
    levelBtns.forEach(function(b){ b.setAttribute('aria-pressed', String(b.getAttribute('data-level') === filters.level)); });
    var add = document.querySelector('.proj-add');
    if (add) add.href = 'projects-register.html' + (filters.level === 'project' ? '' : '#level=' + filters.level);
    if (autoTab) {
      autoTab = false;
      var active = tabs.filter(function(t){ return t.classList.contains('active'); })[0];
      if (!active || !shown[active.getAttribute('data-tab')]) {
        var first = ['ongoing', 'submission', 'planned', 'completed', 'proposed'].filter(function(n){ return shown[n]; })[0];
        if (first) { setTab(first); syncHash(); }
      }
    }
  }

  // As typed, spaces kept (#251): words are split when matching, and the box isn't written back to.
  el('projSearch').addEventListener('input', function(){ filters.q = el('projSearch').value; renderLists(); syncHash(); });
  el('projAuthor').addEventListener('change', function(){ setFilter('author', el('projAuthor').value); });
  el('projKeyword').addEventListener('change', function(){ setFilter('keyword', el('projKeyword').value); });
  el('projClear').addEventListener('click', function(){
    filters = { q: '', author: '', keyword: '', level: filters.level };
    el('projSearch').value = ''; el('projAuthor').value = ''; el('projKeyword').value = '';
    renderLists(); syncHash();
  });

  /* ---------- stepping stones, moonshots, northstars (#248) ---------- */
  var levelBtns = Array.prototype.slice.call(document.querySelectorAll('.proj-levels [data-level]'));
  levelBtns.forEach(function(b){ b.addEventListener('click', function(){ autoTab = true; setFilter('level', b.getAttribute('data-level')); }); });

  /* ---------- list / grid ---------- */
  BOLD.mountViewToggle(document.querySelector('.view-toggle'), el('projects'), VIEW_KEY);

  /* ---------- tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  function setTab(name){
    tabs.forEach(function(t){
      var on = t.getAttribute('data-tab') === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      el(t.getAttribute('aria-controls')).hidden = !on;
    });
  }
  // A click or arrow key: the tab bar stays where it is on screen.
  function switchTo(name){
    BOLD.switchTab('.tabs', el('projects').parentNode, function(){ setTab(name); });
    syncHash();
  }
  tabs.forEach(function(t, i){
    t.addEventListener('click', function(){ switchTo(t.getAttribute('data-tab')); });
    t.addEventListener('keydown', function(e){
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      var next = tabs[(i + d + tabs.length) % tabs.length];
      switchTo(next.getAttribute('data-tab')); next.focus(); e.preventDefault();
    });
  });

  // #planned opens that tab; #keyword=rl, #author=<email>, #q=text (joined with &) set the filters;
  // #mine (the masthead's Yours) sets the author filter to Yours: the projects you're an author
  // on, registered, or joined (`joined`, from getAllProjects).
  try {
    (location.hash || '').slice(1).split('&').forEach(function(tok){
      var kv = tok.split('=');
      if (tok === 'mine') { filters.author = 'mine'; return; }
      if (kv.length === 1 && tabs.some(function(t){ return t.getAttribute('data-tab') === tok; })) return setTab(tok);
      if (kv[0] === 'q' || kv[0] === 'author' || kv[0] === 'keyword') filters[kv[0]] = decodeURIComponent(kv.slice(1).join('='));
      if (kv[0] === 'level' && /^(northstar|moonshot|project)$/.test(kv[1])) filters.level = kv[1];
    });
    el('projSearch').value = filters.q;
    autoTab = filtering();
  } catch (e){}

  function renderPage(user){
    if (!user) { cacheClear(); return; }
    if (!user.email) return;
    myKey = String(user.email).toLowerCase();
    // Once this visit has read their access, so the saved copy is checked against it.
    BOLD.onFreshAccess(function(){ loadCached('getAllProjects', user.email, renderProjects, function(){
      el('projMsg').textContent = 'Could not load projects.';
    }, hasAuthors); });
  }

  // Last, once everything above is defined: onUser runs its callback at once if
  // auth has already resolved, and it reads the cache constants and helpers.
  BOLD.onUser(renderPage);

  // Registering one is for Projects' Edit level: greyed out, with the reason, below it (PAN-BOLD sees the titles).
  var add = document.querySelector('.proj-add');
  if (add) {
    BOLD.onAccess(function(){
      var can = BOLD.can('projects', 'edit'), why = can ? '' : BOLD.cannotReason('projects', 'edit');
      add.classList.toggle('is-off', !can); add.setAttribute('aria-disabled', String(!can)); add.title = why;
    });
    add.addEventListener('click', function(e){ if (add.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
  }

})();
