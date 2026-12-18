// A project's Research tab (2026-12-18): the project as a living paper, laid out as the Overview's pitch (project.css
// .pj-pitch-piece: each part's title in the margin beside its text). Problem: the problem it explores and its verifier,
// with AutoAstra; Related work, with AutoBaselines; Experiments, with Logbook and AutoProvenance. The tools are
// placeholders, greyed out, until they're built.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var STAGES = { open: 'open', implemented: 'implemented', checked: 'checked', validated: 'validated' };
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

  // Its verifier, in a line: the latest version, how far it's got, its repository, and how many older ones.
  function verifierHtml(id, d){
    var p = d.problem || {}, versions = d.versions || [];
    if (!BoldProblemCategory.needsVerifier(p)) return BoldProblemCategory.of(p) === 'benchmark' ? 'It builds a benchmark: no separate verifier.' : 'An open question: no verifier needed.';
    if (!versions.length) return 'None yet. <a href="' + esc(problemUrl(id)) + '">Add one on the problem</a>.';
    var r = versions[0], e = r.evaluator || {};
    return '<a href="' + esc(problemUrl(id, 'releases') + '&release=' + encodeURIComponent(r.id)) + '">' + esc(r.title || 'Verifier') + ', version ' + esc(String(e.version || '?')) + '</a>' +
      ' <span class="detail-muted">· ' + esc(STAGES[r.stage] || r.stage || '') + (r.approval ? ', approved' : '') + '</span>' +
      (e.repository ? ' · <a href="' + esc(e.repository) + '" target="_blank" rel="noopener">repository</a>' : '') +
      (versions.length > 1 ? ' · <a href="' + esc(problemUrl(id, 'releases')) + '">' + (versions.length - 1) + (versions.length === 2 ? ' older version' : ' older versions') + '</a>' : '');
  }
  function problemHtml(id, titles){
    var g = got[id], d = g && g.data, p = (d && d.problem) || {};
    var out = '<div class="pr-problem"><a class="pr-problem-title" href="' + esc(problemUrl(id)) + '">' + esc(p.title || titles[id] || 'A problem in the Problem Bank') + '</a>';
    if (!g || g === 'loading') return out + '<p class="detail-muted">Loading…</p></div>';
    if (g.error) return out + '<p class="detail-muted">' + esc(g.error) + '</p></div>';
    return out + (p.objective && p.objective !== p.title ? '<p class="pr-text">' + esc(p.objective) + '</p>' : '') +
      '<p class="pr-verifier"><span class="pr-k">Verifier</span> ' + verifierHtml(id, d) + '</p></div>';
  }

  // A part's tools: each its button, greyed out until built, and what it does.
  function toolsHtml(key){
    return '<ul class="pr-tools">' + TOOLS[key].map(function(t){
      return '<li><button type="button" class="btn-box" data-tool="' + t.key + '" disabled title="Not built yet">Run ' + esc(t.name) + '</button>' +
        '<span class="pr-tool-what">' + esc(t.what) + '</span></li>';
    }).join('') + '</ul>';
  }
  function part(key, title, body){
    return '<section class="pj-pitch-piece pr-part" aria-label="' + esc(title) + '"><h3 class="pj-pitch-h">' + esc(title) + '</h3>' +
      '<div class="pj-pitch-text">' + body + toolsHtml(key) + '</div></section>';
  }

  // The tab: `card` the project's card; `rmap` the research map (the Problem Bank's titles), or null.
  function html(card, rmap, redraw){
    var ids = problemIds(card), titles = {};
    ((rmap && rmap.problems) || []).forEach(function(p){ titles[p.id] = p.title; });
    load(ids, redraw);
    return '<div class="pr">' +
      part('problem', 'Problem', ids.length ? ids.map(function(id){ return problemHtml(id, titles); }).join('')
        : '<p class="pr-text detail-muted">Not attached to a problem yet: choose one in Overview › Details › Part of, or <a href="problems.html">find one in the Problem Bank</a>.</p>') +
      part('related', 'Related work', '<p class="pr-text detail-muted">Nothing yet.</p>') +
      part('experiments', 'Experiments', '<p class="pr-text detail-muted">No experiments yet. Each will show its result, the verifier version that scored it and how it ran, with a way to rerun it.</p>') +
      '</div>';
  }

  window.ProjectResearch = { html: html };
})();
