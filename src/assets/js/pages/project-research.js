// A project's Research tab (2026-12-18): the project as a living paper, the AI paper of 2027: written as a paper, run as a
// lab notebook, set as a Distill article. Its masthead (headline, a byline: format, when it last changed, Reproduce all;
// its title is the page's own, above); then numbered parts: 1 Problem (AutoAstra); 2 Baselines, the papers it's compared
// with (projectWorkspaces/{pid}/baselines; AutoBaselines); 3 Benchmarks, one a verifier of its problem, each its results,
// a row a baseline, and AutoBaselines to run them all on it (and those picked for it: projectWorkspaces/{pid}/benchmarks); 4 Diagnostic experiments, bespoke to the method
// (projectWorkspaces/{pid}/experiments); 5 References, any other paper it cites (projectWorkspaces/{pid}/related), one
// numbering with the baselines; 6 Acknowledgments, the text of what paid for it (the page's own: o.acks; what's ticked is in its right bar). Its people, PIs and admins
// add baselines, references and experiments; whoever added one, its people, PIs and admins remove it (firestore.rules).
// The tools are placeholders, greyed out, until they're built.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var STAGES = { open: 'Open', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };
  var SOON = ' disabled title="Not built yet"';
  // Each part's tools (placeholders until built): what each does, in a line.
  var TOOLS = {
    problem: [{ key: 'autoastra', name: 'AutoAstra', what: 'An AutoResearch baseline, from the AutoAstra project: it attempts the problem against its verifier.' }],
    related: [],
    baselines: [{ key: 'autobaselines', name: 'AutoBaselines', what: 'Runs every baseline on every benchmark, scored by its verifier: those below and the ones AutoKaggle identified.' }],
    benchmarks: [], diagnostics: [], acknowledgments: []
  };
  var AUTOBASELINES = 'Runs every baseline on a benchmark, scored by its verifier: those above and the ones AutoKaggle identified.';
  var KINDS = [['scaling', 'Scaling law'], ['ablation', 'Ablation'], ['analysis', 'Analysis'], ['other', 'Other']];
  // What a baseline and an experiment have (firestore.rules validBaseline, validExperiment): key, label, max length, kind.
  var FIELDS = {
    related: [['url', 'Link to the paper', 2000, 'url', true]],
    baselines: [['url', 'Link to the paper', 2000, 'url', true]],
    experiments: [['title', 'Name', 200, 'text', true], ['kind', 'Kind', 20, 'kind'], ['question', 'The question it answers', 2000, 'area'], ['setup', 'Setup: data, model, budget, what varies', 4000, 'area']]
  };

  // Its baselines and experiments, followed while the tab is open (one project at a time).
  var lists = { related: null, baselines: null, experiments: null, benchmarks: null }, followed = '', unsubs = [], adding = '', draft = {}, saving = false, formError = '';
  function follow(db, pid, redraw){
    if (!db || !pid || followed === pid) return;
    stop(); followed = pid;
    ['related', 'baselines', 'experiments', 'benchmarks'].forEach(function(k){
      unsubs.push(db.collection('projectWorkspaces').doc(pid).collection(k).orderBy('at').onSnapshot(function(snap){
        lists[k] = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }); redraw();
      }, function(err){ console.error('[BOLD Lab] loading the ' + k + ' failed', err); lists[k] = []; redraw(); }));
    });
  }
  function stop(){ unsubs.splice(0).forEach(function(u){ u(); }); followed = ''; lists = { related: null, baselines: null, experiments: null, benchmarks: null }; adding = ''; draft = {}; formError = ''; }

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
  function day(t){ return t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }

  // ---------- the masthead and where it stands ----------
  // As a Distill article's: its headline as the subtitle, then a byline band (what it is, when it last changed).
  function mastHtml(card){
    return '<header class="lp-mast">' + (card.oneLiner ? '<p class="lp-abstract">' + esc(card.oneLiner) + '</p>' : '') +
      '<div class="lp-byline"><div><span class="lp-k">Format</span><span class="lp-byline-v">Living paper</span></div>' +
        (card.updatedAt ? '<div><span class="lp-k">Updated</span><span class="lp-byline-v">' + esc(day(card.updatedAt)) + '</span></div>' : '') +
        '<button type="button" class="btn lp-tool lp-repro"' + SOON + '>Reproduce all</button></div>' +
      '</header>';
  }

  // ---------- the parts ----------
  function toolsHtml(key, extra){
    return '<div class="lp-tools">' + TOOLS[key].map(function(t){
      return '<button type="button" class="btn lp-tool" data-tool="' + t.key + '" disabled title="' + esc(t.what) + ' Not built yet.">' + esc(t.name) + '</button>';
    }).join('') + (extra || '') + '</div>';
  }
  function part(n, key, title, body, extra){
    return '<section class="lp-part" aria-labelledby="lp-' + key + '"><div class="lp-head"><span class="lp-n" aria-hidden="true">' + n + '</span>' +
      '<h3 class="lp-h" id="lp-' + key + '">' + esc(title) + '</h3>' + toolsHtml(key, extra) + '</div>' + body + '</section>';
  }
  // A list's last line, as Invite someone (project-invite.js): "+ New …", opening its form in its place; greyed out, with
  // why, for whoever can't add.
  function newButton(kind, label, o){
    return '<button type="button" class="btn-text lp-new" data-add="' + kind + '"' + (o.canAdd ? '' : ' disabled title="' + esc(o.whyNot || '') + '"') + '>+ ' + label + '</button>';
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
  
  // 2 Baselines: the papers it's compared with, each only its link, shown as a reference ([1] arXiv:1806.07857), and a
  // box at the list's end to add one by pasting its link.
  function refLabel(b){
    if (b.title) return b.title;   // one from before, with its title
    var u = String(b.url || ''), m;
    if ((m = /arxiv\.org\/(?:abs|pdf|html)\/([^?#\s]+?)(?:\.pdf|v\d+)?(?:[?#].*)?$/i.exec(u))) return 'arXiv:' + m[1];
    if ((m = /doi\.org\/(10\.[^?#\s]+)/i.exec(u))) return 'doi:' + decodeURIComponent(m[1]);
    if ((m = /openreview\.net\/(?:forum|pdf)\?id=([^&#\s]+)/i.exec(u))) return 'OpenReview ' + m[1];
    try { var x = new URL(u); return x.hostname.replace(/^www\./, '') + (x.pathname !== '/' ? x.pathname.replace(/\/$/, '') : ''); } catch (e){ return u; }
  }
  function refAt(b){ try { return new URL(b.url).hostname.replace(/^www\./, ''); } catch (e){ return ''; } }
  // Baselines' and References' lists: one numbering, as a paper's (baselines first, the rest of its references after).
  function offset(kind){ return kind === 'related' ? (lists.baselines || []).length : 0; }
  function addRefHtml(kind, o){
    if (adding !== kind || !o.canAdd) return '<li class="lp-ref-add"><span class="lp-ref-n"></span>' + newButton(kind, kind === 'baselines' ? 'New baseline' : 'New reference', o) + '</li>';
    return '<li class="lp-ref-add"><span class="lp-ref-n"></span><form class="lp-form lp-add-form" data-form="' + kind + '" novalidate>' +
      '<input type="url" name="url" maxlength="2000" required placeholder="Paste a paper\u2019s link: arXiv, DOI, OpenReview\u2026" aria-label="Link to the paper" value="' + esc(draft.url || '') + '">' +
      '<button type="submit" class="btn btn-primary"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Adding\u2026' : 'Add') + '</button><button type="button" class="btn" data-cancel>Cancel</button></form>' +
      (formError ? '<p class="ev-error">' + esc(formError) + '</p>' : '') + '</li>';
  }
  function refsHtml(kind, empty, o){
    var list = lists[kind], at0 = offset(kind);
    if (list === null) return '<p class="lp-note">Loading\u2026</p>';
    return (list.length ? '' : '<p class="lp-empty">' + empty + '</p>') +
      '<ol class="lp-refs">' + list.map(function(b, i){
        var at = refAt(b);
        return '<li><span class="lp-ref-n">[' + (at0 + i + 1) + ']</span><div class="lp-ref"><a class="lp-ref-title" href="' + esc(b.url || '#') + '" target="_blank" rel="noopener">' + esc(refLabel(b)) + '</a>' +
          (b.title && at ? '<span class="lp-ref-cite">' + esc(at) + '</span>' : '') + '</div>' + removeButton(kind, b, o) + '</li>';
      }).join('') + addRefHtml(kind, o) + '</ol>';
  }

  // A results table: a row a baseline, each its score, the verifier version, when, what made it, and Reproduce.
  function resultsHtml(){
    var rows = (lists.baselines || []).map(function(b, i){
      return '<tr><td><span class="lp-ref-n">[' + (offset('baselines') + i + 1) + ']</span> ' + esc(refLabel(b)) + '</td><td class="is-num">\u2014</td><td></td><td></td>' +
        '<td><button type="button" class="btn-text"' + SOON + '>Reproduce</button></td></tr>';
    }).join('');
    return '<div class="lp-table-wrap"><table class="lp-table"><thead><tr><th scope="col">Baseline</th><th scope="col" class="is-num">Score</th>' +
      '<th scope="col">When</th><th scope="col">Provenance</th><th scope="col"><span class="lp-sr">Rerun</span></th></tr></thead>' +
      '<tbody>' + (rows || '<tr class="is-empty"><td colspan="5">No baselines to run yet: add them in 2 Baselines.</td></tr>') + '</tbody></table></div>';
  }
  // 3 Benchmarks: a list of verifiers: its problems' (the latest version of each) and those picked for it
  // (projectWorkspaces/{pid}/benchmarks), each its results and AutoBaselines; at the list's end, pick another from those
  // registered (benchmarkRegistry benchmark_catalogue), or add a new one in the Problem Bank.
  var catalogue = null, catalogueLoading = false;
  function loadCatalogue(redraw){
    if (catalogue || catalogueLoading) return;
    catalogueLoading = true;
    var all = [], call = firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry');
    (function page(cursor, n){
      call({ action: 'benchmark_catalogue', cursor: cursor || null }).then(function(r){
        all = all.concat((r.data && r.data.items) || []);
        if (r.data && r.data.cursor && n < 8) return page(r.data.cursor, n + 1);
        catalogue = all; catalogueLoading = false; redraw();
      }, function(err){ console.error('[BOLD Lab] loading the verifiers failed', err); catalogue = []; catalogueLoading = false; redraw(); });
    })(null, 1);
  }
  function benchmarkList(ids){
    var list = [], seen = {}, waiting = false;
    ids.forEach(function(id){
      var g = got[id];
      if (!g || g === 'loading') { waiting = true; return; }
      var d = g.data, v = d && (d.versions || [])[0];
      if (v && !seen[v.id]) { seen[v.id] = 1; list.push({ rel: v.id, problemId: id, title: v.title, version: (v.evaluator || {}).version, problem: (d.problem || {}).title || '' }); }
    });
    (lists.benchmarks || []).forEach(function(x){
      if (seen[x.benchmark]) return;
      seen[x.benchmark] = 1; list.push({ rel: x.benchmark, problemId: x.problem, title: x.title, version: x.version, problem: x.problemTitle || '', picked: x });
    });
    return { list: list, waiting: waiting || lists.benchmarks === null, seen: seen };
  }
  function addBenchmarkHtml(o, seen){
    if (adding !== 'benchmarks' || !o.canAdd) return '<div class="lp-bench-add">' + newButton('benchmarks', 'New benchmark', o) + '</div>';
    var choices = (catalogue || []).filter(function(c){ return !seen[c.id]; });
    var pick = catalogue === null ? '<span class="lp-note-s">Loading the verifiers\u2026</span>'
      : !choices.length ? '<span class="lp-note-s">No other verifier registered yet.</span>'
      : '<select name="benchmark" class="lp-pick" aria-label="A verifier"><option value="">Pick a verifier\u2026</option>' + choices.map(function(c){
          return '<option value="' + esc(c.id) + '"' + (draft.benchmark === c.id ? ' selected' : '') + '>' + esc(c.title + ' v' + c.version + ' \u00b7 ' + (c.problem_title || '')) + '</option>';
        }).join('') + '</select><button type="submit" class="btn btn-primary"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Adding\u2026' : 'Add') + '</button>';
    return '<div class="lp-bench-add"><form class="lp-form lp-add-form" data-form="benchmarks" novalidate>' + pick +
      '<button type="button" class="btn" data-cancel>Cancel</button><a class="lp-new-verifier" href="problems.html">or add a new one in the Problem Bank</a></form>' +
      (formError ? '<p class="ev-error">' + esc(formError) + '</p>' : '') + '</div>';
  }
  function benchmarksHtml(ids, o, redraw){
    var b = benchmarkList(ids);
    if (o.canAdd && adding === 'benchmarks') loadCatalogue(redraw);
    var body = !b.list.length ? (b.waiting ? '<p class="lp-note">Loading\u2026</p>' : '<p class="lp-empty">No benchmarks yet: its problem\u2019s verifiers are listed here, and any you pick.</p>') :
      b.list.map(function(x, i){
        return '<article class="lp-exp"><div class="lp-exp-head"><span class="lp-exp-n">3.' + (i + 1) + '</span><h4 class="lp-exp-title">' +
            '<a href="' + esc(problemUrl(x.problemId, 'releases') + '&release=' + encodeURIComponent(x.rel)) + '">' + esc(x.title || 'Verifier') + '</a> <span class="lp-tag">v' + esc(String(x.version || '?')) + '</span></h4>' +
            '<button type="button" class="btn lp-tool" data-tool="autobaselines" disabled title="' + esc(AUTOBASELINES) + ' Not built yet.">AutoBaselines</button>' +
            (x.picked ? removeButton('benchmarks', x.picked, o) : '') + '</div>' +
          (x.problem ? '<p class="lp-exp-q"><span class="lp-k">Verifies</span> ' + esc(x.problem) + '</p>' : '') + resultsHtml() + '</article>';
      }).join('');
    return body + addBenchmarkHtml(o, b.seen);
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
    return body + (adding === 'experiments' && o.canAdd ? formHtml('experiments', 'New diagnostic experiment') : '<div class="lp-bench-add">' + newButton('experiments', 'New experiment', o) + '</div>');
  }

  // 1 Problem: each problem as a definition, and its verifier as a small card.
  function verifierCard(id, d){
    var p = d.problem || {}, versions = d.versions || [];
    if (!BoldProblemCategory.needsVerifier(p)) return '<p class="lp-note">' + (BoldProblemCategory.of(p) === 'benchmark' ? 'It builds a benchmark: no separate verifier.' : 'An open question: no verifier needed.') + '</p>';
    if (!versions.length) return '<div class="lp-verifier is-empty"><span class="lp-k">Verifier</span><span>None yet. <a href="' + esc(problemUrl(id)) + '">Add one on the problem</a>.</span></div>';
    var r = versions[0], e = r.evaluator || {};
    return '<div class="lp-verifier"><span class="lp-k">Verifier</span>' +
      '<a class="lp-verifier-name" href="' + esc(problemUrl(id, 'releases') + '&release=' + encodeURIComponent(r.id)) + '">' + esc(r.title || 'Verifier') + '</a>' +
      '<span>version ' + esc(String(e.version || '?')) + '</span><span>' + esc((STAGES[r.stage] || r.stage || '').toLowerCase()) + (r.approval ? ', approved' : '') + '</span>' +
      (e.repository ? '<a href="' + esc(e.repository) + '" target="_blank" rel="noopener">Repository</a>' : '') +
      (versions.length > 1 ? '<a href="' + esc(problemUrl(id, 'releases')) + '">' + (versions.length - 1) + (versions.length === 2 ? ' older version' : ' older versions') + '</a>' : '') + '</div>';
  }
  function problemHtml(id, titles){
    var g = got[id], d = g && g.data, p = (d && d.problem) || {};
    var out = '<div class="lp-def"><a class="lp-def-title" href="' + esc(problemUrl(id)) + '">' + esc(p.title || titles[id] || 'A problem in the Problem Bank') + '</a>';
    if (!g || g === 'loading') return out + '<p class="lp-note">Loading…</p></div>';
    if (g.error) return out + '<p class="lp-note">' + esc(g.error) + '</p></div>';
    return out + (p.objective && p.objective !== p.title ? '<p class="lp-def-text">' + esc(p.objective) + '</p>' : '') + verifierCard(id, d) + '</div>';
  }

  // The tab: `card` the project's card; `rmap` the research map (the Problem Bank's titles), or null; `o` { db, pid, me,
  // canAdd (its people, PIs and admins), whyNot, canEdit (PIs and admins, and its people: they remove any) }.
  function html(card, rmap, redraw, o){
    o = o || {};
    var ids = problemIds(card), titles = {};
    ((rmap && rmap.problems) || []).forEach(function(p){ titles[p.id] = p.title; });
    load(ids, redraw);
    follow(o.db, o.pid, redraw);
    return '<article class="lp">' + mastHtml(card) +
      part(1, 'problem', 'Problem', ids.length ? ids.map(function(id){ return problemHtml(id, titles); }).join('')
        : '<p class="lp-empty">Not attached to a problem yet: choose one in Overview \u203a Details \u203a Part of, or <a href="problems.html">find one in the Problem Bank</a>.</p>') +
      part(2, 'baselines', 'Baselines', refsHtml('baselines', 'No baselines yet: the papers this work is compared with. Each becomes a row in every benchmark\u2019s results.', o)) +
      part(3, 'benchmarks', 'Benchmarks', benchmarksHtml(ids, o, redraw)) +
      part(4, 'diagnostics', 'Diagnostic experiments', diagnosticsHtml(o)) +
      part(5, 'related', 'References', refsHtml('related', 'No other references yet: any paper this work builds on or answers that isn\u2019t a baseline.', o)) +
      (o.acks ? part(6, 'acknowledgments', 'Acknowledgments', '<div class="lp-acks">' + o.acks() + '</div>') : '') +
      '</article>';
  }

  // Its buttons and forms, on the panel it's drawn in (after each draw): `o` as html's, `redraw`.
  function wire(panel, o, redraw){
    panel.querySelectorAll('[data-add]').forEach(function(b){ b.addEventListener('click', function(){
      adding = b.getAttribute('data-add'); draft = {}; formError = ''; redraw();
      var f = panel.querySelector('.lp-form input, .lp-form select, .lp-form textarea'); if (f) f.focus();
    }); });
    panel.querySelectorAll('.lp-form').forEach(function(form){
      form.addEventListener('input', function(e){ if (e.target.name) { if (adding !== form.getAttribute('data-form')) { adding = form.getAttribute('data-form'); } draft[e.target.name] = e.target.value; } });
      form.addEventListener('change', function(e){ if (e.target.name) draft[e.target.name] = e.target.value; });
      var cancel = form.querySelector('[data-cancel]');
      if (cancel) cancel.addEventListener('click', function(){ adding = ''; draft = {}; formError = ''; redraw(); });
      form.addEventListener('submit', function(e){
        e.preventDefault();
        var kind = form.getAttribute('data-form'); adding = kind;
        if (kind === 'benchmarks') {
          var id = form.querySelector('select[name=benchmark]') && form.querySelector('select[name=benchmark]').value, c = (catalogue || []).filter(function(x){ return x.id === id; })[0];
          if (!c) { formError = 'Pick a verifier.'; redraw(); return; }
          saving = true; formError = ''; redraw();
          o.db.collection('projectWorkspaces').doc(o.pid).collection('benchmarks').add({ benchmark: c.id, problem: c.problem_id, title: String(c.title || '').slice(0, 300),
            version: Number(c.version) || 0, problemTitle: String(c.problem_title || '').slice(0, 300), by: { email: String(o.me || '').toLowerCase(), name: o.myName || '' }, at: Date.now() })
            .then(function(){ adding = ''; draft = {}; }, function(err){ console.error('[BOLD Lab] adding a benchmark failed', err); formError = 'It wasn\u2019t saved: ' + ((err && err.message) || 'try again') + '.'; })
            .then(function(){ saving = false; redraw(); });
          return;
        }
        draft.url = kind !== 'experiments' ? form.querySelector('input[name=url]').value : draft.url;
        var rec = { by: { email: String(o.me || '').toLowerCase(), name: o.myName || '' }, at: Date.now() };
        FIELDS[kind].forEach(function(f){ rec[f[0]] = String(draft[f[0]] || (f[3] === 'kind' ? 'scaling' : '')).trim().slice(0, f[2]); });
        if (kind === 'experiments' && !rec.title) { formError = 'Give it a name.'; redraw(); return; }
        if (kind !== 'experiments' && !/^https:\/\/\S+$/.test(rec.url)) { formError = rec.url ? 'The link must start with https://' : 'Paste the paper\u2019s link.'; redraw(); return; }
        var dup = (lists.related || []).concat(lists.baselines || []).filter(function(b){ return b.url === rec.url; })[0];
        if (kind !== 'experiments' && dup) { formError = 'It\u2019s already in ' + ((lists.baselines || []).indexOf(dup) >= 0 ? 'Baselines' : 'References') + '.'; redraw(); return; }
        saving = true; formError = ''; redraw();
        o.db.collection('projectWorkspaces').doc(o.pid).collection(kind).add(rec).then(function(){ adding = ''; draft = {}; }, function(err){
          console.error('[BOLD Lab] adding to ' + kind + ' failed', err); formError = 'It wasn\u2019t saved: ' + ((err && err.message) || 'try again') + '.';
        }).then(function(){ saving = false; redraw(); });
      });
    });
    panel.querySelectorAll('[data-remove]').forEach(function(b){ b.addEventListener('click', function(){
      var kv = b.getAttribute('data-remove').split(':'), x = (lists[kv[0]] || []).filter(function(y){ return y.id === kv[1]; })[0];
      if (!x) return;
      BOLD.confirmAction({ title: 'Remove \u201c' + (kv[0] === 'experiments' || kv[0] === 'benchmarks' ? x.title : refLabel(x)) + '\u201d?', go: 'Remove', effects: [] }).then(function(ok){
        if (!ok) return;
        o.db.collection('projectWorkspaces').doc(o.pid).collection(kv[0]).doc(kv[1]).delete().catch(function(err){ console.error('[BOLD Lab] removing failed', err); });
      });
    }); });
  }

  window.ProjectResearch = { html: html, wire: wire, stop: stop };
})();
