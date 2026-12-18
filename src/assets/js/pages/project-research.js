// A project's Research tab (2026-12-18): the project as a living paper, the AI paper of 2027: written as a paper, run as a
// lab notebook. Its masthead (authors, headline, when it last changed; its title is the page's own, above; Logbook and
// AutoProvenance, for every run, and Reproduce all) and a strip with where it stands; then numbered parts: 1 Problem
// (AutoAstra); 2 Baselines, the papers it's compared with (projectWorkspaces/{pid}/baselines); 3 Benchmarks, one a verifier
// of its problem, each its results, a row a baseline, and AutoBaselines to run them all on it; 4 Diagnostic experiments,
// bespoke to the method (scaling laws, ablations, analyses: projectWorkspaces/{pid}/experiments). Its people, PIs and
// admins add baselines and experiments; whoever added one, its people, PIs and admins remove it (firestore.rules). The
// tools are placeholders, greyed out, until they're built.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var STAGES = { open: 'Open', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };
  var SOON = ' disabled title="Not built yet"';
  // Each part's tools (placeholders until built): what each does, in a line.
  var TOOLS = {
    problem: [{ key: 'autoastra', name: 'AutoAstra', what: 'An AutoResearch baseline, from the AutoAstra project: it attempts the problem against its verifier.' }],
    paper: [
      { key: 'logbook', name: 'Logbook', what: 'Keeps every run: what ran, with which settings, and its score.' },
      { key: 'autoprovenance', name: 'AutoProvenance', what: 'Traces each result to the code, data and verifier version that made it, so anyone can rerun it.' }
    ],
    baselines: [], benchmarks: [], diagnostics: []
  };
  var AUTOBASELINES = 'Runs every baseline on a benchmark, scored by its verifier: those above and the ones AutoKaggle identified.';
  var KINDS = [['scaling', 'Scaling law'], ['ablation', 'Ablation'], ['analysis', 'Analysis'], ['other', 'Other']];
  // What a baseline and an experiment have (firestore.rules validBaseline, validExperiment): key, label, max length, kind.
  var FIELDS = {
    baselines: [['title', 'Title', 300, 'text', true], ['url', 'Link (arXiv, DOI or the paper)', 2000, 'url'], ['authors', 'Authors', 300, 'text'], ['year', 'Year', 4, 'text'],
      ['note', 'Why it\u2019s a baseline', 2000, 'area']],
    experiments: [['title', 'Name', 200, 'text', true], ['kind', 'Kind', 20, 'kind'], ['question', 'The question it answers', 2000, 'area'], ['setup', 'Setup: data, model, budget, what varies', 4000, 'area']]
  };

  // Its baselines and experiments, followed while the tab is open (one project at a time).
  var lists = { baselines: null, experiments: null }, followed = '', unsubs = [], adding = '', draft = {}, saving = false, formError = '';
  function follow(db, pid, redraw){
    if (!db || !pid || followed === pid) return;
    stop(); followed = pid;
    ['baselines', 'experiments'].forEach(function(k){
      unsubs.push(db.collection('projectWorkspaces').doc(pid).collection(k).orderBy('at').onSnapshot(function(snap){
        lists[k] = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }); redraw();
      }, function(err){ console.error('[BOLD Lab] loading the ' + k + ' failed', err); lists[k] = []; redraw(); }));
    });
  }
  function stop(){ unsubs.splice(0).forEach(function(u){ u(); }); followed = ''; lists = { baselines: null, experiments: null }; adding = ''; draft = {}; formError = ''; }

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
        '<span class="lp-mast-tools">' + TOOLS.paper.map(function(t){ return '<button type="button" class="lp-tool" data-tool="' + t.key + '" title="' + esc(t.what) + ' (Not built yet)" disabled><span class="lp-tool-run" aria-hidden="true">\u25B6</span>' + esc(t.name) + '</button>'; }).join('') +
        '<button type="button" class="btn-box lp-repro"' + SOON + '>Reproduce all</button></span></div>' +
      (authors.length ? '<p class="lp-authors">' + authors.map(esc).join(', ') + '</p>' : '') +
      (card.oneLiner ? '<p class="lp-abstract">' + esc(card.oneLiner) + '</p>' : '') +
      '<div class="lp-strip" role="list">' +
        cell('Problem', ids.length ? (ids.length === 1 ? 'Linked' : ids.length + ' linked') : 'None yet', '', ids.length ? 'ok' : 'none') +
        cell('Verifier', v ? 'Version ' + esc(String((v.evaluator || {}).version || '?')) : loading && ids.length ? '…' : 'None yet', v ? esc(STAGES[v.stage] || v.stage || '') + (v.approval ? ', approved' : '') : '', v ? (v.approval ? 'ok' : 'part') : 'none') +
        cell('Runs', '0', 'none logged yet', 'none') +
        cell('Reproduced', '—', 'nothing to rerun yet', 'none') +
      '</div>' + toolNotes('paper') + '</header>';
  }

  // ---------- the parts ----------
  function toolsHtml(key, extra){
    return '<div class="lp-tools">' + TOOLS[key].map(function(t){
      return '<button type="button" class="lp-tool" data-tool="' + t.key + '"' + SOON + '><span class="lp-tool-run" aria-hidden="true">\u25B6</span>' + esc(t.name) + '</button>';
    }).join('') + (extra || '') + '</div>';
  }
  function toolNotes(key){
    return TOOLS[key].length ? '<ul class="lp-notes">' + TOOLS[key].map(function(t){ return '<li><b>' + esc(t.name) + '</b> ' + esc(t.what) + '</li>'; }).join('') + '</ul>' : '';
  }
  function part(n, key, title, body, extra){
    return '<section class="lp-part" aria-labelledby="lp-' + key + '"><div class="lp-head"><span class="lp-n" aria-hidden="true">' + n + '</span>' +
      '<h3 class="lp-h" id="lp-' + key + '">' + esc(title) + '</h3>' + toolsHtml(key, extra) + '</div>' + toolNotes(key) + body + '</section>';
  }
  // + Add baseline, + Add experiment: for its people, PIs and admins (o.canAdd), greyed out with why for anyone else.
  function addButton(kind, label, o){
    return '<button type="button" class="lp-add" data-add="' + kind + '"' + (o.canAdd ? '' : ' disabled title="' + esc(o.whyNot || '') + '"') + '>+ ' + label + '</button>';
  }
  function formHtml(kind, label){
    if (adding !== kind) return '';
    return '<form class="event-form lp-form" data-form="' + kind + '" novalidate><p class="event-form-head">' + label + '</p>' + FIELDS[kind].map(function(f){
      var v = esc(draft[f[0]] || ''), attrs = ' name="' + f[0] + '" maxlength="' + f[2] + '"' + (f[4] ? ' required' : '');
      if (f[3] === 'kind') return '<label>' + esc(f[1]) + '<select name="kind" class="lp-select">' + KINDS.map(function(k){ return '<option value="' + k[0] + '"' + ((draft.kind || 'scaling') === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label>';
      return '<label>' + esc(f[1]) + (f[4] ? '' : ' <span class="lp-opt">(optional)</span>') + (f[3] === 'area' ? '<textarea' + attrs + ' rows="3">' + v + '</textarea>' : '<input type="' + (f[3] === 'url' ? 'url' : 'text') + '"' + attrs + ' value="' + v + '">') + '</label>';
    }).join('') + (formError ? '<p class="ev-error">' + esc(formError) + '</p>' : '') +
      '<div class="event-form-actions"><button type="submit" class="ev-save"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Saving\u2026' : 'Add') + '</button><button type="button" data-cancel>Cancel</button></div></form>';
  }
  function removeButton(kind, x, o){
    var may = o.canEdit || (x.by && x.by.email && String(x.by.email).toLowerCase() === String(o.me || '').toLowerCase());
    return '<button type="button" class="btn-text lp-remove" data-remove="' + kind + ':' + esc(x.id) + '"' + (may ? '' : ' disabled title="Only whoever added it, its people, PIs and admins remove it"') + '>Remove</button>';
  }
  function cite(b){ return [b.authors, b.year].filter(Boolean).map(esc).join(', '); }

  // 2 Baselines: the papers it's compared with.
  function baselinesHtml(o){
    var list = lists.baselines;
    var body = list === null ? '<p class="lp-note">Loading\u2026</p>' : !list.length ? '<p class="lp-empty">No baselines yet: add the papers this work is compared with. Each becomes a row in every benchmark\u2019s results.</p>' :
      '<ol class="lp-refs">' + list.map(function(b, i){
        var t = b.url ? '<a href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(b.title) + '</a>' : esc(b.title);
        return '<li><span class="lp-ref-n">[' + (i + 1) + ']</span><div class="lp-ref"><span class="lp-ref-title">' + t + '</span>' + (cite(b) ? '<span class="lp-ref-cite">' + cite(b) + '</span>' : '') +
          (b.note ? '<p class="lp-ref-note">' + esc(b.note) + '</p>' : '') + '</div>' + removeButton('baselines', b, o) + '</li>';
      }).join('') + '</ol>';
    return body + formHtml('baselines', 'Add a baseline');
  }

  // A results table: a row a baseline, each its score, the verifier version, when, what made it, and Reproduce.
  function resultsHtml(){
    var rows = (lists.baselines || []).map(function(b, i){
      return '<tr><td><span class="lp-ref-n">[' + (i + 1) + ']</span> ' + esc(b.title) + '</td><td class="is-num">\u2014</td><td></td><td></td>' +
        '<td><button type="button" class="btn-text"' + SOON + '>Reproduce</button></td></tr>';
    }).join('');
    return '<div class="lp-table-wrap"><table class="lp-table"><thead><tr><th scope="col">Baseline</th><th scope="col" class="is-num">Score</th>' +
      '<th scope="col">When</th><th scope="col">Provenance</th><th scope="col"><span class="lp-sr">Rerun</span></th></tr></thead>' +
      '<tbody>' + (rows || '<tr class="is-empty"><td colspan="5">No baselines to run yet: add them in 2 Baselines.</td></tr>') + '</tbody></table></div>';
  }
  // 3 Benchmarks: one a verifier of its problems (the latest version of each), each its results and AutoBaselines.
  function benchmarksHtml(ids){
    var list = [], waiting = false;
    ids.forEach(function(id){
      var g = got[id];
      if (!g || g === 'loading') { waiting = true; return; }
      var d = g.data, v = d && (d.versions || [])[0];
      if (v) list.push({ id: id, problem: (d.problem || {}).title || '', v: v });
    });
    if (!list.length) return waiting ? '<p class="lp-note">Loading\u2026</p>' : '<p class="lp-empty">No benchmarks yet: each verifier of its problem is one. ' + (ids.length ? 'Its problem has none yet.' : 'Attach it to a problem first.') + '</p>';
    return list.map(function(b, i){
      var e = b.v.evaluator || {};
      return '<article class="lp-exp"><div class="lp-exp-head"><span class="lp-exp-n">3.' + (i + 1) + '</span><h4 class="lp-exp-title">' +
          '<a href="' + esc(problemUrl(b.id, 'releases') + '&release=' + encodeURIComponent(b.v.id)) + '">' + esc(b.v.title || 'Verifier') + '</a> <span class="lp-tag">v' + esc(String(e.version || '?')) + '</span></h4>' +
          '<button type="button" class="lp-tool" data-tool="autobaselines"' + SOON + '><span class="lp-tool-run" aria-hidden="true">\u25B6</span>AutoBaselines</button></div>' +
        (b.problem ? '<p class="lp-exp-q"><span class="lp-k">Verifies</span> ' + esc(b.problem) + '</p>' : '') + resultsHtml() + '</article>';
    }).join('') + '<p class="lp-notes"><b>AutoBaselines</b> ' + esc(AUTOBASELINES) + '</p>';
  }
  // 4 Diagnostic experiments: bespoke to the method, each its kind, question and setup.
  function kindName(k){ var x = KINDS.filter(function(y){ return y[0] === k; })[0]; return x ? x[1] : ''; }
  function diagnosticsHtml(o){
    var list = lists.experiments;
    var body = list === null ? '<p class="lp-note">Loading\u2026</p>' : !list.length ? '<p class="lp-empty">No diagnostic experiments yet: the ones bespoke to this method, to understand how it behaves (a scaling law, an ablation, an analysis).</p>' :
      list.map(function(x, i){
        return '<article class="lp-exp"><div class="lp-exp-head"><span class="lp-exp-n">4.' + (i + 1) + '</span><h4 class="lp-exp-title">' + esc(x.title) +
            (kindName(x.kind) ? ' <span class="lp-tag">' + esc(kindName(x.kind)) + '</span>' : '') + '</h4>' + removeButton('experiments', x, o) + '</div>' +
          (x.question ? '<p class="lp-exp-q"><span class="lp-k">Question</span> ' + esc(x.question) + '</p>' : '') +
          (x.setup ? '<p class="lp-exp-setup"><span class="lp-k">Setup</span> ' + esc(x.setup) + '</p>' : '') +
          '<p class="lp-exp-runs">No runs yet.</p></article>';
      }).join('');
    return body + formHtml('experiments', 'Add a diagnostic experiment');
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

  // The tab: `card` the project's card; `rmap` the research map (the Problem Bank's titles), or null; `o` { db, pid, me,
  // authors, canAdd (its people, PIs and admins), whyNot, canEdit (PIs and admins, and its people: they remove any) }.
  function html(card, rmap, redraw, o){
    o = o || {};
    var ids = problemIds(card), titles = {};
    ((rmap && rmap.problems) || []).forEach(function(p){ titles[p.id] = p.title; });
    load(ids, redraw);
    follow(o.db, o.pid, redraw);
    return '<article class="lp">' + mastHtml(card, o, ids) +
      part(1, 'problem', 'Problem', ids.length ? ids.map(function(id){ return problemHtml(id, titles); }).join('')
        : '<p class="lp-empty">Not attached to a problem yet: choose one in Overview \u203a Details \u203a Part of, or <a href="problems.html">find one in the Problem Bank</a>.</p>') +
      part(2, 'baselines', 'Baselines', baselinesHtml(o), addButton('baselines', 'Add baseline', o)) +
      part(3, 'benchmarks', 'Benchmarks', benchmarksHtml(ids)) +
      part(4, 'diagnostics', 'Diagnostic experiments', diagnosticsHtml(o), addButton('experiments', 'Add experiment', o)) +
      '</article>';
  }

  // Its buttons and forms, on the panel it's drawn in (after each draw): `o` as html's, `redraw`.
  function wire(panel, o, redraw){
    panel.querySelectorAll('[data-add]').forEach(function(b){ b.addEventListener('click', function(){
      adding = b.getAttribute('data-add'); draft = {}; formError = ''; redraw();
      var f = panel.querySelector('.lp-form input, .lp-form textarea'); if (f) f.focus();
    }); });
    var form = panel.querySelector('.lp-form');
    if (form) {
      form.addEventListener('input', function(e){ if (e.target.name) draft[e.target.name] = e.target.value; });
      form.addEventListener('change', function(e){ if (e.target.name) draft[e.target.name] = e.target.value; });
      form.querySelector('[data-cancel]').addEventListener('click', function(){ adding = ''; draft = {}; formError = ''; redraw(); });
      form.addEventListener('submit', function(e){
        e.preventDefault();
        var kind = form.getAttribute('data-form'), rec = { by: { email: String(o.me || '').toLowerCase(), name: o.myName || '' }, at: Date.now() };
        FIELDS[kind].forEach(function(f){ rec[f[0]] = String(draft[f[0]] || (f[3] === 'kind' ? 'scaling' : '')).trim().slice(0, f[2]); });
        if (!rec.title) { formError = 'Give it a ' + (kind === 'experiments' ? 'name' : 'title') + '.'; redraw(); return; }
        if (rec.url && !/^https:\/\/\S+$/.test(rec.url)) { formError = 'The link must start with https://'; redraw(); return; }
        if (rec.year && !/^\d{4}$/.test(rec.year)) { formError = 'The year is four digits.'; redraw(); return; }
        saving = true; formError = ''; redraw();
        o.db.collection('projectWorkspaces').doc(o.pid).collection(kind).add(rec).then(function(){ adding = ''; draft = {}; }, function(err){
          console.error('[BOLD Lab] adding to ' + kind + ' failed', err); formError = 'It wasn\u2019t saved: ' + ((err && err.message) || 'try again') + '.';
        }).then(function(){ saving = false; redraw(); });
      });
    }
    panel.querySelectorAll('[data-remove]').forEach(function(b){ b.addEventListener('click', function(){
      var kv = b.getAttribute('data-remove').split(':'), x = (lists[kv[0]] || []).filter(function(y){ return y.id === kv[1]; })[0];
      if (!x) return;
      BOLD.confirmAction({ title: 'Remove \u201c' + x.title + '\u201d?', go: 'Remove', effects: [] }).then(function(ok){
        if (!ok) return;
        o.db.collection('projectWorkspaces').doc(o.pid).collection(kv[0]).doc(kv[1]).delete().catch(function(err){ console.error('[BOLD Lab] removing failed', err); });
      });
    }); });
  }

  window.ProjectResearch = { html: html, wire: wire, stop: stop };
})();
