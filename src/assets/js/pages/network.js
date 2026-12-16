// Network (network.html, under People): everyone's interactions (connections.js) and what's on BOLD.OS, as a Graph (a map
// to pan and zoom: content-graph.js), as a Lineage (who brought whom into BOLD) or as what each contributed and used
// (balance.js). The Graph's filters: kinds of thing, kinds of line and groups of Who is BOLD (and outside BOLD), each on or
// off, and since which day (a slider from 1 August 2026). Find someone or something goes there. PIs and admins can rebuild every interaction from the documents they
// come from (rebuildInteractions). What it showed last time is kept in this browser (BOLD.kept) and shown at once, while it asks again.
(function(){
  var esc = BOLD.escapeHtml, C = window.BoldConnections, B = window.BoldBalance, G = window.BoldContentGraph;
  var graph = document.getElementById('nwGraph');
  if (!graph || !BOLD.getAuth() || !C || !B || !G || !window.BoldJoin) return;
  var el = function(id){ return document.getElementById(id); };
  var all = null, dir = null, me = '', g = null, selected = '', map = null, content = null, missing = false; // content: contentGraph's answer; missing: it couldn't be loaded
  var view = ['lineage', 'balance'].indexOf(location.hash.slice(1)) >= 0 ? location.hash.slice(1) : 'graph', since = 0, balance = null, shown = null; // balance: contentBalance's answer; shown: its people drawn
  var old = 0, stale = false, places = null; // old: when what's on show was kept, until the latest is here; stale: the latest couldn't be had; places: where the map's things were
  // since: days after START (0: everything)
  // Each is on or off (people outside BOLD: 'outside').
  var kinds = {}, lines = { made: true, did: true, used: true, viewed: true, people: true }, groups = { outside: true };
  // About how many neighbours each thing is placed by (functions/places.js PERPLEXITIES): which of them, and the one to start with.
  var NEAR = 30, near = NEAR;
  function nears(){ return Object.keys((content && content.maps) || {}).map(Number).sort(function(a, b){ return a - b; }); }
  function nearNow(){ var all = nears(); return all.indexOf(near) >= 0 ? near : all[0]; }
  G.KINDS.forEach(function(k){ kinds[k[0]] = true; });
  BoldJoin.CATEGORIES.forEach(function(c){ groups[c[0]] = true; });
  var START = new Date(2026, 7, 1), DAY = 86400000, find = '';
  var days = function(){ return Math.max(0, Math.round((new Date().setHours(0, 0, 0, 0) - START) / DAY)); };
  var dayOf = function(n){ var d = new Date(START); d.setDate(d.getDate() + n); return d; };
  var dayText = function(n){ return dayOf(n).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  var lastClick = {};

  function nearText(){ var all = nears(), n = nearNow(); return n + (n === all[0] ? ': small, tight groups' : n === all[all.length - 1] ? ': broad themes' : ''); }
  var filtering = false;   // whether the filters are open
  // How many of the filters are set to something else than to start with.
  function setNow(){
    var whole = function(o){ return Object.keys(o).every(function(k){ return o[k]; }); };
    return (whole(groups) ? 0 : 1) + (view === 'graph' ? (since ? 1 : 0) + (near !== NEAR ? 1 : 0) + (whole(kinds) ? 0 : 1) + (whole(lines) ? 0 : 1) : 0);
  }
  // The tabs, then Find and the button that opens the filters (as on Conversations): Show, Lines and Who, each on or off
  // (connections.js), with its mark on the graph; Since, a slider by day.
  function controls(){
    var onGraph = view === 'graph', row = function(html){ return '<div class="cx-ctl-row">' + html + '</div>'; };
    Array.prototype.forEach.call(document.querySelectorAll('#nwTabs .tab'), function(b){
      var on = b.getAttribute('data-view') === view;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
    });
    el('nwControls').innerHTML = (view === 'lineage' ? '' : row(C.pair('Find', '<span class="cx-finder"><input class="cx-field cx-find" type="search" id="nwFind" placeholder="' + (onGraph ? 'Someone or something' : 'Someone') + '" aria-label="Find someone' + (onGraph ? ' or something' : '') + '" list="nwPeople" value="' + esc(find) + '">' + BOLD.filterButton(filtering, setNow()) + '</span>')) +
      (!filtering ? '' : '<div class="cx-filters">' +
        (onGraph ? row(C.pair('Show', C.chips('Show', 'data-kind', G.KINDS.map(function(k){ return [k[0], k[1], undefined, G.icon(k[0])]; }), function(k){ return kinds[k]; }))) +
          row(C.pair('Lines', C.chips('Lines', 'data-line', G.LINES.map(function(l){ return [l[0], l[1], undefined, G.lineIcon(l[0])]; }), function(k){ return lines[k]; }))) : '') +
        row(C.pair('Who', C.chips('Who', 'data-group', BoldJoin.CATEGORIES.concat([['outside', 'Outside BOLD']]), function(k){ return groups[k]; }))) +
        (onGraph ? row(C.pair('Since', '<input type="range" class="cx-since" id="nwSince" min="0" max="' + days() + '" step="1" value="' + Math.min(since, days()) + '" aria-label="Since">' +
          '<output class="cx-since-day" id="nwSinceDay" for="nwSince">' + dayText(Math.min(since, days())) + '</output>')) : '') +
        (onGraph && nears().length > 1 ? row(C.pair('Perplexity', '<input type="range" class="cx-since" id="nwNear" min="0" max="' + (nears().length - 1) + '" step="1" value="' + nears().indexOf(nearNow()) + '" aria-label="Perplexity" aria-valuetext="' + nearNow() + '">' +
          '<output class="cx-since-day" id="nwNearNow" for="nwNear">' + nearText() + '</output>')) : '') +
        '<button type="button" class="btn-text" id="nwClear"' + (setNow() ? '' : ' hidden') + '>Clear</button></div>'));
  }

  var said = '';
  function say(text){ said = text; el('nwMsg').textContent = text + oldText(old, stale); }
  // What's on show is from last time: since when, and whether newer is coming.
  function oldText(at, failed){
    return !at ? '' : ' · ' + (failed ? 'Couldn’t get the latest. ' : 'Getting the latest. ') + 'This is from ' + new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function build(asWas){
    el('nwMap').hidden = el('nwHow').hidden = view !== 'graph';
    if (view === 'lineage') { drawLineage(); return; }
    if (view === 'balance') { if (!asked && (!balance || balanceOld)) { balanceStale = false; askBalance(); } drawBalance(); return; }
    graph.hidden = true; el('nwPerson').innerHTML = '';
    var from = since ? dayOf(since).getTime() : 0;
    g = G.build(content, all, { map: nears().length ? content.maps[nearNow()] : null, kinds: kinds, lines: lines, from: from, person: function(e){
      var d = dir[e];
      return e.indexOf('@') > 0 && !(d && d.test && e !== me) && !!groups[d && d.member ? d.group : 'outside'];   // what BOLD.OS did itself is by a name, not an email
    } });
    var people = g.nodes.filter(function(v){ return !v.thing; }).length, count = function(n, one, many){ return n.toLocaleString('en-GB') + ' ' + (n === 1 ? one : many); };
    say((missing ? 'Couldn’t load what’s on BOLD.OS, so these are only people. Try reloading the page. ' : '') +
      (g.nodes.length ? [count(people, 'person', 'people'), count(g.nodes.length - people, 'thing', 'things'), count(g.edges.length, 'line', 'lines')].join(' · ') : 'Nothing for these filters.'));
    el('nwPeople').innerHTML = g.nodes.map(function(v){ return '<option value="' + esc(C.nameOf(dir, v.id, g)) + '">'; }).join('');
    el('nwMap').hidden = !g.nodes.length;
    if (!map) map = G.mount(el('nwMap'), {
      places: places, onSettled: function(p){ if (content && !setNow()) BOLD.kept.set('networkPlaces', p); },
      nameOf: function(id){ return C.nameOf(dir, id, g); }, hrefOf: function(id){ return C.hrefOf(dir, id, me, g); },
      says: function(x){ return C.sentence(x, dir, me) + (x.at ? ' · ' + C.day(x.at) : ''); },
      whoOf: function(e){ var d = dir[e], c = d && d.member && BoldJoin.CATEGORIES.filter(function(k){ return k[0] === d.group; })[0]; return c ? c[1] : 'Outside BOLD'; }, classOf: function(e){ return C.nodeClass(dir, { id: e }); }
    });
    map.show(g, asWas === true);
    // What each mark and line is, of those that are on (the filters, which say it too, may be closed).
    var keys = function(list, on, icon){ return list.filter(function(x){ return on[x[0]]; }).map(function(x){ return '<span class="cx-key">' + icon(x[0]) + '<span>' + esc(x[1]) + '</span></span>'; }).join(''); };
    var marks = keys(G.KINDS, kinds, function(k){ return G.icon(k); }), drawn = keys(G.LINES, lines, G.lineIcon);
    el('nwLegend').innerHTML = g.nodes.length ? C.bar([marks ? ['Things', marks] : null, drawn ? ['Lines', drawn] : null, C.groupsRow()], 'cx-legend') : '';
  }

  // What each person contributed and used: asked for when it's first opened, last time's on show meanwhile.
  var asked = false, balanceOld = 0, balanceStale = false;
  function askBalance(){
    asked = true;
    BOLD.kept.get('balance').then(function(k){ if (k && !balance) { balance = k.value; balanceOld = k.at; if (view === 'balance') drawBalance(); } });
    firebase.app().functions('europe-west2').httpsCallable('contentBalance')({}).then(function(r){ balance = r.data; balanceOld = 0; BOLD.kept.set('balance', balance); })
      .catch(function(err){
        console.error('[BOLD Network] contentBalance failed', err);
        asked = false;   // asked again when it's next opened
        if (/permission-denied|unauthenticated/.test(err && err.code)) { BOLD.kept.drop(); balance = null; balanceOld = 0; }
        balanceStale = true;
      }).then(function(){ if (view === 'balance' && all) drawBalance(); });
  }
  function drawBalance(){
    if (!balance) {
      el('nwMsg').textContent = balanceStale ? 'Couldn’t load what people contributed and used. Try again in a moment.' : 'Loading…';
      graph.hidden = true; el('nwLegend').innerHTML = ''; el('nwPerson').innerHTML = '';
      return;
    }
    shown = B.rows(balance, function(e){ var d = dir[e]; return !(d && d.test && e !== me) && !!groups[d && d.member ? d.group : 'outside']; }, function(e){ return C.nameOf(dir, e); });
    if (!shown.some(function(p){ return p.id === selected; })) selected = '';
    el('nwPeople').innerHTML = shown.map(function(p){ return '<option value="' + esc(p.name) + '">'; }).join('');
    el('nwMsg').textContent = B.summary(shown, balance.since) + oldText(balanceOld, balanceStale);
    graph.hidden = !shown.length;
    graph.innerHTML = B.svg(shown, { dir: dir, me: me, selected: selected, narrow: graph.parentNode.clientWidth < 600, classOf: function(id){ return C.nodeClass(dir, { id: id }); } });
    var there = {}; shown.forEach(function(p){ there[C.nodeClass(dir, p)] = 1; });
    el('nwLegend').innerHTML = B.legendHtml(BoldJoin.CATEGORIES.map(function(c){ return ['pp-' + c[0], c[1]]; }).concat([['is-outside', 'Outside BOLD']]).filter(function(x){ return there[x[0]]; }), shown);
    el('nwPerson').innerHTML = B.detailsHtml(balance, shown, selected, function(e){ return C.hrefOf(dir, e, me); });
  }

  function drawLineage(){
    var html = C.lineageHtml(all, dir, me);
    say(html ? 'Who brought whom into BOLD: whoever invited them, else their point of contact, else a supervisor, else who approved them. Then their moves between groups.' : 'Nobody’s lineage is known yet.');
    graph.hidden = !html;
    graph.innerHTML = html;
    el('nwLegend').innerHTML = '';
    el('nwPerson').innerHTML = '';
  }

  document.addEventListener('click', function(e){
    var k = e.target.closest('[data-kind]'), gr = e.target.closest('[data-group]'), v = e.target.closest('[data-view]'), l = e.target.closest('[data-line]'), n = e.target.closest('.cx-node');
    if (e.target.closest('.bs-filterbtn')) { filtering = !filtering; controls(); el('nwControls').querySelector('.bs-filterbtn').focus(); }
    else if (e.target.closest('#nwClear')) {
      since = 0; near = NEAR; [kinds, lines, groups].forEach(function(o){ Object.keys(o).forEach(function(k){ o[k] = true; }); });
      controls(); build();
    }
    else if (v) BOLD.switchTab('#nwTabs', document.querySelector('main'), function(){
      view = v.getAttribute('data-view'); graph.classList.toggle('is-engraving', !!e.shiftKey && view === 'lineage');
      history.replaceState(null, '', view === 'graph' ? location.pathname + location.search : '#' + view);
      controls(); if (all) build();
    });
    else if (l) { lines[l.getAttribute('data-line')] = !lines[l.getAttribute('data-line')]; controls(); build(); }
    else if (k) { kinds[k.getAttribute('data-kind')] = !kinds[k.getAttribute('data-kind')]; controls(); build(); }
    else if (gr) { groups[gr.getAttribute('data-group')] = !groups[gr.getAttribute('data-group')]; controls(); build(); }
    else if (n && graph.contains(n)) {
      if (view === 'lineage') { var h = n.getAttribute('data-href'); if (h) location.href = h; return; }
      var id = n.getAttribute('data-id'), now = e.timeStamp; // when clicked, not when handled (redraws are slow)
      // A double click opens its page (each click redraws, so the browser's dblclick never fires).
      if (lastClick.id === id && now - lastClick.at < 500) { var h2 = C.hrefOf(dir, id, me); if (h2) { window.open(h2, '_blank', 'noopener'); return; } }
      lastClick = { id: id, at: now };
      selected = selected === id ? '' : id; drawBalance();
    }
    // An empty part of the chart: nothing selected.
    else if (selected && view === 'balance' && graph.contains(e.target)) { selected = ''; drawBalance(); }
  });
  graph.addEventListener('keydown', function(e){
    var n = e.target.closest && e.target.closest('.cx-node');
    if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); n.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  });
  C.bindHover(graph);
  // Since and Perplexity: what they're at shows as the slider moves; the graph is rebuilt once a frame at most.
  var pending = false;
  document.addEventListener('input', function(e){
    if (e.target.id === 'nwSince') { since = Number(e.target.value); el('nwSinceDay').textContent = dayText(since); }
    else if (e.target.id === 'nwNear') { near = nears()[Number(e.target.value)]; el('nwNearNow').textContent = nearText(); e.target.setAttribute('aria-valuetext', near); }
    else return;
    el('nwControls').querySelector('.bs-filterbtn').outerHTML = BOLD.filterButton(filtering, setNow()); el('nwClear').hidden = !setNow();
    if (!pending && all) { pending = true; requestAnimationFrame(function(){ pending = false; build(); }); }
  });
  // Find (it's redrawn with the controls, so listened for on the page).
  document.addEventListener('change', function(e){
    if (e.target.id !== 'nwFind') return;
    find = e.target.value;
    var q = find.trim().toLowerCase();
    var name = function(v){ return C.nameOf(dir, v.id, g).toLowerCase(); };
    var list = view === 'balance' ? shown || [] : g ? g.nodes : [];
    var hit = q && (list.filter(function(v){ return name(v) === q; })[0] || list.filter(function(v){ return name(v).indexOf(q) >= 0; })[0]);
    if (hit && view === 'graph') map.choose(hit.id);
    else if (hit) { selected = hit.id; drawBalance(); }
  });
  el('nwRebuild').addEventListener('click', function(){
    var b = this; b.disabled = true; el('nwRebuildMsg').textContent = 'Rebuilding…';
    firebase.app().functions('europe-west2').httpsCallable('rebuildInteractions')({}).then(function(r){
      el('nwRebuildMsg').textContent = 'Done: ' + r.data.count + ' interactions from ' + r.data.sources + ' documents.';
      return load();
    }).catch(function(err){ el('nwRebuildMsg').textContent = err.message || 'Couldn’t rebuild.'; })
      .then(function(){ b.disabled = false; });
  });

  // For PIs and admins: how placing everything by what it's about stands (functions/embeddings.js), and starting it.
  function similar(s){
    s = s || {};
    el('nwSimilar').textContent = s.on ? 'Work it out now' : 'Place by meaning';
    el('nwSimilarMsg').textContent = s.state === 'failed' ? 'Placing things by meaning: the last run failed' + (s.error ? ' (' + s.error + ').' : '.') : s.on ? 'Where things go is worked out every night between 2 and 4, from what they’re about.' + (s.things ? ' ' + s.things + ' things so far.' : '') : '';
  }
  el('nwSimilar').addEventListener('click', function(){
    var b = this;
    BOLD.confirmAction({ title: 'Place everything by what it’s about?', go: 'Start', always: true, effects: ['Send the words of everything open on BOLD.OS (projects, problems, conversations, guides and the rest) to the lab’s embedding model (Settings › BOLD Agent)',
      'Do it again every night between 2 and 4, for what’s new or changed'], warn: 'What’s sent may be logged: on Sofya’s server, for training.' }).then(function(ok){
      if (!ok) return;
      b.disabled = true; el('nwSimilarMsg').textContent = 'Working it out… This can take a few minutes.';
      return firebase.app().functions('europe-west2').httpsCallable('embedNow', { timeout: 540000 })({}).then(function(r){
        similar(Object.assign({ on: true }, r.data));
        if (r.data.state !== 'done') return;
        return load().then(function(){ el('nwSimilarMsg').textContent = 'Done: ' + r.data.things + ' things placed.'; }, function(err){
          console.error('[BOLD Network] loading the new places failed', err); el('nwSimilarMsg').textContent = 'Done. Reload the page to see it.'; });
      })
        .catch(function(err){ el('nwSimilarMsg').textContent = err.message || 'Couldn’t start it.'; }).then(function(){ b.disabled = false; });
    });
  });

  // What it showed last time, drawn while load() asks for the latest.
  function showOld(){
    return Promise.all([BOLD.kept.get('network'), BOLD.kept.get('networkPlaces')]).then(function(r){
      if (!r[0] || all) return;
      var v = r[0].value;
      content = v.content; dir = v.dir; all = v.all; old = r[0].at; places = (r[1] && r[1].value) || null;
      controls(); build(true); similar(content.similar);
    });
  }
  function load(){
    // Asked again once if it fails: without it, there are only people to show (or what it was last time).
    var ask = function(){ return firebase.app().functions('europe-west2').httpsCallable('contentGraph')({}); };
    var refused = function(err){ return /permission-denied|unauthenticated/.test(err && err.code); };
    var things = ask().catch(function(err){ if (refused(err)) throw err; return new Promise(function(ok){ setTimeout(ok, 1500); }).then(ask); }).then(function(r){ return r.data; })
      .catch(function(err){ console.error('[BOLD Network] contentGraph failed', err); if (refused(err)) { BOLD.kept.drop(); old = 0; content = null; } return null; });
    return Promise.all([C.loadAll(), C.directory(), things]).then(function(r){
      if (!r[2] && old) throw new Error('contentGraph');
      var was = old && JSON.stringify([content, dir, all]), now = C.withoutTests(r[0], r[1]);
      missing = !r[2]; content = r[2]; dir = r[1]; all = now; old = 0; stale = false;
      if (content) BOLD.kept.set('network', { content: content, dir: dir, all: all });
      if (!el('nwControls').contains(document.activeElement)) controls();   // not from under whoever's typing in Find
      // The same as last time: only the line that said so goes.
      if (was && was === JSON.stringify([content, dir, all])) { if (view !== 'balance') el('nwMsg').textContent = said; }
      else build();
      similar(content && content.similar);
    });
  }

  BOLD.onUser(function(user){
    if (!user) return;
    me = String(user.email || '').toLowerCase();
    controls();
    showOld().catch(function(err){ console.error('[BOLD Network] last time’s', err); });
    load().catch(function(err){
      console.error('[BOLD Network] loading failed', err);
      if (err && err.code === 'permission-denied') { BOLD.kept.drop(); old = 0; }
      if (old) { stale = true; if (view !== 'balance') say(said); return; }
      el('nwMap').hidden = graph.hidden = true;
      el('nwMsg').textContent = 'Couldn’t load the network. Try reloading the page.';
    });
    firebase.app().functions('europe-west2').httpsCallable('getMyAccess')({}).then(function(r){ el('nwAdmin').hidden = !r.data.fullWrite; }).catch(function(){});
  });
})();
