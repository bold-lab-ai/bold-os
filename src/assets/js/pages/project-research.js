// A project's Research tab (2026-12-18): the project as a living paper, the AI paper of 2027: written as a paper, run as a
// lab notebook. Its masthead (authors, headline, when it last changed; its title is the page's own, above) and a strip with where it stands (its
// problem, its verifier, its runs, whether they reproduce); then numbered parts, each with its tools on its heading's
// right: 1 Problem (AutoAstra), 2 Related work (AutoBaselines), 3 Experiments (Logbook, AutoProvenance), whose results
// are a table each row of which reruns. The tools are placeholders, greyed out, until they're built.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var STAGES = { open: 'Open', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };
  var SOON = ' disabled title="Not built yet"';
  // Each part's tools (placeholders until built): what each does, in a line.
  var TOOLS = {
    problem: [{ key: 'autoastra', name: 'AutoAstra', what: 'An AutoResearch baseline, from the AutoAstra project: it attempts the problem against its verifier.' }],
    related: [{ key: 'autobaselines', name: 'AutoBaselines', what: 'Runs the baselines AutoKaggle identified for the problem, scored by its verifier.' }],
    experiments: [
      { key: 'logbook', name: 'Logbook', what: 'Keeps every run: what ran, with which settings, and its score.' },
      { key: 'autoprovenance', name: 'AutoProvenance', what: 'Traces each result to the code, data and verifier version that made it, so anyone can rerun it.' }
    ]
  };

  // The problems it explores (Part of › Explores, and its open problem), each loaded once (benchmarkRegistry get).
  var got = {};   // problem id → { data } | { error } | 'loading'
  function problemIds(card){
    var ids = (card.problems || []).slice();
    if (card.openProblemId && ids.indexOf(card.openProblemId) < 0) ids.push(card.openProblemId);
    return ids.filter(function(id){ return /^ak-[a-f0-9]{24}$/.test(id); });
  }
  function load(ids, redraw){
    ids.forEach(function(id){
      if (got[id]) return;
      got[id] = 'loading';
      firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry')({ action: 'get', problem_id: id })
        .then(function(r){ got[id] = { data: r.data }; }, function(err){ got[id] = { error: (err && err.message) || 'It didn’t load.' }; })
        .then(redraw);
    });
  }
  function problemUrl(id, tab){ return 'problem.html?problem=' + encodeURIComponent(id) + (tab ? '#tab=' + tab : ''); }
  // The latest verifier of the first problem that has one, for the strip.
  function latestVerifier(ids){
    for (var i = 0; i < ids.length; i++) { var g = got[ids[i]]; if (g && g.data && (g.data.versions || []).length) return g.data.versions[0]; }
    return null;
  }
  function day(t){ return t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }

  // ---------- the masthead and where it stands ----------
  function mastHtml(card, o, ids){
    var authors = (o.authors || []).filter(Boolean);
    var v = latestVerifier(ids), loading = ids.some(function(id){ return got[id] === 'loading' || !got[id]; });
    var cell = function(k, val, sub, state){ return '<div class="lp-cell' + (state ? ' is-' + state : '') + '"><span class="lp-k">' + k + '</span><span class="lp-v">' + val + '</span>' + (sub ? '<span class="lp-sub">' + sub + '</span>' : '') + '</div>'; };
    return '<header class="lp-mast">' +
      '<div class="lp-kicker"><span>Living paper</span>' + (card.updatedAt ? '<span>Updated ' + esc(day(card.updatedAt)) + '</span>' : '') +
        '<button type="button" class="btn-box lp-repro"' + SOON + '>Reproduce all</button></div>' +
      (authors.length ? '<p class="lp-authors">' + authors.map(esc).join(', ') + '</p>' : '') +
      (card.oneLiner ? '<p class="lp-abstract">' + esc(card.oneLiner) + '</p>' : '') +
      '<div class="lp-strip" role="list">' +
        cell('Problem', ids.length ? (ids.length === 1 ? 'Linked' : ids.length + ' linked') : 'None yet', '', ids.length ? 'ok' : 'none') +
        cell('Verifier', v ? 'Version ' + esc(String((v.evaluator || {}).version || '?')) : loading && ids.length ? '…' : 'None yet', v ? esc(STAGES[v.stage] || v.stage || '') + (v.approval ? ', approved' : '') : '', v ? (v.approval ? 'ok' : 'part') : 'none') +
        cell('Runs', '0', 'none logged yet', 'none') +
        cell('Reproduced', '—', 'nothing to rerun yet', 'none') +
      '</div></header>';
  }

  // ---------- the parts ----------
  function toolsHtml(key){
    return '<div class="lp-tools">' + TOOLS[key].map(function(t){
      return '<button type="button" class="lp-tool" data-tool="' + t.key + '"' + SOON + '><span class="lp-tool-run" aria-hidden="true">▶</span>' + esc(t.name) + '</button>';
    }).join('') + '</div>';
  }
  function toolNotes(key){
    return '<ul class="lp-notes">' + TOOLS[key].map(function(t){ return '<li><b>' + esc(t.name) + '</b> ' + esc(t.what) + '</li>'; }).join('') + '</ul>';
  }
  function part(n, key, title, body){
    return '<section class="lp-part" aria-labelledby="lp-' + key + '"><div class="lp-head"><span class="lp-n" aria-hidden="true">' + n + '</span>' +
      '<h3 class="lp-h" id="lp-' + key + '">' + esc(title) + '</h3>' + toolsHtml(key) + '</div>' + toolNotes(key) + body + '</section>';
  }

  // 1 Problem: each problem as a definition, and its verifier as a small card.
  function verifierCard(id, d){
    var p = d.problem || {}, versions = d.versions || [];
    if (!BoldProblemCategory.needsVerifier(p)) return '<p class="lp-note">' + (BoldProblemCategory.of(p) === 'benchmark' ? 'It builds a benchmark: no separate verifier.' : 'An open question: no verifier needed.') + '</p>';
    if (!versions.length) return '<div class="lp-verifier is-empty"><span class="lp-k">Verifier</span><span>None yet. <a href="' + esc(problemUrl(id)) + '">Add one on the problem</a>.</span></div>';
    var r = versions[0], e = r.evaluator || {};
    return '<div class="lp-verifier"><span class="lp-k">Verifier</span>' +
      '<a class="lp-verifier-name" href="' + esc(problemUrl(id, 'releases') + '&release=' + encodeURIComponent(r.id)) + '">' + esc(r.title || 'Verifier') + '</a>' +
      '<span class="lp-tag">v' + esc(String(e.version || '?')) + '</span><span class="lp-tag' + (r.approval ? ' is-ok' : '') + '">' + esc(STAGES[r.stage] || r.stage || '') + (r.approval ? ', approved' : '') + '</span>' +
      (e.repository ? '<a href="' + esc(e.repository) + '" target="_blank" rel="noopener">Repository</a>' : '') +
      (versions.length > 1 ? '<a href="' + esc(problemUrl(id, 'releases')) + '">' + (versions.length - 1) + (versions.length === 2 ? ' older version' : ' older versions') + '</a>' : '') + '</div>';
  }
  function problemHtml(id, titles){
    var g = got[id], d = g && g.data, p = (d && d.problem) || {};
    var out = '<div class="lp-def"><span class="lp-def-label">Definition</span><a class="lp-def-title" href="' + esc(problemUrl(id)) + '">' + esc(p.title || titles[id] || 'A problem in the Problem Bank') + '</a>';
    if (!g || g === 'loading') return out + '<p class="lp-note">Loading…</p></div>';
    if (g.error) return out + '<p class="lp-note">' + esc(g.error) + '</p></div>';
    return out + (p.objective && p.objective !== p.title ? '<p class="lp-def-text">' + esc(p.objective) + '</p>' : '') + verifierCard(id, d) + '</div>';
  }

  // 3 Experiments: the results, a table each row of which reruns; empty until Logbook keeps runs.
  function resultsHtml(){
    return '<div class="lp-table-wrap"><table class="lp-table"><caption>Results</caption><thead><tr><th scope="col">Method</th><th scope="col" class="is-num">Score</th>' +
      '<th scope="col">Verifier</th><th scope="col">When</th><th scope="col">Provenance</th><th scope="col"><span class="lp-sr">Rerun</span></th></tr></thead>' +
      '<tbody><tr class="is-empty"><td colspan="6">No runs yet. Each run Logbook keeps is a row: its method, its score, the verifier version that scored it and what made it, with Reproduce to run it again.</td></tr></tbody></table></div>';
  }

  // The tab: `card` the project's card; `rmap` the research map (the Problem Bank's titles), or null; `o` { authors }.
  function html(card, rmap, redraw, o){
    o = o || {};
    var ids = problemIds(card), titles = {};
    ((rmap && rmap.problems) || []).forEach(function(p){ titles[p.id] = p.title; });
    load(ids, redraw);
    return '<article class="lp">' + mastHtml(card, o, ids) +
      part(1, 'problem', 'Problem', ids.length ? ids.map(function(id){ return problemHtml(id, titles); }).join('')
        : '<p class="lp-empty">Not attached to a problem yet: choose one in Overview › Details › Part of, or <a href="problems.html">find one in the Problem Bank</a>.</p>') +
      part(2, 'related', 'Related work', '<p class="lp-empty">Nothing yet. What AutoBaselines finds and runs is written here, each baseline with its score.</p>') +
      part(3, 'experiments', 'Experiments', resultsHtml()) +
      '</article>';
  }

  window.ProjectResearch = { html: html };
})();
