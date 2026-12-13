// The Problem Bank's own (functions/collections.js): its problems, through benchmarkRegistry (functions/benchmark-registry.js), by
// the stage of their latest verifier; what a row says; and its two other views, By objective (problem-tree.js) and Graph
// (research-graph.js), at ?objective=<id> and ?view=graph&focus=<id>.
(function(){
  var esc = BOLD.escapeHtml, params = new URLSearchParams(location.search);
  var STAGES = { open: 'Open problem', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };   // an open problem has no evaluator yet
  function call(data){ return firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry')(data).then(function(r){ return r.data; }); }
  function papers(p){ return BoldProblemPapers.unavailableReason(p.papers) ? [] : p.papers; }

  // ---------- by objective, and the graph ----------
  var objective = params.get('objective'), focusId = params.get('focus') || objective, revealArchive = !!focusId;
  var box = null, tree = null, diagram = null, family = null, drawn = null, archived = false, shown = '', q = '';
  function $(id){ return document.getElementById(id); }
  function graphAddress(url){
    url.searchParams.set('view', 'graph'); url.searchParams.delete('objective');
    if (focusId) url.searchParams.set('focus', focusId); else url.searchParams.delete('focus');
    url.hash = '';
  }
  function address(change){ var url = new URL(location.href); change(url); history.replaceState(null, '', url.href); }
  function mount(el){
    box = el;
    el.innerHTML = '<section id="pbTree" aria-label="Research family tree"><div class="pb-tree-tools"><h2>Research family tree</h2><label><input type="checkbox" id="pbIncludeArchived"> Include archived</label>' +
      '<a class="btn-text" href="projects-register.html#level=moonshot">+ Moonshot</a></div><p id="pbTreeStatus" class="proj-msg" role="status"></p><button type="button" id="pbTreeRetry" class="btn-text" hidden>Try again</button>' +
      '<div id="pbTreeBranches"></div><p id="pbGraphNotice" class="proj-msg" role="status" hidden></p><section id="pbGraph" aria-label="Research graph" hidden></section></section>';
    tree = BoldProblemTree.mount(call, objective, function(data, withArchived){
      family = data; archived = withArchived;
      if (!data) { drawn = null; if (diagram) diagram.reset(); }
      drawGraph();
    });
  }
  function pick(id){
    focusId = id; revealArchive = false; $('pbGraphNotice').hidden = true;
    address(graphAddress);
    $('listSearch').value = ''; q = ''; diagram.search(''); diagram.setFocus(id);
  }
  function drawGraph(){
    var host = $('pbGraph'), notice = $('pbGraphNotice');
    host.hidden = shown !== 'graph' || !family;
    if (host.hidden) { notice.hidden = true; return; }
    if (!diagram) diagram = BoldResearchGraph.mount(host, { onFocus: pick });
    if (focusId) {
      var target = family.problems.concat(family.objectives).filter(function(n){ return n.id === focusId; })[0];
      if (target && target.archived && !archived && revealArchive) { revealArchive = false; tree.includeArchived(); return; }
      revealArchive = false;
      if (!target || (target.archived && !archived)) {
        focusId = null; address(graphAddress);
        notice.textContent = target ? 'The selected item is archived. Showing active connections.' : 'This item could not be found. Showing the graph overview.'; notice.hidden = false;
      }
    }
    if (drawn !== family) { diagram.setData(family); drawn = family; }
    diagram.setArchived(archived); diagram.setFocus(focusId); diagram.search(q);
    if (diagram.resize) diagram.resize();
  }

  BoldLists.extend('problems', {
    // Every page of them, shown as each arrives.
    watch: function(db, cb, fail){
      var on = true, all = [];
      (function more(cursor){
        call({ action: 'list', cursor: cursor }).then(function(r){
          if (!on) return;
          all = all.concat(r.items); cb(all);
          if (r.cursor) more(r.cursor);
        }, function(err){ if (on) fail(err); });
      })(null);
      return function(){ on = false; };
    },
    inTab: function(row, t){ var p = row.data; return t === (p.archived ? 'archived' : STAGES[p.stage] ? p.stage : 'open'); },
    words: function(row){
      var p = row.data, d = p.details || {};
      return [p.significance, p.difficulties, p.existing_solutions, d.collaborators, d.owner, p.task_kind, p.project_title, (p.evaluator || {}).commit, p.inspiration, BoldProblemCategory.of(p)]
        .concat((p.projects || []).map(function(x){ return x.title; }), papers(p).map(function(x){ return x.title + ' ' + x.venue; }));
    },
    badges: function(row){
      var p = row.data, needs = BoldProblemCategory.needsVerifier(p);
      return [!needs ? BoldProblemCategory.label(p) : !p.evaluator ? ['No verifier', 'pb-missing'] : '', p.stage && p.stage !== 'open' ? [STAGES[p.stage] || p.stage, 'badge-stage'] : '',
        p.approval ? ['Approved', 'badge-approved'] : '', p.archived ? 'Archived' : ''].filter(Boolean);
    },
    metaHtml: function(row){
      var p = row.data;
      return [BoldProblemProjects.links(p.projects || []), esc((p.details || {}).owner || ''), esc(p.task_kind || ''), p.evaluator ? 'Latest verifier v' + esc(String(p.evaluator.version)) : ''].filter(Boolean).join(' · ');
    },
    line: function(row){
      var p = row.data, list = papers(p), was = document.querySelector('.pb-papers[data-problem="' + CSS.escape(p.id) + '"]');
      return (list.length ? '<details class="pb-papers" data-problem="' + esc(p.id) + '"' + (was && was.open ? ' open' : '') + '><summary>Papers (' + list.length + ')</summary>' + BoldProblemPapers.list(p.papers) + '</details>' : '') +
        (!p.evaluator && !p.archived && BoldProblemCategory.needsVerifier(p) ? '<a class="pb-add-verifier" href="' + esc(row.page) + '#tab=releases">Add verifier →</a>' : '');
    },
    below: function(el){
      el.innerHTML = '<details class="pb-note"><summary>What the stages mean</summary><p>The tabs show the latest registered verifier’s stage. Open a problem to see the checks and approval for each verifier.</p><ul>' +
        '<li><strong>Implemented:</strong> the build and full contract coverage pass.</li><li><strong>Checked:</strong> code review, synthetic, known-score and invalid-submission tests and a clean-clone run pass too.</li>' +
        '<li><strong>Validated:</strong> a controlled run on the declared research assets gives the expected score.</li></ul></details>';
    },
    startView: function(){ return params.get('view') === 'graph' ? 'graph' : objective ? 'tree' : /^#(implemented|checked|validated|archived)/.test(location.hash) ? 'list' : ''; },
    viewed: function(v){
      address(function(url){
        if (v === 'graph') { graphAddress(url); return; }
        url.searchParams.delete('view'); url.searchParams.delete('focus');
        if (v !== 'tree') url.searchParams.delete('objective'); else url.hash = '';
      });
    },
    view: function(el, v, text){
      shown = v; q = text;
      if (!v && !box) return;
      if (!box) mount(el);
      $('pbTreeBranches').hidden = v !== 'tree';
      if (v === 'tree') tree.search(text);
      if (v && BOLD.can('problem-bank', 'view')) tree.load();
      drawGraph();
    },
    reset: function(){ revealArchive = !!focusId; if (tree) tree.reset(); },
  });
})();
