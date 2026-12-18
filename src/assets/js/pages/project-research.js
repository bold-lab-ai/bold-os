// A project's Research tab (2026-12-18): the project as a living paper. The problem it explores and that problem's
// verifier, then Related work (AutoContext), Baselines (AutoBaselines) and Method (AutoAstra), each written by its
// tool, and Experiments, each reproducible with a click. The tools are placeholders until they're built.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var STAGES = { open: 'Open problem', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };
  // Its sections after the problem, in a paper's order, each written by a research tool (placeholders until built).
  var SECTIONS = [
    { key: 'context', title: 'Related work', tool: 'AutoContext', what: 'looks for the literature on the problem and writes the review.' },
    { key: 'baselines', title: 'Baselines', tool: 'AutoBaselines', what: 'runs the baselines AutoKaggle identified for the problem, scored by its verifier.' },
    { key: 'method', title: 'Method', tool: 'AutoAstra', what: 'an AutoResearch baseline, from the AutoAstra project: it attempts the problem against its verifier.' }
  ];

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
  // Its verifiers: every version registered, newest first (the get call sorts them), the latest marked.
  function verifierHtml(id, d){
    var p = d.problem || {}, versions = d.versions || [];
    var cat = BoldProblemCategory.of(p);
    if (!BoldProblemCategory.needsVerifier(p)) return '<p class="detail-muted">' + (cat === 'benchmark' ? 'It builds a benchmark: no separate verifier.' : 'An open question: no verifier needed.') + '</p>';
    if (!versions.length) return '<p class="detail-muted">No verifier yet. <a href="' + esc(problemUrl(id)) + '">Add one on the problem</a>.</p>';
    return '<ul class="pr-verifiers">' + versions.slice(0, 3).map(function(r, i){
      var e = r.evaluator || {};
      return '<li><a href="' + esc(problemUrl(id, 'releases') + '&release=' + encodeURIComponent(r.id)) + '">' + esc(r.title || 'Verifier') + ' · version ' + esc(String(e.version || '?')) + '</a>' +
        ' <span class="detail-muted">' + esc(STAGES[r.stage] || r.stage || '') + (r.approval ? ', approved' : '') + (i === 0 ? ' · latest' : '') + '</span>' +
        (e.repository ? ' · <a href="' + esc(e.repository) + '" target="_blank" rel="noopener">Repository</a>' : '') + '</li>';
    }).join('') + '</ul>' + (versions.length > 3 ? '<p class="detail-muted"><a href="' + esc(problemUrl(id, 'releases')) + '">All ' + versions.length + ' versions</a></p>' : '');
  }
  function problemHtml(id, titles){
    var g = got[id], title = titles[id] || id;
    var head = '<h4 class="pr-problem-title"><a href="' + esc(problemUrl(id)) + '">' + esc(g && g.data && g.data.problem && g.data.problem.title || title) + '</a></h4>';
    if (!g || g === 'loading') return '<li>' + head + '<p class="detail-muted">Loading…</p></li>';
    if (g.error) return '<li>' + head + '<p class="detail-muted">' + esc(g.error) + '</p></li>';
    var p = g.data.problem || {};
    return '<li>' + head + (p.objective && p.objective !== p.title ? '<p class="pr-objective">' + esc(p.objective) + '</p>' : '') +
      '<div class="pr-label">Verifier</div>' + verifierHtml(id, g.data) + '</li>';
  }

  // The tab: `card` the project's card; `rmap` the research map (titles of the Problem Bank's problems), or null.
  function html(card, rmap, redraw){
    var ids = problemIds(card), titles = {};
    ((rmap && rmap.problems) || []).forEach(function(p){ titles[p.id] = p.title; });
    load(ids, redraw);
    var out = '<div class="pr">';
    out += '<section class="pr-sec" aria-labelledby="pr-problem-h"><h3 class="pj-sec-h" id="pr-problem-h">Problem</h3>' +
      (ids.length ? '<ul class="pr-problems">' + ids.map(function(id){ return problemHtml(id, titles); }).join('') + '</ul>'
        : '<p class="detail-muted">Not attached to a problem yet: choose one in Overview › Details › Part of, or <a href="problems.html">find one in the Problem Bank</a>.</p>') +
      '</section>';
    SECTIONS.forEach(function(t){
      out += '<section class="pr-sec" aria-labelledby="pr-' + t.key + '-h"><div class="pj-sec-head"><h3 class="pj-sec-h" id="pr-' + t.key + '-h">' + t.title + '</h3>' +
        '<button type="button" class="join-btn" data-tool="' + t.key + '" disabled title="Not built yet">Run ' + esc(t.tool) + '</button></div>' +
        '<p class="detail-muted">' + esc(t.tool) + ': ' + esc(t.what) + ' Nothing yet.</p></section>';
    });
    out += '<section class="pr-sec" aria-labelledby="pr-exp-h"><h3 class="pj-sec-h" id="pr-exp-h">Experiments</h3>' +
      '<p class="detail-muted">No experiments yet. Each will show its result, the verifier version that scored it and how it ran, with Reproduce to run it again.</p></section>';
    return out + '</div>';
  }

  window.ProjectResearch = { html: html };
})();
