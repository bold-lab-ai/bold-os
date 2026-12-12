// One problem in the Problem Bank (problem.html?problem=<id>), laid out and edited as a
// project's page (pages/project.js, project.css): the title and its badges, then tabs.
// Overview is a grid of fields, each edited in place (Edit, then Save or Cancel), with the
// research question below it as a project's abstract. Read and saved through the
// benchmarkRegistry callable (functions/benchmark-registry.js).
(function(){
  'use strict';
  if (!document.getElementById('problemBody') || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml;
  var el = function(id){ return document.getElementById(id); };
  var call = function(data){ return firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry')(data).then(function(r){ return r.data; }); };
  var id = new URLSearchParams(location.search).get('problem') || '';

  var NOT_EDITOR = 'Only whoever added it, PIs and admins can do this';
  var CONTRACT = 'It’s the evaluator’s contract: change it in AutoKaggle and register a new version';
  var STAGES = { open: 'Open problem', implemented: 'Implemented', checked: 'Checked', validated: 'Validated' };
  var urls = BOLDRegistryLinks.defaults;
  // Its category (problem-category.js): only a method needs a verifier.
  var categories = BoldProblemCategory;

  var p = null, releases = [], history = [], canApprove = false, canRemind = false, projects = [], projectsLoaded = false, editing = false, busy = false;
  var handoffRequired = false, launching = false;
  var sampleBusy = false;
  var sampleLink = new URLSearchParams(location.hash.slice(1));
  var sampleRepo = sampleLink.get('existing_verifier') || '';
  var sampleRef = sampleLink.get('expected_ref') || '';
  var userEpoch = 0, familyGraph = null, familyError = '', familySaving = false, familyRead = 0;
  var tab = (location.hash.match(/[#&]tab=([^&]+)/) || [])[1];
  var initialRelease = tab === 'releases' ? new URLSearchParams(location.hash.slice(1)).get('release') : null;
  var TABS = [['overview', 'Overview'], ['papers', 'Papers'], ['releases', 'Verifiers'], ['history', 'History']];
  if (!TABS.some(function(t){ return t[0] === tab; })) tab = 'overview';

  /* ---------- the project page's pieces (pages/project.js) ---------- */
  function missing(){ return '<span class="detail-muted">Not set</span>'; }
  function act(html){ return '<span class="detail-act">' + html + '</span>'; }
  function row(label, valueHtml){
    var acts = [];
    var value = String(valueHtml).replace(/\s*<span class="detail-act">([\s\S]*?)<\/span>/g, function(m, inner){ acts.push(inner.trim()); return ''; });
    return '<dt>' + esc(label) + '</dt><dd>' + (acts.length ? '<div class="detail-val">' + value + '</div>' + act(acts.join('<span class="detail-or">or</span>')) : value) + '</dd>';
  }
  function when(ms){ return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function canEdit(){ return !!(p && p.can_edit); }
  function isOpen(){ return p && p.stage === 'open'; }
  function editableDefinition(){ return isOpen() || p.origin === 'problem_bank'; }
  function verifierLink(project){
    var base = BOLDRegistryLinks.serviceUrl(urls.autokaggleLiteUrl);
    if (!base) return '';
    var url = new URL(base);
    url.pathname = (url.pathname.replace(/\/$/, '') || '/lite') + '/from-problem';
    // Lite reads the category; one from before categories reads builds_benchmark.
    var fields = new URLSearchParams({ problem: p.id, category: 'method', builds_benchmark: '0',
      title: p.title, question: [p.objective || p.title, p.significance && 'Why it matters: ' + p.significance, p.difficulties && 'Difficulties: ' + p.difficulties, p.existing_solutions && 'Frontier: ' + p.existing_solutions].filter(Boolean).join('\n').slice(0,4000) });
    if (project) { fields.set('project', project.id); if (project.board) fields.set('board', project.board); }
    url.hash = fields.toString();
    return url.href;
  }
  function verifierUnavailable(){
    if (p.archived) return 'Restore this problem first.';
    if (handoffRequired && p.handoff_enabled !== true)
      return p.handoff_unavailable_reason || 'The verifier handoff is unavailable. Ask a BOLD OS administrator to check access and settings.';
    return BOLD.can('problem-bank','edit') ? '' : BOLD.cannotReason('problem-bank','edit');
  }
  async function openVerifier(){
    if (launching || !p || !categories.needsVerifier(p) || this.disabled || verifierUnavailable()) return;
    var picker = el('verifierProject');
    var project = picker && picker.value !== '' ? p.projects[Number(picker.value)] : null;
    var url = verifierLink(project);
    if (!url) return alertLine(new Error('Check the AutoKaggle Lite address in Settings.'));
    var epoch = userEpoch, scoped = handoffRequired;
    launching = true; this.disabled = true;
    try {
      var effects = ['Share the problem ID, title, and research question' + (project ? ', plus the selected project ID' : '') + ' with AutoKaggle Lite.'];
      if (scoped) effects.push('Sign in to Lite with your BOLD OS email so the session can return its verifier to this problem.',
        'BOLD OS sends you a Slack message when Lite links the session, so you can unlink one you didn\u2019t make.');
      var ok = await BOLD.confirmAction({ title: 'Open AutoKaggle Lite?', always: true, go: 'Open Lite', effects: effects });
      if (!ok || epoch !== userEpoch) return;
      if (scoped) {
        var request = {action:'issue_verifier_handoff', problem_id:id};
        if (project) {
          request.project_id = project.id;
          if (project.board) request.project_board = project.board;
        }
        var result = await call(request);
        if (epoch !== userEpoch) return;
        if (!result || !/^[a-f0-9]{64}$/.test(result.handoff || '')) throw new Error('Invalid verifier handoff');
        var target = new URL(url), fragment = new URLSearchParams(target.hash.slice(1));
        fragment.set('handoff', result.handoff);
        target.hash = fragment.toString(); url = target.href;
      }
      location.assign(url);
    } catch (e) {
      if (epoch === userEpoch) alertLine(new Error('Could not start this verifier. Refresh the problem and try again.'));
    } finally {
      if (epoch === userEpoch) { launching = false; this.disabled = false; }
    }
  }
  function samplePanel() {
    var copy = p.existing_copy;
    var item = p.existing_sample;
    var selected = sampleRepo || (copy && (copy.status === 'copied' ? 'https://github.com/bold-lab-ai/' + copy.repo : 'https://github.com/' + copy.source)) ||
      (item && 'https://github.com/bold-lab-ai/' + item.repo) || '';
    var retryRef = copy && copy.status !== 'copied' && selected.toLowerCase() === 'https://github.com/' + copy.source ? copy.commit : '';
    var live = item && ['starting', 'queued', 'running', 'unconfirmed'].includes(item.status);
    var names = {starting:'Starting', queued:'Queued', running:'Running', passed:'Passed', failed:'Failed', unconfirmed:'Run unconfirmed'};
    var h = '<details id="existingVerifierPanel"' + (item || copy || sampleRepo ? ' open' : '') + '><summary>Use an existing verifier</summary>';
    if (copy) {
      var statusText = {copying:'Copy in progress',failed:'Copy needs attention',copied:'Copied to BOLD'};
      h += '<p><strong>' + esc(statusText[copy.status] || 'Copy status unknown') + '</strong> · <a href="https://github.com/' +
        esc(copy.source) + '/commit/' + esc(copy.commit) + '">' + esc(copy.source) + ' at ' + esc(copy.commit.slice(0,12)) + '</a>. ' +
        esc(copy.detail || '') + '</p>';
      if (copy.status === 'copied') h += '<p><a target="_blank" rel="noopener" href="https://github.com/bold-lab-ai/' + encodeURIComponent(copy.repo) +
        '">Review the BOLD copy</a>. Check its workflows and enable Actions on GitHub before the first sample submission.</p>';
      if (copy.status === 'copying') h += '<button id="reloadCopy" class="btn-box" type="button">Refresh copy status</button>';
    }
    if (item) {
      h += '<p>Sample submission · <strong>' + esc(names[item.status] || 'Unknown') + '</strong> · ' +
        esc(item.repo) + ' at <code>' + esc(item.commit.slice(0, 12)) + '</code>. ' + esc(item.detail || '') + '</p>';
      if (item.run_id) h += '<p><a target="_blank" rel="noopener noreferrer" href="https://github.com/bold-lab-ai/' +
        encodeURIComponent(item.repo) + '/actions/runs/' + encodeURIComponent(item.run_id) + '">View submission run and receipt</a></p>';
      h += '<p>Red-team review · Awaiting protocol</p>';
    }
    if (canEdit() && !p.archived) {
      if (live) h += '<button type="button" id="refreshSample" class="btn-box">Check run status</button> ';
      if (!live || item.status === 'unconfirmed') {
        h += '<label for="sampleRepo">Verifier repository</label> <input required type="url" id="sampleRepo" placeholder="https://github.com/bold-lab-ai/…" value="' +
          esc(selected) + '"> ' +
          '<button type="button" id="testSample" class="btn-box">Test a submission</button>' +
          '<small>Enter a BOLD repository to test it, or an external GitHub URL to copy it into BOLD.</small>' +
          '<details id="externalOptions" hidden><summary>Source revision or private repository access</summary>' +
          '<label for="copyRef">Branch, tag or commit (optional)</label> <input id="copyRef" value="' + esc(retryRef || sampleRef) + '"> ' +
          '<label for="copyToken">Private source only: read-only GitHub token</label> <input id="copyToken" type="password" autocomplete="off"></details>';
        if (sampleRef) h += '<small>Requested revision: ' + esc(sampleRef) + '</small>';
      }
    }
    return h + '</details>';
  }
  function externalSource(value) {
    var match = /^https:\/\/github\.com\/([\w-]+)\/[^/?#]+\/?$/i.exec(value.trim());
    return !!match && match[1].toLowerCase() !== 'bold-lab-ai';
  }
  function updateSampleAction() {
    var external = externalSource(el('sampleRepo').value);
    el('testSample').textContent = external ? 'Copy to BOLD' : 'Test a submission';
    el('externalOptions').hidden = !external;
    if (!external) el('copyToken').value = '';
  }
  async function checkSample(action) {
    if (sampleBusy || !canEdit() || p.archived) return;
    var epoch = userEpoch, btn = el(action === 'start' ? 'testSample' : 'refreshSample');
    var data = {action:action, problem_id:id}, copying = false;
    sampleBusy = true;
    btn.disabled = true;
    try {
      if (action === 'start') {
        sampleRepo = el('sampleRepo').value.trim();
        if (!el('sampleRepo').reportValidity()) return;
        data.repository = sampleRepo;
        data.expected_ref = sampleRef;
        data.previous_id = p.existing_sample ? p.existing_sample.id : '';
        copying = externalSource(sampleRepo);
        if (copying) {
          data.expected_ref = el('copyRef').value.trim();
          data.source_token = el('copyToken').value;
        }
        var ok = copying ? await BOLD.confirmAction({always:true,title:'Copy this verifier to BOLD?',go:'Create private copy',
          effects:['Copy the selected revision and its Git history from ' + sampleRepo + ' into a new private lab repository.',
            'Give your linked GitHub account admin access to the copy. GitHub Actions will start disabled.']}) :
          await BOLD.confirmAction({always:true, title:'Test this verifier?', go:'Submit sample',
          effects:['Run the sample submission on the default branch of ' + sampleRepo + ' using GitHub Actions.',
            'Save the revision and run result on this problem. Red-team review stays pending.']});
        if (!ok || epoch !== userEpoch) return;
      }
      var api = firebase.app().functions('europe-west2');
      if (copying) {
        el('copyToken').value = '';
        btn.textContent = 'Copying…';
        var response = await api.httpsCallable('existingVerifierCopy',{timeout:540000})(data);
        if (epoch === userEpoch && response.data.status === 'copied') {
          sampleRepo = 'https://github.com/bold-lab-ai/' + response.data.repo;
          sampleRef = '';
        }
      } else await api.httpsCallable('existingVerifierSample')(data);
      if (epoch === userEpoch) await load();
    } catch (e) {
      if (copying && epoch === userEpoch) await load().catch(function(){});
      if (epoch === userEpoch) alertLine(e);
    }
    finally { if (epoch === userEpoch) { sampleBusy = false; btn.disabled = false; } }
  }
  // The roster (people) is People's or Projects' to read (firestore.rules), not the Problem Bank's.
  function rosterUnavailable(){
    return BOLD.can('people','view') || BOLD.can('projects','list') ? '' : 'Choosing another definer needs People or Projects access (BOLDiquette › Who can do what).';
  }
  function editButton(what, why, label){
    var off = !canEdit() ? NOT_EDITOR : (why || '');
    if (what === 'title') return ' ' + act(BOLD.titleEditButton(' data-edit="title"', off));
    return ' ' + act(BOLD.pencilButton(' data-edit="' + what + '"', off, 'the ' + String(label || what).replace(/<[^>]*>/g, '').toLowerCase()));
  }
  function saveCancelHtml(){
    return '<div class="field-error" id="detailEditError" hidden></div>' +
      '<div class="stage-fields-actions"><button class="btn" type="button" id="fieldSave">Save</button><button class="btn" type="button" id="editCancel">Cancel</button></div>';
  }
  // A row with an Edit button; while it's being edited, its editor (with Save and Cancel) replaces the value.
  function editableRow(key, label, valueHtml, editorHtml, why){
    return editing === key ? row(label, editorHtml + saveCancelHtml()) : row(label, valueHtml + editButton(key, why, label));
  }
  function text(v){ return v ? BOLDRegistryLinks.formatText(String(v)) : missing(); }
  function external(href, label){ return '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(label) + ' ↗</a>'; }

  function familySection(){
    var html = '<section class="pb-family-panel" aria-label="Research family tree"><h3>Research family tree</h3>' +
      '<a href="problems.html?view=graph&amp;focus=' + encodeURIComponent(id) + '">Explore this problem in the graph</a>';
    if (!familyGraph) return html + (familyError ? '<p role="status">Could not load family links. <button type="button" class="btn-text" id="retryFamily">Try again</button></p>' : '<p role="status">Loading family links…</p>') + '</section>';
    if (editing === 'family') return html + '<fieldset id="familyEditor" aria-label="Family links"></fieldset>' + saveCancelHtml() + '</section>';
    var links = BoldProblemFamily.connections(familyGraph, id), nodes = BoldProblemFamily.index(familyGraph);
    var groups = [['parents','Contributes to'],['children','Problems that contribute to this'],['related','Related problems']];
    var items = groups.map(function(group){
      var linked = links[group[0]].map(function(to){return nodes.get(to);}).filter(Boolean);
      linked.sort(function(a,b){return a.title.localeCompare(b.title);});
      return linked.length ? row(group[1],linked.map(BoldProblemFamily.link).join(' · ')) : '';
    }).join('');
    var why = !canEdit() ? NOT_EDITOR : p.archived ? 'Restore this problem to change its links.' : familySaving ? 'Saving family links…' : '';
    return html + (items ? '<dl class="detail-grid">'+items+'</dl>' : '<p class="detail-muted">No family links yet.</p>') +
      '<button class="btn-text" data-edit="family" type="button"' + (why ? ' disabled title="' + esc(why) + '"' : '') + '>Edit family links</button></section>';
  }

  function baselinePanel(release){
    var baseline = release.baseline || {}, status = baseline.status;
    if (status === 'completed') {
      var s = baseline.summary;
      return '<p><strong>AutoAstra baseline</strong> · ' + esc(s.metric) + ' (' + esc(s.direction) + ')' +
        ' · Development ' + esc(String(s.development_fitness)) + ' · Final ' + esc(String(s.final_fitness)) + '</p>' +
        '<details><summary>Baseline provenance</summary><dl class="detail-grid">' +
        row('Run ID',esc(s.run_id)) + row('Candidate SHA-256',esc(s.candidate_sha256)) + '</dl></details>';
    }
    // Stopping it (cancel_baseline): its submitter while it waits, a PI or admin until it's done.
    var stop = function(label){ return ' <button type="button" class="btn-text" data-cancel-baseline="' + esc(release.id) + '">' + label + '</button>'; };
    if (status === 'pending') return '<p role="status">AutoAstra baseline requested. Awaiting compute assignment.' +
      (p.can_edit || canApprove ? stop('Cancel request') : '') + '</p>';
    if (status === 'claimed') return '<p role="status">An AutoAstra worker has claimed the request. Results are pending.' +
      (canApprove ? stop('Stop this run') : '') + '</p>';
    var failed = status === 'failed' ? '<p role="status">The AutoAstra baseline run failed' + (baseline.reason ? ': ' + esc(baseline.reason) : '.') + '</p>' : '';
    var reason = p.archived ? 'Restore this problem first.' : release.stage !== 'validated' || !release.approval ?
      'Validate this release on the research task and approve it in BOLD.OS first.' : !p.can_edit ?
      'Only the problem submitter, a PI or an admin can request a baseline.' : '';
    return failed + '<button type="button" class="btn" data-request-baseline="' + esc(release.id) + '"' +
      (reason ? ' disabled title="' + esc(reason) + '"' : '') + '>' + (failed ? 'Request it again' : 'Request AutoAstra baseline') + '</button>';
  }

  /* ---------- the tabs ---------- */
  var PANELS = {
    overview: function(){
      var d = p.details || {};
      var html = '<dl class="detail-grid">';
      var category = categories.of(p);
      html += editableRow('category','Category',esc(categories.LABELS[category]) + ' <span class="detail-muted">' + esc(categories.HINTS[category]) + '</span>',
        '<select id="fieldInput" aria-label="Category">' + categories.LIST.map(function(c){
          return '<option value="' + c + '"' + (c === category ? ' selected' : '') + '>' + esc(categories.LABELS[c]) + '</option>';
        }).join('') + '</select>' +
        '<textarea id="fieldInspiration" aria-label="What inspired it" maxlength="4000" placeholder="What inspired it: an observation or a high-level idea"' + (category === 'open_question' ? '' : ' hidden') + '>' + esc(p.inspiration || '') + '</textarea>' +
        '<p class="detail-muted">Only a method needs a verifier. A benchmark or an open question skips the verifier step and its reminders.</p>',
        p.archived ? 'Restore this problem to change its category.' : '');
      // An open question is defined by what inspired it.
      if (category === 'open_question' || p.inspiration) html += editableRow('inspiration','What inspired it',text(p.inspiration),
        '<textarea id="fieldInput" aria-label="What inspired it" maxlength="4000">' + esc(p.inspiration || '') + '</textarea>');
      html += editableRow('owner','Problem definer', d.owner ? (p.owner_id ? '<a href="person.html?id=' + encodeURIComponent(p.owner_id) + '">' + esc(d.owner) + '</a>' : esc(d.owner)) : missing(),
        '<select id="fieldInput" aria-label="Problem definer"></select>', rosterUnavailable());
      if (p.byAgent) html += '<dt></dt><dd>' + BOLD.agents.markHtml(p) + '</dd>';
      [['significance','Why it matters'],['difficulties','What are the difficulties?'],['existing_solutions','Where is the frontier?']].forEach(function(f){
        html += editableRow(f[0],f[1],text(p[f[0]]),'<textarea id="fieldInput" aria-label="' + esc(f[1]) + '" maxlength="8000">' + esc(p[f[0]] || '') + '</textarea>');
      });
      html += editableRow('projects','Projects',(BoldProblemProjects.links(p.projects) || 'No linked projects') + ' · <a href="projects.html">All projects</a>',
        '<div id="fieldInput" class="pb-project-options" role="group" aria-label="Projects">' + BoldProblemProjects.fields(projects,p.selected_projects,p.id) + '</div>',projectsLoaded ? '' : 'Loading projects');
      html += editableRow('collaborators','Collaborators',text(d.collaborators),'<input id="fieldInput" aria-label="Collaborators" maxlength="8000" value="' + esc(d.collaborators || '') + '">');
      html += '</dl>';
      if (p.objective && p.objective !== p.title) html += '<p class="detail-abstract">' + text(p.objective) + '</p>';
      return html + familySection();
    },
    papers: function(){
      return p.papers.length ? BoldProblemPapers.list(p.papers) : '<p class="detail-muted">No papers registered for this problem.</p>';
    },
    releases: function(){
      if (!releases.length) return '<p class="detail-muted">' + (categories.of(p) === 'open_question' ? 'This problem is an open question. A verifier is not required.' : categories.of(p) === 'benchmark' ? 'This problem is building a benchmark. A separate verifier is not required.' : 'Registered verifiers and their checks will appear here.') + '</p>';
      return '<ul class="talk-list">' + releases.map(function(r){
        var e = r.evaluator, a = r.approval, ra = r.reported_approval, v = r.research;
        var details = r.details || (p.latest_benchmark === r.id && !p.has_linked_verifiers ? p.details : {}) || {};
        var contract = [['Data and assets',details.data_assets],['Verifier repository',external(e.repository,'GitHub repository')],
          ['Metrics and score format',[details.metrics,details.score_format].filter(Boolean).join(' · ')],['Submission format',details.submission_format],
          ['Constraints',[details.constraints || details.compute,details.seeds,details.limitations].filter(Boolean).join(' · ')]];
        var checks = Object.keys(r.validation || {}).map(function(k){ return [k.replace(/_/g, ' '), r.validation[k]]; });
        if (v) checks = checks.concat([['Measured fitness', v.observed_fitness], ['Expected fitness', v.expected_fitness], ['Tolerance', v.tolerance], ['Expected-score basis', v.expected_basis],
          ['Reference SHA-256', v.reference_sha256], ['Artifact SHA-256', v.artifact_sha256], ['Report SHA-256', v.report_sha256], ['Controlled run', v.checked_by]]);
        if (ra) checks = checks.concat([['AutoKaggle reports approval', ra.approved_at], ['Its approval note', ra.note]]);
        var approve = !a && r.stage === 'validated'
          ? '<button class="btn-text" type="button" data-approve="' + esc(r.id) + '"' + (canApprove ? '' : ' disabled title="Only a PI or admin approves a release"') + '>Approve</button>' : '';
        return '<li id="release-' + esc(r.id) + '" data-monitor="benchmark:' + esc(r.id) + '"><div class="talk-when">Registered ' + esc(when(r.createdAt)) + ' · ' + esc(STAGES[r.stage] || r.stage) + ', reported by AutoKaggle</div>' +
          '<div class="talk-title">' + esc(r.title) + ' · version ' + esc(String(e.version)) + '</div>' +
          '<div class="talk-when">' + (a ? 'Approved by ' + esc(a.name) + ', ' + esc(when(a.at)) + (a.note ? ': ' + esc(a.note) : '') : 'Not approved in BOLD.OS') + '</div>' +
          '<dl class="detail-grid">' + contract.map(function(f){return row(f[0],f[0]==='Verifier repository' ? f[1] : text(f[1]));}).join('') + '</dl>' +
          '<div class="talk-actions">' + external(e.repository + '/tree/' + e.commit, 'Pinned code') + external(e.zip_url, 'ZIP') + external(urls.autokaggleLiteUrl + '?project=' + encodeURIComponent(r.source_id.slice(11)), 'Lite session') + external(urls.autokaggleLiteUrl + '?project=' + encodeURIComponent(r.source_id.slice(11)) + '&review=handoff', 'Manage handoff access') + approve + '</div>' +
          baselinePanel(r) + '<details><summary class="detail-muted">Checks and evidence</summary><dl class="detail-grid">' +
          [['Commit', e.commit], ['Contract SHA-256', e.contract_sha256], ['Run command', details.run_command], ['Dependencies', details.dependencies]].concat(checks).map(function(x){ return row(x[0], text(x[1] == null ? '' : x[1])); }).join('') +
          '</dl></details></li>';
      }).join('') + '</ul>';
    },
    history: function(){
      if (!history.length) return '<p class="detail-muted">No changes yet.</p>';
      return '<ul class="talk-list">' + history.map(function(h){
        return '<li><div class="talk-when">' + esc(new Date(h.updatedAt).toLocaleString()) + '</div><div class="talk-title">' + esc(h.changeNote || 'Changed') + '</div>' + (h.notes ? '<p>' + text(h.notes) + '</p>' : '') +
          '<div class="talk-when">' + esc([STAGES[h.stage], h.project_title, h.latest_commit ? h.latest_commit.slice(0, 12) : ''].filter(Boolean).join(' · ')) + '</div></li>';
      }).join('') + '</ul>';
    }
  };

  function render(){
    var paperReason = BoldProblemPapers.unavailableReason(p.papers);
    if (tab === 'papers' && paperReason) {
      if (Array.isArray(p.papers) && !BOLD.myGroup()) return; // Wait for this viewer's access.
      tab = 'overview'; history_replace('');
      if (!familyGraph && !familyError) return loadFamily();
    }
    var html = '<div class="detail-head">' + (editing === 'title'
      ? '<div class="detail-title-edit"><input type="text" id="fieldInput" maxlength="180" value="' + esc(p.title || '') + '" aria-label="Title">' + saveCancelHtml() + '</div>'
      : '<h2>' + esc(p.title) + editButton('title', editableDefinition() ? '' : CONTRACT) + '</h2>');
    if (!categories.needsVerifier(p)) html += '<span class="badge">' + esc(categories.label(p)) + '</span>';
    else if (!p.evaluator) html += '<span class="badge pb-missing">No verifier</span>';
    html += '<div class="detail-badges">';
    if (!isOpen()) html += '<span class="badge badge-stage">' + esc(STAGES[p.stage] || p.stage) + '</span>';
    if (p.approval) html += '<span class="badge">Approved</span>';
    if (p.archived) html += '<span class="badge">Archived</span>';
    // Archiving (or restoring) it: a plain edit, telling nobody.
    html += '<button class="btn-box detail-remove" type="button" id="archiveProblem"' + (canEdit() && !busy ? '' : ' disabled title="' + esc(canEdit() ? 'Saving…' : NOT_EDITOR) + '"') + '>' +
      (p.archived ? 'Restore problem' : 'Archive problem') + '</button>';
    html += '</div></div>';
    var links=p.projects;
    // Its steps: defined; then its verifier (the current step until it has one), or none needed for a benchmark.
    html += '<ol class="pb-steps" aria-label="Problem onboarding"><li class="is-done">Problem defined</li>';
    if (!categories.needsVerifier(p)) {
      html += '<li class="is-done">Verifier not required</li></ol>';
    } else {
      html += p.evaluator ? '<li class="is-done"><span>Verifier added</span>' : '<li aria-current="step"><span>Add a verifier</span>';
      if(links.length) html += '<label for="verifierProject">Project (optional)</label> <select id="verifierProject"><option value="">No project</option>' +
        links.map(function(x,i){return '<option value="'+i+'">'+esc(x.title)+'</option>';}).join('')+'</select> ';
      var blocked = verifierUnavailable();
      html += '<button type="button" class="btn-primary btn-box" id="addVerifier"' + (blocked ? ' disabled title="'+esc(blocked)+'"' : '')+'>' + (p.evaluator?'Add another verifier':'Add verifier') + '</button>';
      html += samplePanel();
      if (blocked && handoffRequired) html += ' <small>' + esc(blocked) + '</small>';
      html += '</li><li>' + (releases.length ? '<button type="button" id="baselineReleases" class="btn-text">AutoAstra baseline</button>' :
        'AutoAstra baseline <small>Add a validated verifier first</small>') + '</li></ol>';
    }
    // Lite sessions linked to it (#43), newest first: each can be unlinked.
    if ((p.linked_sessions || []).length) html += '<div class="pb-sessions"><h3>Linked AutoKaggle Lite sessions</h3><ul>' + p.linked_sessions.map(function(x){
      var project = x.project_id ? (p.projects || []).filter(function(l){ return l.id === x.project_id && (l.board || '') === (x.project_board || ''); })[0] : null;
      return '<li>' + (x.mine ? 'Yours' : 'A member\u2019s') + ', linked ' + esc(new Date(x.claimed_at).toLocaleString('en-GB', {dateStyle:'medium', timeStyle:'short'})) +
        (x.project_id ? ', for ' + esc(project ? project.title : x.project_id) : '') +
        (x.can_unlink ? ' <button type="button" class="btn-text" data-unlink="' + esc(x.session_id) + '">Unlink</button>' : '') + '</li>';
    }).join('') + '</ul></div>';
    if (canRemind && !p.archived && !p.evaluator && categories.needsVerifier(p)) html += '<p><button type="button" class="btn-text" id="toggleReminder">' +
      (p.reminders ? 'Turn off my weekly reminders' : 'Remind me to add a verifier') + '</button></p>';
    html += '<div class="tabs" role="tablist" aria-label="Problem">' + TABS.map(function(t){
      var on = t[0] === tab;
      var disabled = t[0] === 'papers' && paperReason;
      var count = t[0] === 'papers' && !disabled ? p.papers.length : t[0] === 'releases' ? releases.length : 0;
      return '<button class="tab' + (on ? ' active' : '') + '" type="button" role="tab" id="tab-' + t[0] + '" data-tab="' + t[0] + '" aria-controls="problemPanel" aria-selected="' + on + '"' + (on ? '' : ' tabindex="-1"') + (disabled ? ' disabled title="' + esc(paperReason) + '"' : '') + '>' +
        t[1] + (count ? '<span class="proj-count"> ' + count + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    html += '<div class="tab-panel" id="problemPanel" role="tabpanel" aria-labelledby="tab-' + tab + '">' + PANELS[tab]() + '</div>';
    el('problemBody').innerHTML = html; el('problemBody').hidden = false; el('detailMsg').hidden = true;
    document.title = p.title + ' | BOLD Lab';
    wire();
    if (initialRelease && tab === 'releases') {
      var releaseId = 'release-' + initialRelease;
      initialRelease = null;
      requestAnimationFrame(function(){ var item = el(releaseId); if (item) item.scrollIntoView({block:'start'}); });
    }
  }

  function setTab(name, focus){
    if (name === tab) return;
    initialRelease = null;
    try { history_replace(name === 'overview' ? '' : '#tab=' + name); } catch (e){}
    BOLD.switchTab('.tabs', el('problemBody'), function(){
      tab = name; editing = false;
      if (name === 'overview' && !familyGraph && !familyError) loadFamily(); else render();
    });
    if (focus) document.querySelector('.tab.active').focus();
  }
  function history_replace(hash){ window.history.replaceState(null, '', location.pathname + location.search + hash); }

  /* ---------- editing one field at a time ---------- */
  function save(patch){
    return call({action:'update',problem_id:p.id,changes:patch}).then(load);
  }
  function failer(){ var e = el('detailEditError'); return function(msg){ if (e) { e.textContent = msg; e.hidden = false; } }; }

  function wireFamilyEditor(){
    var epoch = userEpoch, graph = familyGraph, editor = el('familyEditor'), saveButton = el('fieldSave');
    var selection = BoldProblemFamily.picker(editor, graph, id), previous = selection();
    editor.querySelector('summary').focus();
    saveButton.onclick = async function(){
      if (familySaving) return;
      familySaving = true; editor.disabled = true; saveButton.disabled = true; el('editCancel').disabled = true;
      var errorBox = el('detailEditError'); errorBox.hidden = true;
      try {
        await call({action:'set_family', problem_id:id, family:selection(), previous:previous});
      } catch (error) {
        if (epoch !== userEpoch) return;
        familySaving = false;
        if (!editor.isConnected) return;
        el('editCancel').disabled = false; editor.disabled = false;
        errorBox.hidden = false;
        if (/(^|\/)aborted$/.test(error.code || '')) {
          errorBox.textContent = 'The saved links changed while you were editing. ';
          var reload = document.createElement('button'); reload.type = 'button'; reload.className = 'btn-text';
          reload.textContent = 'Discard these edits and load the saved links';
          reload.onclick = function(){ editing = false; loadFamily(); }; errorBox.appendChild(reload);
        } else { saveButton.disabled = false; errorBox.textContent = error.message || 'Could not save family links. Try again.'; }
        return;
      }
      if (epoch !== userEpoch) return;
      familySaving = false;
      if (editing === 'family') editing = false;
      loadFamily();
      load().catch(function(){ if (epoch === userEpoch) alertLine(new Error('Family links saved. Reload the page to refresh the problem history.')); });
    };
  }

  function wire(){
    if (el('baselineReleases')) el('baselineReleases').onclick = function(){setTab('releases',true);};
    Array.prototype.forEach.call(document.querySelectorAll('[data-request-baseline]'), function(button){
      button.addEventListener('click', async function(){
        var epoch = userEpoch;
        button.disabled = true;
        try {
          var ok = await BOLD.confirmAction({title:'Request an AutoAstra baseline?', always:true, go:'Request baseline',
            effects:['Queue a run for this verifier version, and tell the PIs and admins on BOLD.OS: one of them must assign compute.',
              'When the run finishes, show the scores on this release and email the baseline report to the original problem submitter.']});
          if (!ok || epoch !== userEpoch) return;
          await call({action:'request_baseline',benchmark_id:button.getAttribute('data-request-baseline')});
          if (epoch === userEpoch) await load();
        } catch(e){ if (epoch === userEpoch) alertLine(e); } finally { button.disabled = false; }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-cancel-baseline]'), function(button){
      button.addEventListener('click', async function(){
        var epoch = userEpoch, claimed = button.textContent === 'Stop this run';
        button.disabled = true;
        try {
          var ok = await BOLD.confirmAction({title: claimed ? 'Stop this AutoAstra run?' : 'Cancel this baseline request?', go: claimed ? 'Stop the run' : 'Cancel request',
            effects: [claimed ? 'Clear the claimed run from this release. The worker can no longer report a result; stop it on the machine running it too.' : 'Remove the request from this release.',
              'Anyone who may can request the baseline again afterwards.']});
          if (!ok || epoch !== userEpoch) return;
          await call({action:'cancel_baseline',benchmark_id:button.getAttribute('data-cancel-baseline')});
          if (epoch === userEpoch) await load();
        } catch(e){ if (epoch === userEpoch) alertLine(e); } finally { button.disabled = false; }
      });
    });
    if (el('retryFamily')) el('retryFamily').onclick = loadFamily;
    Array.prototype.forEach.call(el('problemBody').querySelectorAll('.tab:not(:disabled)'), function(t, i, all){
      t.addEventListener('click', function(){ setTab(t.getAttribute('data-tab')); });
      t.addEventListener('keydown', function(e){
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); setTab(all[(i + d + all.length) % all.length].getAttribute('data-tab'), true); }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-edit]'), function(btn){
      btn.addEventListener('click', function(){ if (canEdit() && !familySaving && !btn.disabled) { editing = btn.getAttribute('data-edit'); render(); } });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-approve]'), function(b){
      b.addEventListener('click', function(){
        if (!canApprove) return;
        b.disabled = true;
        call({ action: 'approve', benchmark_id: b.getAttribute('data-approve') }).then(load).catch(function(e){ b.disabled = false; b.insertAdjacentText('afterend', ' Not approved. ' + e.message); });
      });
    });
    el('archiveProblem').addEventListener('click', function(){
      if (!canEdit() || busy) return;
      busy = true; render();
      save({ archived: !p.archived }).catch(function(e){ busy = false; render(); alertLine(e); });
    });
    if (el('toggleReminder')) el('toggleReminder').onclick = async function(){
      var button = this, enable = !p.reminders;
      button.disabled = true;
      try {
        if (enable && !await BOLD.confirmAction({ title: 'Enable verifier reminders?', always: true, go: 'Enable reminders',
          effects: ['Remind you on Slack now and every week until this problem has a verifier. Your notification settings apply.'] })) return;
        await call({ action: 'reminders', problem_id: id, reminders: enable }); await load();
      } catch (e){ alertLine(e); } finally { button.disabled = false; }
    };
    if (el('testSample')) el('testSample').onclick = function(){ return checkSample('start'); };
    if (el('sampleRepo')) {
      updateSampleAction();
      el('sampleRepo').oninput = function(){ sampleRepo = this.value; updateSampleAction(); };
    }
    if (el('reloadCopy')) el('reloadCopy').onclick = function(){ load().catch(alertLine); };
    if (el('refreshSample')) el('refreshSample').onclick = function(){ return checkSample('refresh'); };
    if (el('addVerifier')) el('addVerifier').onclick = openVerifier;
    document.querySelectorAll('[data-unlink]').forEach(function(button){
      button.onclick = async function(){
        var ok = await BOLD.confirmAction({ title: 'Unlink this Lite session?', always: true, go: 'Unlink',
          effects: ['AutoKaggle Lite can no longer return a verifier to this problem through it. Releases already registered stay.'] });
        if (!ok) return;
        button.disabled = true;
        try { await call({ action: 'unlink_verifier_session', problem_id: id, session_id: button.getAttribute('data-unlink') }); await load(); }
        catch (e){ button.disabled = false; alertLine(e); }
      };
    });
    if (!editing) return;
    var input = el('fieldInput'), fail = failer();
    el('editCancel').addEventListener('click', function(){ editing = false; render(); });
    if (editing === 'family') { wireFamilyEditor(); return; }
    if (editing === 'owner') BoldPeopleSelect.load().then(function(list){input.innerHTML=BoldPeopleSelect.options(list,p.owner_id,'Choose the problem definer');}).catch(function(e){fail(e.message);});
    if (input && input.focus) input.focus();
    // Choosing Open question asks for what inspired it, there and then.
    if (editing === 'category') input.addEventListener('change', function(){ el('fieldInspiration').hidden = input.value !== 'open_question'; });
    el('fieldSave').addEventListener('click', function(){
      var v = input.value, patch = {};
      if (editing === 'projects') patch.projects=BoldProblemProjects.selected(input,projects);
      else if (editing === 'owner') { if (!v) return fail('Choose the problem definer.'); patch.owner_id=v; }
      else if (editing === 'category') {
        patch.category = v;
        if (v === 'open_question') {
          var inspired = el('fieldInspiration').value.trim();
          if (!inspired) return fail('Say what inspired it: an observation or a high-level idea.');
          patch.inspiration = inspired;
        }
      }
      else { if (!v.trim() && editing!=='collaborators') return fail('Enter a value.'); patch[editing]=v.trim(); }
      el('fieldSave').disabled = true;
      save(patch).then(function(){
        if ('category' in patch) {
          try { localStorage.setItem('boldOpenProblemsChanged', crypto.randomUUID()); } catch (ignored) {}
        }
        editing = false; render();
      }).catch(function(e){ el('fieldSave').disabled = false; fail((e && e.message) || 'Could not save — try again.'); });
    });
  }
  function alertLine(e){ el('detailMsg').hidden = false; el('detailMsg').textContent = (e && e.message) || 'Please try again.'; }

  /* ---------- loading ---------- */
  function load(){
    var epoch = userEpoch;
    return call({ action: 'get', problem_id: id }).then(function(data){
      if (epoch !== userEpoch) return;
      p = data.problem; handoffRequired = data.handoff_enabled === true || p.handoff_enabled === true;
      releases = data.versions || []; history = data.history || []; canApprove = !!data.can_approve; canRemind = !!data.can_manage_reminders; busy = false;
      render();
    });
  }
  function loadFamily(){
    var request = ++familyRead;
    familyError = ''; familyGraph = null;
    if (p && !editing && tab === 'overview') render();
    return call({action:'family'}).then(function(graph){ if (request === familyRead) familyGraph = graph; })
      .catch(function(){ if (request === familyRead) familyError = 'unavailable'; })
      .then(function(){ if (request === familyRead && p && !editing && tab === 'overview') render(); });
  }
  function loadUrls(){
    return BOLDRegistryLinks.loadServiceUrls().then(function(config){ urls = config; }).catch(function(){});
  }
  BOLD.onAccess(function(){ if (p && !editing) render(); });
  BOLD.onUser(function(user){
    var epoch = ++userEpoch;
    familyRead++; familyGraph = null; familyError = ''; familySaving = false; p = null; editing = false;
    handoffRequired = false; launching = false; sampleBusy = false;
    projects = []; projectsLoaded = false; el('problemBody').replaceChildren(); el('problemBody').hidden = true;
    el('detailMsg').hidden = false; el('detailMsg').textContent = user ? 'Loading…' : 'Sign in to view this problem.';
    if (!user) { sampleRepo = sampleLink.get('existing_verifier') || ''; return; }
    if (!/^ak-[a-f0-9]{24}$/.test(id)) { el('detailMsg').textContent = 'No such problem.'; return; }
    if (tab === 'overview') loadFamily();
    call({ action: 'projects' }).then(function(r){ if (epoch !== userEpoch) return; projects = r.items; projectsLoaded=true; if (p && !editing) render(); }).catch(function(){});
    loadUrls().then(function(){ if (epoch === userEpoch) return load(); }).catch(function(e){ if (epoch === userEpoch) el('detailMsg').textContent = 'Could not load this problem. ' + ((e && e.message) || ''); });
  });
})();
