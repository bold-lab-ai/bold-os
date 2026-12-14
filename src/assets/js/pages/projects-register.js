(function(){
  // The masthead, gate and sidebar are bold.js's; this page is just the form.
  if (!BOLD.getAuth()) return;

  var el = function(id){ return document.getElementById(id); };
  var form = el('projectForm'), errorBox = el('projectError'), submitBtn = el('submitBtn');
  el('pfCommitment').innerHTML = BoldCommitmentForm.fields();
  var me, lastProposal;
  var panCreate = BoldPanProjects.mountProposalLinks(el('panCreate'));
  function registry(data){
    return firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry')(data).then(function(r){return r.data;});
  }
  var verifier = BoldProjectVerifiers.mount(function(cursor){ return registry({action:'benchmark_catalogue',cursor:cursor}); });
  function syncProblem(){
    var option = el('pfProblem').selectedOptions[0];
    verifier.selectProblem(option ? option.value : '', !!(option && option.dataset.buildsBenchmark === 'true'), !!(option && option.dataset.category === 'open_question'));
  }
  el('pfProblem').addEventListener('change', syncProblem);
  // What a draft chose (fill, below) before its list had loaded.
  var wantProblem = '', wantParents = null;
  var problemGeneration = 0, returningFromBank = false;
  async function loadProblems(){
    var generation = ++problemGeneration, select = el('pfProblem'), status = el('pfProblemStatus');
    select.disabled = true;
    if (!me) {
      select.replaceChildren(new Option('Choose an open problem', ''));
      status.textContent = 'Sign in to choose a problem.';
      return false;
    }
    status.textContent = 'Loading open problems…';
    try {
      var result = await registry({action:'open_choices'});
      if (generation !== problemGeneration) return false;
      var previous = select.value || wantProblem;
      select.replaceChildren(new Option('Choose an open problem', ''));
      result.items.forEach(function(p){
        var option = new Option(p.title, p.id);
        if (p.builds_benchmark) option.dataset.buildsBenchmark = 'true';
        if (p.category) option.dataset.category = p.category;
        select.add(option);
      });
      select.value = previous; wantProblem = '';
      if (!select.value) select.selectedIndex = 0;
      syncProblem();
      select.disabled = !result.items.length;
      status.textContent = select.disabled ? 'Add an open problem before proposing a project.' :
        previous && !select.value ? 'The selected problem is no longer open. Choose another problem.' : '';
      return true;
    } catch (e) {
      if (generation === problemGeneration) status.textContent = 'Could not load open problems. Refresh to try again.';
      return false;
    }
  }
  el('refreshProblems').onclick = loadProblems;
  el('pfProblemBank').addEventListener('click', function(){ returningFromBank = true; });
  window.addEventListener('storage', function(event){
    if (event.key === 'boldOpenProblemsChanged' && me) {
      returningFromBank = false;
      loadProblems();
    }
  });
  window.addEventListener('focus', function(){
    if (returningFromBank) { returningFromBank = false; loadProblems(); }
  });
  BOLD.onUser(function(user){
    if (!me || !user || me.uid !== user.uid) { verifier.reset(!!user); lastProposal = null; el('pfProblem').value = ''; wantProblem = ''; }
    me = user; loadProblems();
  });

  // The board's own abstract field (counter, LaTeX preview) — see card-model.js.
  el('abstractField').innerHTML = abstractTextFieldHtml('', '');
  wireAbstractPreview();
  // A stepping stone's pitch instead (pitch-field.js), every piece required.
  el('pitchBoxes').innerHTML = BoldPitchField.html();
  BoldPitchField.wire(el('pitchBoxes'));

  function showError(msg){ errorBox.textContent = msg; errorBox.hidden = false; }

  /* ---------- keywords and the Slack channel: project-fields.js ---------- */
  el('keywordEntry').innerHTML = keywordEntryHtml();
  el('channelEntry').innerHTML = channelEntryHtml('');
  var keywordField = wireKeywordField([], showError, function(){ errorBox.hidden = true; });
  var channelField = wireChannelField('submit');
  var channelInput = el('pfChannel');
  el('meetingEntry').innerHTML = meetingEntryHtml();
  el('repoEntry').innerHTML = repoEntryHtml(true);
  wireRepoEntry();

  // Its compute (2026-11-19): within the BOLDiquette's standard allowance, or more (then its GPU hours).
  // BOLD-internal and above: within it, approved at once; more, PIs and admins have 7 days to decide, then
  // it's approved by itself. Below BOLD-internal: a PI or admin always approves it.
  var INTERNAL = ['internal', 'staff', 'exec'];
  var internal = function(){ return INTERNAL.indexOf(BOLD.myGroup && BOLD.myGroup()) >= 0; };
  function moreHint(){
    var more = el('pfMore').checked;
    el('pfHoursField').hidden = !more;
    el('pfMoreHint').textContent = !internal() ? 'A PI or admin approves it either way.'
      : more ? 'PIs and admins have 7 days to approve or decline it; after that, it\u2019s approved by itself.'
      : 'It\u2019s approved at once.';
  }
  el('pfMore').addEventListener('change', moreHint);

  /* ---------- its level and what it's part of (#248: research-map.js, research-picker.js) ---------- */
  var R = window.BoldResearch, map = null, picker = null;
  var levelNow = function(){ var r = document.querySelector('input[name="pfLevel"]:checked'); return r ? r.value : 'project'; };
  var HEADINGS = { project: 'Propose a new project', moonshot: 'Propose a new moonshot', northstar: 'Propose a new northstar', pan: 'Propose a new pan-project' };
  function showLevel(){
    var level = levelNow(), chosen = picker ? picker.read() : {}, researchLevel = level === 'pan' ? 'project' : level;
    form.setAttribute('data-level', level);
    el('prHeading').textContent = HEADINGS[level];
    el('panCreate').hidden = level !== 'pan';
    if (level === 'pan') panCreate.load();
    document.querySelector('.hero-note').textContent = 'Once it’s approved, its channel, meeting, slides, notes, Experiments document and repository are made.';
    var previousChannel = channelInput.value, kind = level === 'pan' ? 'pan' : 'normal';
    el('channelEntry').innerHTML = channelEntryHtml(previousChannel.replace(/^#?(proj-|pan-)/, ''), kind);
    channelInput = el('pfChannel');
    channelField = wireChannelField('submit', null, {kind:kind});
    channelField.refresh();
    el('submitBtn').textContent = 'Propose';
    el('pfPartField').hidden = level === 'northstar';
    el('pfConnectionField').hidden = level === 'northstar';
    el('pfPartLabel').textContent = level === 'moonshot' ? 'Northstar' : 'Moonshot';
    el('pfPartHint').textContent = level === 'moonshot' ? 'One or more northstars.' : 'One or more moonshots. If it\u2019s exploratory, its open problem is enough.';
    if (map) picker = BoldResearchPicker.mount(el('pfPart'), map, researchLevel, researchLevel === 'project' ? chosen : { parents: [] }, null, { noProblems: true });
  }
  document.querySelectorAll('input[name="pfLevel"]').forEach(function(r){ r.addEventListener('change', showLevel); });
  // #level=moonshot (Projects' + New…) chooses it; #part=<id> ticks what it's part of.
  var want = (location.hash.match(/[#&]level=(northstar|moonshot|project|pan)/) || [])[1], partOf = (location.hash.match(/[#&]part=([A-Za-z0-9_-]+)/) || [])[1];
  if (want) document.querySelector('input[name="pfLevel"][value="' + want + '"]').checked = true;
  showLevel();
  // The + menu's Moonshot or Northstar, from this page: only the address's hash changes.
  window.addEventListener('hashchange', function(){
    var l = (location.hash.match(/[#&]level=(northstar|moonshot|project|pan)/) || [])[1] || 'project';
    document.querySelector('input[name="pfLevel"][value="' + l + '"]').checked = true;
    showLevel();
  });
  BOLD.onUser(function(u){
    if (!u || map) return;
    BoldResearchPicker.load().then(function(m){
      map = m;
      picker = BoldResearchPicker.mount(el('pfPart'), map, levelNow() === 'pan' ? 'project' : levelNow(), { parents: wantParents || (partOf ? [partOf] : []) }, null, { noProblems: true });
    }).catch(function(err){ console.error('[BOLD Lab] loading the map failed', err); el('pfPart').innerHTML = '<p class="field-hint">Couldn\u2019t load them: reload the page.</p>'; });
  });
  BOLD.onAccess(moreHint);
  moreHint();

  // For talking it through with Sofya (projects-register-talk.js): the form as a draft (functions/project-interview.js's
  // shape), filled in from one, and what to do once it's proposed (`proposed`).
  var api = window.BoldProjectForm = {
    level: levelNow,
    setLevel: function(l){
      var r = document.querySelector('input[name="pfLevel"][value="' + l + '"]');
      if (r && !r.checked) { r.checked = true; showLevel(); }
    },
    read: function(){
      var level = levelNow(), stone = level === 'project';
      return { level: level, title: el('pfTitle').value.trim(),
        pitch: BoldPitch.normalize(stone ? BoldPitchField.read(el('pitchBoxes')) : null), abstract: stone ? '' : el('stageAbstractText').value.trim(),
        keywords: keywordField.get().slice(), problem_id: stone || level === 'pan' ? el('pfProblem').value || wantProblem : '',
        parent_ids: level === 'northstar' ? [] : picker ? picker.read().parents : (wantParents || (partOf ? [partOf] : [])).slice(), connection: level === 'northstar' ? '' : el('pfConnection').value.trim() };
    },
    fill: function(d){
      api.setLevel(d.level);
      var set = function(box, v){ if (box.value.trim() !== (v || '')) { box.value = v || ''; box.dispatchEvent(new Event('input')); } };
      set(el('pfTitle'), d.title); set(el('pfConnection'), d.connection); set(el('stageAbstractText'), d.abstract);
      BoldPitch.KEYS.forEach(function(k){ set(el('pitch-' + k), (d.pitch || {})[k]); });
      keywordField.set(d.keywords);
      var select = el('pfProblem'), id = d.problem_id || '';
      if (select.value !== id) {
        wantProblem = id; select.value = id;
        if (select.value === id) { wantProblem = ''; syncProblem(); } else select.value = '';
      }
      wantParents = (d.parent_ids || []).slice();
      if (map && levelNow() !== 'northstar') picker = BoldResearchPicker.mount(el('pfPart'), map, levelNow() === 'pan' ? 'project' : levelNow(), { parents: wantParents }, null, { noProblems: true });
    },
    partOf: function(){ return partOf ? [partOf] : []; }
  };

  form.addEventListener('submit', function(e){
    e.preventDefault();
    if (!me || !me.email) return showError('Sign in to propose a project.');
    var pan = levelNow() === 'pan';
    if (pan && !panCreate.ready()) return showError('Wait for linked projects to load.');
    var submitter = me.uid;
    var title = el('pfTitle').value.trim();
    var level = pan ? 'project' : levelNow(), project = level === 'project';
    // A stepping stone's pitch, joined as its abstract (project-pitch.js); anything else, its abstract.
    var pitch = project && !pan ? BoldPitch.normalize(BoldPitchField.read(el('pitchBoxes'))) : null;
    var abstractText = pitch ? BoldPitch.text(pitch) : el('stageAbstractText').value.trim();
    // Only a stepping stone explores an open problem and has a verifier (#41).
    var problem = project ? el('pfProblem').value : '';
    if (project && (el('pfProblem').disabled || !problem)) { el('pfProblem').focus(); return showError('Choose an open problem for this project.'); }
    if (!title) return showError('Give the project a title.');
    var commitment = BoldCommitmentForm.read(form);
    if (commitment.error) return showError(commitment.error);
    var pitchIssue = pitch && BoldPitch.issue(pitch, true);
    if (pitchIssue) { var gap = BoldPitch.PIECES.filter(function(x){ return !pitch[x.key] || pitch[x.key].length > BoldPitch.MAX_CHARS; })[0]; if (gap) el('pitch-' + gap.key).focus(); return showError(pitchIssue); }
    if (!abstractText) return showError('Add an abstract.');
    if (level !== 'northstar' && !picker) return showError('Wait for what it can be part of to load.');
    // A stepping stone explores its open problem (#41) and is part of moonshots; a moonshot of northstars (#248).
    var links = R.normalizeLinks({ level: level, connection: el('pfConnection').value, parents: picker ? picker.read().parents : [], problems: project ? [problem] : [] });
    var issue = R.linkIssue(links);
    if (issue) return showError(issue);
    var decision = project ? verifier.read() : { plan: null };
    if (decision.error){ el(decision.field).focus(); return showError(decision.error); }
    // More than the standard allowance: a whole number of GPU hours, more than none.
    var more = project && el('pfMore').checked, gpuHours = 0;
    if (more) {
      gpuHours = Math.round(Number(String(el('pfGpuHours').value).replace(/[,\s]/g, '')));
      if (!isFinite(gpuHours) || gpuHours <= 0) return showError('Give the GPU hours it needs.');
      if (gpuHours > 10000000) return showError('That\u2019s more GPU hours than BOLD has.');
    }
    // A project led elsewhere may have its channel in another Slack and its meetings
    // organised by another group: left empty, BOLD.OS makes neither (#169).
    var noChannel = !channelInput.value.trim(), noMeeting = !project || !el('pmTime').value;
    var channel = noChannel ? { name: '' } : normalizeProjectChannel(channelInput.value, pan ? 'pan' : 'normal');
    if (channel.error) return showError(channel.error);
    var meeting = noMeeting ? null : readMeetingEntry();
    if (meeting && meeting.error) return showError(meeting.error);
    var repo = project ? readRepoEntry() : null;
    if (repo && repo.error) return showError(repo.error);
    keywordField.addTyped();
    errorBox.hidden = true;
    // Each can be left out, and done later from the project's page (its workspace's `skipped`).
    var channelEffects = noChannel ? [] : channelField.effects(channel.name);
    var linkedIds = pan ? panCreate.read() : [];
    if (pan && linkedIds.length && noChannel) return showError('Give the shared Slack channel a name before linking projects.');
    // Approved at once, or once a PI or admin approves it (or 7 days pass): the rest happens then.
    var now = internal() && !more, asks = more ? gpuHours.toLocaleString('en-GB') + ' GPU hours' : 'the standard compute allowance';
    var later = function(t){ return now ? t : 'Once approved: ' + t.charAt(0).toLowerCase() + t.slice(1); };
    var first = !project ? (now ? 'Register it: it\u2019s approved at once' : 'Send it to the PIs and admins to approve')
      : now ? 'Register it, with the standard compute allowance: it\u2019s approved at once'
      : internal() ? 'Send it to the PIs and admins, asking for ' + asks + ': approved by itself if nobody decides within 7 days'
      : 'Send it to the PIs and admins to approve, asking for ' + asks;
    var plan = decision.plan;
    var verifierSummary = !plan ? null : plan.mode === 'linked'
      ? 'Link ' + plan.releaseIds.length + (plan.releaseIds.length === 1 ? ' verifier release' : ' verifier releases') + ' to this project'
      : plan.mode === 'benchmark' ? 'Record that this project is building a benchmark and needs no separate verifier'
      : plan.mode === 'open_question' ? 'Record that this project explores an open question and needs no verifier'
      : 'Record the reason for deferral and the expected verifier onboarding time (' + plan.expectedOnboarding + ')';
    BOLD.confirmAlways({ title: (now ? 'Register' : 'Propose') + ' \u201c' + title + '\u201d?', go: now ? 'Register' : 'Propose', effects: [{ text: first }].concat(verifierSummary ? [{ text: verifierSummary }] : [], channelEffects.map(function(t){ return linkedIds.length ? {text:later(t)} : {key:'channel',text:later(t)}; }), linkedIds.length ? [{text:later('Include members of the ' + linkedIds.length + (linkedIds.length === 1 ? ' linked project in' : ' linked projects in') + ' the private shared channel and project workspace, including its shared resources; keep membership in sync. They can read the channel’s history')}] : []).concat([
      { key: 'announce', text: later('Announce it in #all-active-projects on Slack') },
      meeting ? { key: 'meeting', text: later('Make its meeting on Google Calendar, ' + meetingTextLondon(meeting) + ', ' + meetVia(meeting) + ' (Google emails you the invitation)') } : null,
      { key: 'docs', text: later('Create meeting notes, meeting slides and an Experiments Google Doc in Drive and share them with project members') },
      repo && repo.template ? { key: 'repo', text: later('Make its GitHub repository in bold-lab-ai, from the ' + repo.template + ' template') }
        : repo && repo.name ? { key: 'repo', text: later('Link bold-lab-ai/' + repo.name.replace(/^.*\//, '') + ' and give the project\u2019s people with GitHub write access to it') } : null].filter(Boolean)) }).then(function(ok){
      if (!ok || !me || me.uid !== submitter) return;
      var skip = ok.skip || {};
      if (pan && linkedIds.length && ok.skip && ok.skip.channel) return showError('The shared channel is required when projects are linked.');
      if (noChannel) skip.channel = true;
      if (noMeeting) skip.meeting = true;
      if (!repo) skip.repo = true;
      register(title, abstractText, pitch, channel, meeting, repo, skip, more, gpuHours, project ? problem : '', plan, links, pan, linkedIds, commitment.value);
    });
  });

  function register(title, abstractText, pitch, channel, meeting, repo, skip, more, gpuHours, problem, plan, links, pan, linkedIds, commitment){
    submitBtn.disabled = true;
    var keywords = keywordField.get();
    var key = JSON.stringify([me.uid, title, abstractText, pitch, keywords, channel.name, meeting, repo, skip, more, gpuHours, problem, plan, links, pan, linkedIds, commitment]);
    // Its channel is made (or linked) once it's approved (projectProposal), under this name.
    Promise.resolve(null).then(function(){
      // A project is a card (card-model.js) \u2014 the same one "+ Register paper" makes.
      // It's kept in `projects` until a venue is set (Projects page).
      var card = makeRegisteredCard({ name: me.displayName, email: me.email }, {
        title: title, abstractText: abstractText, keywords: keywords, slackChannel: ''
      });
      if (pitch) card.pitch = pitch;
      if (pan) { card.projectKind = 'pan'; card.linkedProjectIds = linkedIds; }
      if (problem) { card.openProblemId = problem; card.verificationPlan = plan; }
      card.setUpChannel = channel.name && !skip.channel ? '#' + channel.name : '';
      // Its level (none for a stepping stone, as every project from before) and what it's part of.
      if (links.level !== 'project') card.level = links.level;
      card.parents = links.parents; card.problems = links.problems; card.connection = links.connection;
      card.proposal = { status: 'proposed', more: more, at: Date.now(), by: me.email };
      if (more) card.proposal.gpuHours = gpuHours;
      // The server sets up the meeting, slides, notes and repository from these (onProjectWritten),
      // leaving out what was unticked, and records it.
      card.setUpMeeting = skip.meeting ? null : meeting;
      card.setUpRepo = skip.repo ? null : repo;
      card.setUpDocs = !skip.docs;
      card.setUpExperiments = !skip.docs;
      card.announce = !skip.announce;
      card.setUpSkipped = Object.keys(skip);
      var id = card.id; delete card.id;
      // Keep the same request after a lost reply. A change to the form starts a new proposal.
      if (!lastProposal || lastProposal.key !== key) lastProposal = {key:key,id:id,card:card};
      return registry({action:'create_project_proposal', project_id:lastProposal.id, card:lastProposal.card, commitment:commitment}).then(function(result){ return result.project_id; });
    }).then(function(id){
      // Drop the projects page's cached list so the new project shows at once.
      try { localStorage.removeItem('boldProjects:getAllProjects:' + me.email.toLowerCase()); } catch (err){}
      return Promise.resolve(api.proposed && api.proposed()).then(function(){ return id; });
    }).then(function(id){
      // Approved at once (BOLD-internal, the standard allowance): its own page, being set up; else the proposed ones.
      location.href = internal() && !more ? 'project.html#id=' + encodeURIComponent(id) : 'projects.html#proposed';
    }).catch(async function(err){
      console.error('[BOLD Lab] register project failed', err);
      channelField.refresh();
      var code = err && err.code;
      var recovery = '';
      if (code === 'functions/failed-precondition') {
        var updated = await Promise.all([loadProblems(), plan && plan.mode === 'linked' ? verifier.refresh() : null]);
        recovery = updated[1];
        if (problem && updated[0] && !Array.from(el('pfProblem').options).some(function(option){ return option.value === problem; })) {
          recovery = 'The selected problem is no longer open. Choose another problem.';
        }
      }
      submitBtn.disabled = false;
      if (recovery) return showError(recovery);
      showError(code === 'functions/permission-denied'
        ? 'You don\u2019t have permission to do that \u2014 check with a PI or lab admin.'
        : (code === 'functions/failed-precondition' || code === 'functions/invalid-argument') && err.message
          ? err.message
          : 'Could not register the project \u2014 try again.');
    });
  }
})();
