// Adding a problem by talking to Sofya (problem-new.html): the home page's conversation (bold.css .ha-*), and beside
// it what the Problem Bank needs, each ticked once Sofya has it from what they said (problemInterview,
// functions/problem-interview.js). Once it has all it needs, Check and edit shows what it gathered as fields, to
// change and save through benchmarkRegistry's create, with the person as its definer.
(function(){
  'use strict';
  var el = function(id){ return document.getElementById(id); };
  var esc = BOLD.escapeHtml;
  var OPENING = 'What would you like to solve? Tell me what is difficult today and why it matters. A short example is enough to start.';
  var categories = BoldProblemCategory;
  // What the Problem Bank needs, in the order Sofya asks for it: by the problem's category (problem-category.js).
  // An open question is defined by what inspired it alone.
  var DESCRIBED = [['significance', 'Why it matters'], ['difficulties', 'What makes it hard'], ['existing_solutions', 'Where the frontier is']];
  function needs(){
    return [['title', 'A title'], ['category', 'Its category']].concat(draft.category === 'open_question' ? [['inspiration', 'What inspired it']] : DESCRIBED)
      .concat([['links', 'What it’s part of <small>(optional)</small>']]);
  }
  var EMPTY = { category: '', title: '', significance: '', difficulties: '', existing_solutions: '', inspiration: '',
    collaborators: '', project_ids: [], parent_ids: [], related_ids: [] };
  // A draft as this page keeps it. One from before categories (a saved draft, or a server not yet updated) says only
  // whether it builds a benchmark, once known.
  function shaped(d){
    var out = Object.assign({}, EMPTY, d || {});
    if (categories.LIST.indexOf(out.category) < 0) out.category = out.benchmark_known ? (out.builds_benchmark ? 'benchmark' : 'method') : '';
    delete out.builds_benchmark; delete out.benchmark_known;
    return out;
  }
  var log = BoldGuidedTalk.log(el('pbLog')), form = el('pbChatForm'), input = el('pbChatInput'), send = el('pbSend'), status = el('pbStatus');
  var review = el('pbReview'), save = el('pbReviewSave'), familyGraph = null, familySelection = null;
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var userId = null, epoch = 0, canWrite = false, ready = false, talking = false, saving = false;
  // Two ways compared (functions/problem-trial.js): talking with Sofya ('chat') or the form ('form'), one per person,
  // either can switch. Each attempt sends only signals: started, switched, a turn, Sofya failing, saved.
  var mode = 'chat', attempt = null, lastBold = null, SOFYA_WAIT = 180000;
  var initialMode = (location.search.match(/[?&]mode=(chat|form)(?:&|$)/) || [])[1];
  function trial(data){
    if (!attempt) return Promise.resolve(null);
    return call('problemTrial', Object.assign({ attempt: attempt }, data)).catch(function(err){ console.error('[BOLD Lab] problem trial', err); return null; });
  }
  var turns = [], draft = Object.assign({}, EMPTY), done = false, me = null, projects = [], submission = null;
  // The conversation is kept as a draft only they see (problemDrafts/{id}, firestore.rules), saved after each answer
  // and edit, to pick up later from Your drafts; deleted once the problem is saved. ?draft=<id> opens one (guided-talk.js).
  var drafts = BoldGuidedTalk.drafts({ collection: 'problemDrafts', box: el('pbDrafts'), list: el('pbDraftList'), fresh: el('pbNew'), note: el('pbSavedNote'),
    row: function(){
      if (!hasDraft()) return null;
      var firstSaid = (turns.filter(function(t){ return t.role === 'user'; })[0] || {}).content || '';
      return { turns: turns, draft: draft, done: done, title: draft.title || firstSaid, me: me };
    },
    onError: function(){ el('pbSavedNote').hidden = true; status.textContent = 'Could not save this draft. Check your connection and select Save draft.'; },
    extra: function(d){ return '<button type="button" class="btn-text" data-download="' + esc(d.id) + '" aria-label="Download saved draft">Download</button>'; },
    open: function(d){ changeDraft(d.id); }, gone: function(){ start(); }, busy: function(){ return talking || saving; }, say: function(m){ status.textContent = m; } });

  function call(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name, { timeout: 130000 })(data).then(function(r){ return r.data; }); }

  // What it has so far, ticked; Save problem once Sofya says it's complete.
  function has(k){
    if (k === 'links') return !!(draft.parent_ids.length || draft.related_ids.length || draft.project_ids.length);
    return !!draft[k];
  }
  // Everything the Problem Bank needs is there (as the server's problem-interview.js complete()).
  function complete(d){
    return !!(d.category && d.title && (d.category === 'open_question' ? d.inspiration : d.significance && d.difficulties && d.existing_solutions));
  }
  // Only a method gets a verifier; until its category is known, the step stays.
  function skipsVerifier(){ return !!draft.category && draft.category !== 'method'; }
  var fields = { title:'pbTitle', category:'pbCategory', significance:'pbWhy', difficulties:'pbDifficulties',
    existing_solutions:'pbExisting', inspiration:'pbInspiration', links:'pbProjectsBox' };
  function hasDraft(){
    return turns.length > 1 || has('links') || Object.keys(EMPTY).some(function(k){
      return typeof draft[k] === 'string' && draft[k].trim();
    });
  }
  function drawNeeds(){
    var rows = needs(), required = rows.filter(function(n){ return n[0] !== 'links'; });
    var count = required.filter(function(n){ return has(n[0]); }).length;
    el('pbProgress').textContent = count + ' of ' + required.length;
    el('pbJump').textContent = 'Problem brief · ' + el('pbProgress').textContent;
    el('pbMeter').max = required.length;
    el('pbMeter').value = count;
    el('pbChecks').innerHTML = rows.map(function(n){
      return '<li class="' + (has(n[0]) ? 'is-done' : '') + '"><button type="button" data-field="' + fields[n[0]] +
        '" aria-label="' + (has(n[0]) ? 'Edit ' : 'Add ') + n[1].split(' <')[0] + '">' + n[1] + '</button></li>';
    }).join('');
    var brief = el('pbBrief');
    brief.replaceChildren();
    required.forEach(function(n){
      if (!has(n[0])) return;
      var term = document.createElement('dt'), value = document.createElement('dd');
      term.textContent = n[1];
      value.textContent = n[0] === 'category' ? categories.label(draft) : draft[n[0]];
      brief.append(term, value);
    });
    el('pbPreview').hidden = !count;
    el('pbSaveDraft').disabled = !hasDraft() || !ready || !canWrite || talking || saving;
    el('pbVerifierStep').textContent = skipsVerifier() ? 'Verifier not required' : 'Add a verifier';
    el('pbBaselineStep').hidden = skipsVerifier();
    el('pbToReview').hidden = review.hidden || mode === 'form';
  }
  // The fields of its category: an open question shows its inspiration in place of the three descriptions.
  function showCategory(){
    var category = el('pbCategory').value, openQuestion = category === 'open_question';
    el('pbCategoryHint').textContent = categories.HINTS[category] || 'Method: its solutions are scored by a verifier. Benchmark: the benchmark is the goal. Open question: an observation or an idea to follow.';
    el('pbInspirationField').hidden = !openQuestion; el('pbInspiration').required = openQuestion;
    Array.prototype.forEach.call(review.querySelectorAll('[data-described]'), function(field){
      field.hidden = openQuestion; field.querySelector('textarea').required = !openQuestion;
    });
  }

  /* ---------- Check and edit: what Sofya gathered, as fields ---------- */
  // Projects to link: stepping stones (northstars and moonshots are in the family tree).
  function stones(){
    var objectives = familyGraph ? familyGraph.objectives.map(function(o){ return o.id; }) : [];
    return projects.filter(function(p){ return objectives.indexOf(p.id) < 0; });
  }
  function showReview(first){
    el('pbTitle').value = draft.title; el('pbWhy').value = draft.significance; el('pbDifficulties').value = draft.difficulties;
    el('pbExisting').value = draft.existing_solutions; el('pbCollaborators').value = draft.collaborators;
    el('pbCategory').value = draft.category; el('pbInspiration').value = draft.inspiration; showCategory();
    var chosen = stones().filter(function(p){ return draft.project_ids.indexOf(p.id) >= 0; });
    el('pbProjects').innerHTML = BoldProblemProjects.fields(stones(), chosen) || 'No projects yet.';
    el('pbProjectsBox').open = chosen.length > 0;
    familySelection = familyGraph ? BoldProblemFamily.picker(el('pbFamily'), familyGraph, null, { parents: draft.parent_ids, related: draft.related_ids }) : null;
    if (!familyGraph) el('pbFamily').innerHTML = '<p class="field-hint">Couldn\u2019t load the family tree: add links later, on the problem\u2019s page.</p>';
    review.hidden = false; drawNeeds();
    if (first) review.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }
  // The fields as they stand, as a draft: what's sent with the next message, and what's saved.
  function readReview(){
    var family = familySelection ? familySelection() : { parents: draft.parent_ids, related: draft.related_ids };
    return { title: el('pbTitle').value.trim(), significance: el('pbWhy').value.trim(), difficulties: el('pbDifficulties').value.trim(),
      existing_solutions: el('pbExisting').value.trim(), category: el('pbCategory').value, inspiration: el('pbInspiration').value.trim(),
      collaborators: el('pbCollaborators').value.trim(),
      project_ids: BoldProblemProjects.selected(el('pbProjects'), stones()).map(function(p){ return p.id; }),
      parent_ids: family.parents.slice(), related_ids: family.related.slice() };
  }
  function edited(){
    draft = readReview(); drawNeeds(); el('pbSavedNote').hidden = true; drafts.soon();
  }
  review.addEventListener('input', edited);
  review.addEventListener('change', function(){ showCategory(); edited(); });
  el('pbToReview').addEventListener('click', function(){ review.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }); el('pbTitle').focus({ preventScroll: true }); });
  // The way they're on: the conversation with its checklist, or the fields alone.
  function applyMode(){
    var form = mode === 'form';
    el('pbChatPart').hidden = form;
    el('pbMethod').textContent = form ? 'Problem details' : 'Conversation';
    document.querySelector('.pb-talk').classList.toggle('is-form', form);
    el('pbReviewHead').textContent = form ? 'Describe the problem' : 'Check and edit';
    el('pbReviewHint').textContent = form ? 'Complete the required fields. You can add project links later.' : 'What Sofya gathered from the conversation. Change anything, or keep talking to Sofya above.';
    el('pbSwitch').textContent = form ? 'Talk to ' + BOLD.agents.name('sofya') : 'Edit the fields';
    el('pbSwitch').hidden = !userId;
    if (form && review.hidden) showReview(false);
    if (!form && !done) review.hidden = true;
    el('pbBusy').hidden = true;
    drawNeeds(); drafts.draw(); controls();
  }
  function switchTo(to, reason){
    if (to === mode || talking || saving) return;
    if (!review.hidden) draft = readReview();
    mode = to; applyMode();
    trial({ event: 'switch', to: to, reason: reason || 'choice' });
    if (to === 'form') el('pbTitle').focus(); else input.focus();
  }
  el('pbChecks').addEventListener('click', function(event){
    var target = event.target.closest('button[data-field]');
    if (!target || !ready || !canWrite || talking || saving) return;
    if (review.hidden) switchTo('form', 'choice');
    var field = el(target.dataset.field);
    if (field === el('pbProjectsBox')) { field.open = true; field = field.querySelector('summary'); }
    field.scrollIntoView({block: 'center'}); field.focus({preventScroll:true});
  });
  el('pbSaveDraft').addEventListener('click', async function(){
    var button = this;
    if (button.disabled || !userId || !canWrite || !hasDraft()) return;
    var generation = epoch;
    button.disabled = true;
    status.textContent = '';
    await drafts.persist();
    if (generation === epoch) controls();
  });
  el('pbSwitch').addEventListener('click', function(){ switchTo(mode === 'form' ? 'chat' : 'form'); });
  el('pbBusyForm').addEventListener('click', function(){ switchTo('form', 'sofya'); });
  // A new attempt: which way they get (fixed for them), and who they are (the problem's definer).
  function begin(generation, keepMode){
    attempt = crypto.randomUUID(); lastBold = null;
    var started = attempt;
    return trial({ event: 'start' }).then(function(r){
      if (generation !== epoch || attempt !== started || !r) return;
      if (r.me) me = r.me;
      if (keepMode) { controls(); return; }
      var asked = initialMode;
      initialMode = null;
      mode = r.way || r.variant || 'chat'; applyMode();
      if (asked && asked !== mode) switchTo(asked, 'choice');
      controls();
    });
  }
  function controls(){
    var on = !!userId && canWrite && ready && !talking && !saving;
    input.disabled = send.disabled = !on;
    el('pbSaveDraft').disabled = !on || !hasDraft();
    el('pbSwitch').disabled = !on;
    el('pbChecks').querySelectorAll('button').forEach(function(button){ button.disabled = !on; });
    review.querySelectorAll('input,select,textarea').forEach(function(field){
      if (!on && !field.disabled) { field.dataset.curationLock = 'yes'; field.disabled = true; }
      else if (on && field.dataset.curationLock) { delete field.dataset.curationLock; field.disabled = false; }
    });
    input.title = canWrite ? '' : BOLD.cannotReason('problem-bank', 'edit');
    save.disabled = !on || !me || (mode === 'chat' && !done);
    save.title = me ? '' : 'You’re not in the BOLD Slack roster yet, so you can’t be its definer.';
    el('pbRestart').hidden = turns.length < 2;
  }
  function start(){
    if (userId && attempt && hasDraft()) begin(epoch, true);
    turns = [{ role: 'assistant', content: OPENING }];
    draft = Object.assign({}, EMPTY); done = false; submission = null; review.hidden = true; familySelection = null;
    drafts.set(null); log.draw(turns);
    if (mode === 'form') showReview(false);
    el('pbBusy').hidden = true;
    drawNeeds(); controls();
  }

  /* ---------- drafts: kept, listed, picked up ---------- */
  // Picking one up: the conversation as it was, what Sofya had gathered, and Check and edit if it was done.
  function open(d){
    if (!d || talking || saving) return;
    start();
    turns = (d.turns || []).slice(); draft = shaped(d.draft); done = !!d.done || complete(draft); me = d.me || me;
    var restoredMode = turns.some(function(t){ return t.role === 'user'; }) ? 'chat' : 'form';
    review.hidden = true;
    if (mode !== restoredMode) trial({event:'switch', to:restoredMode, reason:'choice'});
    mode = restoredMode;
    log.draw(turns); drafts.set(d.id);
    applyMode();
    if (done && mode === 'chat') showReview(false);
    controls();
  }
  // The Arenas' own address, if it was changed in Settings › Apps (the page has the usual one).
  function arenasLink(){
    if (!window.BOLDRegistryLinks) return;
    BOLDRegistryLinks.loadServiceUrls().then(function(urls){ var u = BOLDRegistryLinks.arenaDraftsUrl(urls); if (u) el('pbArenaDrafts').href = u; })
      .catch(function(err){ console.error('[BOLD Lab] loading the Arenas’ address failed', err); });
  }
  el('pbDraftList').addEventListener('click', async function(e){
    var download = e.target.closest('[data-download]');
    if (download) {
      var generation = epoch, selected = download.getAttribute('data-download');
      download.disabled = true;
      try {
        if (!await drafts.flush(selected)) return;
        if (generation !== epoch) return;
        await BoldDraftExport.download(selected, function(){
          var auth = BOLD.getAuth();
          return generation === epoch && auth && auth.currentUser;
        }, function(id, options){ return drafts.store().doc(id).get(options); }, function(json){
          var file = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
          var link = document.createElement('a');
          link.href = file; link.download = 'bold-draft-' + selected + '.json';
          document.body.appendChild(link); link.click(); link.remove();
          setTimeout(function(){ URL.revokeObjectURL(file); }, 1000);
        });
        if (generation === epoch) status.textContent = 'Downloaded. Open My drafts in the Open Intelligence Arenas to import it.';
      } catch (err) {
        if (generation === epoch) status.textContent = err.code ? 'Could not read this draft. Check your connection and sign-in.' : err.message;
      } finally { download.disabled = false; }
      return;
    }
  });
  // Finish the last edit before a different problem takes over the shared fields.
  async function changeDraft(next){
    if (talking || saving || !ready || !userId) return;
    var generation = epoch;
    saving = true; controls();
    var saved = await drafts.flush();
    if (generation !== epoch) return;
    saving = false; controls();
    if (saved === false) return;
    if (next) open(drafts.find(next)); else start();
    (mode === 'form' ? el('pbTitle') : input).focus();
  }
  el('pbNew').addEventListener('click', function(){ changeDraft(); });

  form.addEventListener('submit', function(e){
    e.preventDefault();
    var q = input.value.trim();
    if (!q || talking || !userId) return;
    var generation = epoch;
    if (!review.hidden) draft = readReview();
    turns.push({ role: 'user', content: q });
    log.you(q);
    input.value = ''; input.dispatchEvent(new Event('input'));
    log.thinking();
    el('pbLog').scrollTop = el('pbLog').scrollHeight;
    talking = true; controls();
    el('pbBusy').hidden = true;
    firebase.app().functions('europe-west2').httpsCallable('problemInterview', { timeout: SOFYA_WAIT })({ turns: turns, draft: draft }).then(function(x){ return x.data; }).then(function(r){
      if (generation !== epoch) return;
      if (r.me) me = r.me;
      lastBold = shaped(r.draft); trial({ event: 'turn' });
      draft = shaped(r.draft);
      var now = !!r.ready || complete(draft), first = !done && now;
      done = done || now;
      turns.push({ role: 'assistant', content: r.reply, actions: r.actions || [] });
      log.settle();
      log.say(r.reply, r.actions); drawNeeds();
      var last = el('pbLog').lastElementChild;
      if (last) el('pbLog').scrollTop = last.offsetTop - el('pbLog').offsetTop;
      if (done) showReview(first);
      drafts.persist();
    }).catch(function(err){
      if (generation !== epoch) return;
      turns.pop();
      log.settle();
      // Sofya failing or slow: the form, with what it has gathered so far, is one click away.
      var mine = err && (err.code === 'functions/invalid-argument');
      if (mine) log.note(err.message);
      else { el('pbBusy').hidden = false; trial({ event: 'sofya_error' }); }
      input.value = q;
    }).then(function(){
      if (generation !== epoch) return;
      talking = false; controls(); input.focus();
    });
  });
  // Enter sends; Shift+Enter is a new line.
  input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  el('pbRestart').addEventListener('click', function(){ changeDraft(); });

  // Saving: what Sofya gathered, as the form saved it, the person as its definer.
  review.addEventListener('submit', async function(e){
    e.preventDefault();
    if (!canWrite || !ready || talking || (mode === 'chat' && !done) || saving || !me) return;
    if (!review.reportValidity()) return;
    draft = readReview();
    var generation = epoch;
    // builds_benchmark too: a server from before categories reads only that.
    var method = draft.category === 'method', openQuestion = draft.category === 'open_question';
    var data = { action: 'create', category: draft.category, builds_benchmark: draft.category === 'benchmark', title: draft.title, owner_id: me.id, collaborators: draft.collaborators,
      significance: draft.significance, difficulties: draft.difficulties, existing_solutions: draft.existing_solutions,
      projects: projects.filter(function(p){ return draft.project_ids.indexOf(p.id) >= 0; }).map(function(p){ return { id: p.id, board: p.board || '' }; }) };
    if (openQuestion) data.inspiration = draft.inspiration;
    if (draft.parent_ids.length || draft.related_ids.length) data.family = { parents: draft.parent_ids.slice(), related: draft.related_ids.slice() };
    saving = true; controls();
    try {
      var choice = await BOLD.confirmAction({ title: 'Save “' + draft.title + '”?', go: 'Save problem', always: true,
        effects: ['Add it to the Problem Bank, with you as its definer.'].concat(openQuestion ? ['It is an open question, so it needs no verifier.'] :
          !method ? ['It builds a benchmark, so it needs no separate verifier.'] :
          [{ key: 'reminders', text: 'Remind me on Slack now and every week until this problem has a registered verifier. My notification settings apply.' }]) });
      if (!choice || generation !== epoch) return;
      data.reminders = method && !(choice.skip && choice.skip.reminders);
      var signature = JSON.stringify(data);
      if (!submission || submission.signature !== signature) submission = { signature: signature, id: crypto.randomUUID() };
      status.textContent = 'Saving…';
      var result = await call('benchmarkRegistry', Object.assign(data, { request_id: submission.id }));
      if (generation !== epoch) return;
      await trial({ event: 'saved', problem_id: result.problem_id, bold: lastBold, saved: draft });
      // Let an open project proposal reload its choices. Keep the problem data out of browser storage.
      try { localStorage.setItem('boldOpenProblemsChanged', submission.id); } catch (ignored) {}
      // Saved: its draft goes.
      await drafts.done();
      location.assign('problem.html?problem=' + encodeURIComponent(result.problem_id));
    } catch (e){ if (generation === epoch) status.textContent = (e && e.message) || 'Could not save. Try again.'; }
    finally { if (generation === epoch) { saving = false; controls(); } }
  });

  BOLD.onAccess(function(){ canWrite = BOLD.can('problem-bank', 'edit'); controls(); });
  BOLD.onBankUser(function(user){
    var generation = ++epoch;
    userId = user && user.uid; ready = false; talking = false; saving = false; me = null; projects = []; attempt = null; mode = 'chat';
    drafts.person(user && user.email ? String(user.email).toLowerCase() : '');
    var want = (location.search.match(/[?&]draft=([A-Za-z0-9]+)/) || [])[1];
    start();
    if (!user) { status.textContent = 'Sign in to add a problem.'; return; }
    status.textContent = 'Loading…';
    var savedDrafts = drafts.load();
    arenasLink();
    call('benchmarkRegistry', { action: 'projects' }).then(function(r){
      if (generation !== epoch) return;
      projects = r.items || []; ready = true; status.textContent = ''; controls(); input.focus();
      // The family tree first: the form way opens straight on the fields, its links included.
      return call('benchmarkRegistry', { action: 'family' }).then(function(g){ if (generation === epoch) familyGraph = g; }).catch(function(){})
        .then(function(){ return Promise.all([begin(generation), savedDrafts]); }).then(function(){
        if (generation !== epoch || !want) return;
        var d = drafts.find(want);
        if (d) open(d); else status.textContent = 'That draft isn\u2019t there any more.';
      });
    }).catch(function(e){ if (generation === epoch) status.textContent = e.message; });
  });
})();
